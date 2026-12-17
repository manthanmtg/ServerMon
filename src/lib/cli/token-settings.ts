import { z } from 'zod';

export const cliTokenName = z
  .string()
  .trim()
  .regex(
    /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,59}$/,
    'Use 1–60 letters, digits, spaces, dots, hyphens, or underscores. Start with a letter or digit.'
  );
export const cliTokenLifetime = z.union([z.literal(30), z.literal(90)]);
export const CLI_PERMISSIONS = ['read', 'write', 'execute'] as const;
export const cliPermission = z.enum(CLI_PERMISSIONS);
export type CliPermission = z.infer<typeof cliPermission>;
export const cliPermissionSet = z
  .array(cliPermission)
  .min(1, 'Select at least one permission.')
  .max(CLI_PERMISSIONS.length)
  .refine(
    (permissions) => new Set(permissions).size === permissions.length,
    'Select each permission only once.'
  )
  .transform((permissions) =>
    CLI_PERMISSIONS.filter((permission) => permissions.includes(permission))
  );

export const createCliTokenInput = z.strictObject({
  name: cliTokenName,
  lifetimeDays: cliTokenLifetime,
  permissions: cliPermissionSet.optional(),
});

const tokenIdentity = { id: cliTokenName, revision: z.uuid() };
export const changeCliTokenInput = z.discriminatedUnion('action', [
  z.strictObject({ ...tokenIdentity, action: z.literal('link-account') }),
  z.strictObject({ ...tokenIdentity, action: z.literal('approve-databases') }),
  z.strictObject({ ...tokenIdentity, action: z.literal('rotate') }),
  z.strictObject({ ...tokenIdentity, action: z.literal('revoke') }),
  z.strictObject({ ...tokenIdentity, action: z.literal('remove') }),
]);

export const cliTokenMetadata = z.object({
  id: z.string(),
  unlinked: z.boolean().optional(),
  name: z.string(),
  revision: z.uuid(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  lifetimeDays: cliTokenLifetime,
  permissions: z.array(cliPermission).default(['read']),
  status: z.enum(['active', 'expired', 'revoked']),
});

export type CliTokenMetadata = z.infer<typeof cliTokenMetadata>;
export type CreateCliTokenInput = z.infer<typeof createCliTokenInput>;
export type ChangeCliTokenInput = z.infer<typeof changeCliTokenInput>;

export const cliTokenList = z.object({
  tokens: z.array(cliTokenMetadata),
  environmentToken: z
    .object({
      expiresAt: z.iso.datetime(),
      status: z.enum(['active', 'expired']),
    })
    .nullable(),
});

export const CLI_USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CLI_USER_CODE_PATTERN = /^[A-Z2-9]{3}-[A-Z2-9]{3}$/;
export const CLI_DEVICE_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const cliUserCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(CLI_USER_CODE_PATTERN, 'Enter a valid device code like ABC-123.');

export const approveCliDeviceInput = createCliTokenInput.extend({
  userCode: cliUserCode,
});

export const denyCliDeviceInput = z.strictObject({
  userCode: cliUserCode,
});

export const cliDeviceLoginMetadata = z.object({
  state: z.enum(['pending', 'approved', 'denied', 'consumed']),
  userCode: z.string(),
  tokenName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  approvedAt: z.iso.datetime().nullable(),
});

export type ApproveCliDeviceInput = z.infer<typeof approveCliDeviceInput>;
export type CliDeviceLoginMetadata = z.infer<typeof cliDeviceLoginMetadata>;
