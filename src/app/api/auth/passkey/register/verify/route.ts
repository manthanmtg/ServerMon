import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import connectDB from '@/lib/db';
import User from '@/models/User';
import { verifyPasskeyRegistration, getRPID, getOrigin } from '@/lib/passkey-utils';
import { createLogger } from '@/lib/logger';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
const logger = createLogger('api:auth:passkey:register:verify');

const AuthenticatorTransportSchema = z.enum([
  'ble',
  'cable',
  'hybrid',
  'internal',
  'nfc',
  'smart-card',
  'usb',
]);

const AuthenticatorAttestationResponseSchema = z.looseObject({
  clientDataJSON: z.string().min(1),
  attestationObject: z.string().min(1),
  authenticatorData: z.string().optional(),
  transports: z.array(AuthenticatorTransportSchema).optional(),
  publicKeyAlgorithm: z.number().optional(),
  publicKey: z.string().optional(),
});

const AuthenticationExtensionsClientOutputsSchema = z.looseObject({
  appid: z.boolean().optional(),
  credProps: z
    .looseObject({
      rk: z.boolean().optional(),
    })
    .optional(),
  hmacCreateSecret: z.boolean().optional(),
});

const PasskeyRegisterVerifySchema: z.ZodType<RegistrationResponseJSON> = z.looseObject({
  id: z.string().min(1),
  rawId: z.string().min(1),
  response: AuthenticatorAttestationResponseSchema,
  authenticatorAttachment: z.enum(['cross-platform', 'platform']).optional(),
  clientExtensionResults: AuthenticationExtensionsClientOutputsSchema,
  type: z.literal('public-key'),
});

export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const challenge = req.cookies.get('reg-challenge')?.value;

    if (!challenge) {
      return NextResponse.json(
        { error: 'Registration challenge missing or expired' },
        { status: 400 }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const parsed = PasskeyRegisterVerifySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const body = parsed.data;

    await connectDB();
    const userId = (session.user as { id: string }).id;
    const user = await User.findById(userId);

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const rpID = getRPID(req);
    const origin = getOrigin(req);

    const verification = await verifyPasskeyRegistration({
      response: body,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
    });

    if (verification.verified && verification.registrationInfo) {
      const { id, publicKey, counter } = verification.registrationInfo.credential;
      const credentialID = String(id);

      // Check if credential already exists
      const existing = user.passkeys.find((pk) => pk.credentialID === credentialID);
      if (!existing) {
        user.passkeys.push({
          credentialID,
          publicKey: Buffer.from(publicKey),
          counter,
          transports: body.response.transports ?? [],
          createdAt: new Date(),
        });

        user.markModified('passkeys');
        await user.save();
      }

      const response = NextResponse.json({ success: true });
      response.cookies.delete('reg-challenge');
      return response;
    } else {
      return NextResponse.json({ error: 'Verification failed' }, { status: 400 });
    }
  } catch (error: unknown) {
    logger.error('Passkey register verify error', error);
    return NextResponse.json({ error: 'Failed to verify registration' }, { status: 500 });
  }
}
