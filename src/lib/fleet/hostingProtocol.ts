import { z } from 'zod';

export const hostingPhases = [
  'available',
  'upgrade',
  'https',
  'unsupported',
  'preparing',
  'issuing',
  'connecting',
  'configured',
  'conflict',
  'packages',
  'docker',
  'storage',
  'restart',
  'identity',
  'disabled',
  'failed',
] as const;
export type HostingPhase = (typeof hostingPhases)[number];
export const hostReport = z.object({
  phase: z.enum(hostingPhases),
  generation: z.uuid().optional(),
  publicKey: z
    .string()
    .regex(/^[a-zA-Z0-9+/]{120,128}={0,2}$/)
    .optional(),
  serial: z.uuid().optional(),
  localBackup: z.boolean().optional(),
});
export type HostReport = z.infer<typeof hostReport>;
export const tunnelGrant = z.object({
  ca: z.string().max(4096),
  cert: z.string().max(4096),
  serial: z.uuid(),
  ticket: z.string().regex(/^[a-f0-9]{64}$/),
});
export type TunnelGrant = z.infer<typeof tunnelGrant>;
export const hostingInstruction = z.object({
  enabled: z.boolean(),
  generation: z.uuid(),
  grant: tunnelGrant.optional(),
});
export type HostingInstruction = z.infer<typeof hostingInstruction>;
export const managedConnection = tunnelGrant.extend({
  url: z.url({ protocol: /^wss$/ }),
  key: z.string().max(4096),
});
export const tunnelPath = '/api/fleet/public/database-tunnel';
export const tunnelIdentity = 'database-hub.internal';
export interface HostingIntent {
  enabled: boolean;
  generation: string;
  actor: string;
  changedAt: Date;
  pairingIssuedAt?: Date;
  publicKey?: string;
}
