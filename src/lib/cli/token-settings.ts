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

export const createCliTokenInput = z
  .strictObject({
    name: cliTokenName,
    lifetimeDays: cliTokenLifetime,
    permissions: cliPermissionSet.optional(),
    scriptRunnerRead: z.boolean().optional(),
  })
  .refine(
    ({ permissions, scriptRunnerRead }) =>
      !scriptRunnerRead || !permissions || permissions.includes('read'),
    {
      path: ['scriptRunnerRead'],
      message: 'Script Runner read access requires Read permission.',
    }
  );

const tokenIdentity = { id: cliTokenName, revision: z.uuid() };
export const changeCliTokenInput = z.discriminatedUnion('action', [
  z.strictObject({ ...tokenIdentity, action: z.literal('rotate') }),
  z.strictObject({ ...tokenIdentity, action: z.literal('revoke') }),
  z.strictObject({ ...tokenIdentity, action: z.literal('remove') }),
]);

export const cliTokenMetadata = z.object({
  id: z.string(),
  name: z.string(),
  revision: z.uuid(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  lifetimeDays: cliTokenLifetime,
  permissions: z.array(cliPermission).default(['read']),
  scriptRunnerRead: z.boolean().default(false),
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
      scriptRunnerRead: z.boolean().default(false),
    })
    .nullable(),
});
