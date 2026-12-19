import { z } from 'zod';

export const release = '1.4.314';
export const prefix = '/orca/client';
export const entry = prefix + '/web-index.html';
export const unit = 'servermon-orca.service';
const origin = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && /^[a-z0-9.-]+$/.test(url.hostname);
  } catch {
    return false;
  }
});
const port = z.coerce.number().int().min(1024).max(65535);
const path = z
  .string()
  .regex(/^\/[a-zA-Z0-9_./-]+$/)
  .refine((s) => !s.split('/').includes('..'));
export const configSchema = z
  .object({
    app: origin,
    client: origin,
    owner: z.string().regex(/^[a-f\d]{24}$/),
    user: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/),
    mode: z.enum(['external', 'managed']),
    port,
    gateway: port,
    guided: z.literal(true).optional(),
    executable: path.optional(),
    profile: path.optional(),
    codexHome: path.optional(),
    claudeConfig: path.optional(),
    xdgData: path.optional(),
  })
  .refine(
    (c) =>
      (c.user !== 'root' ||
        (c.guided &&
          c.mode === 'managed' &&
          c.port === 6768 &&
          c.gateway === 8919 &&
          !(c.executable || c.profile || c.codexHome || c.claudeConfig || c.xdgData))) &&
      (c.mode === 'managed' || !(c.codexHome || c.claudeConfig || c.xdgData)) &&
      URL.canParse(c.app) &&
      URL.canParse(c.client) &&
      new URL(c.app).hostname !== new URL(c.client).hostname &&
      c.port !== c.gateway
  );
export type Config = z.infer<typeof configSchema>;

export function configuration(env = process.env): Config | undefined {
  if (env.NEXT_PUBLIC_SERVERMON_ORCA !== '1' || !env.JWT_SECRET || env.JWT_SECRET.length < 32)
    return;
  return configSchema.safeParse({
    app: env.SERVERMON_ORIGIN,
    client: env.ORCA_ORIGIN,
    owner: env.ORCA_OWNER_ID,
    user: env.ORCA_USER,
    mode: env.ORCA_MODE ?? 'external',
    port: env.ORCA_PORT ?? 6768,
    gateway: env.ORCA_GATEWAY_PORT ?? 8919,
    executable: env.ORCA_EXECUTABLE,
    profile: env.ORCA_PROFILE,
    codexHome: env.ORCA_CODEX_HOME,
    claudeConfig: env.ORCA_CLAUDE_CONFIG_DIR,
    xdgData: env.ORCA_XDG_DATA_HOME,
  }).data;
}

export function providerEnvironment(c: Config) {
  return {
    ...(c.codexHome ? { CODEX_HOME: c.codexHome } : {}),
    ...(c.claudeConfig ? { CLAUDE_CONFIG_DIR: c.claudeConfig } : {}),
    ...(c.xdgData ? { XDG_DATA_HOME: c.xdgData } : {}),
  };
}

export function advertised(c: Config) {
  return c.client.replace('https:', 'wss:') + prefix;
}
