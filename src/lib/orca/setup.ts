import { z } from 'zod';
import connectDB from '../db';
import { configuration, configSchema, type Config } from './config';
import { workspaceHost } from './address';
import { fleetOrigin } from './host';

const registration = z.object({ host: z.string(), user: z.string(), owner: z.string() });
type Registration = z.infer<typeof registration>;
async function registry() {
  return (await connectDB()).connection.collection<Registration & { _id: string }>('orcaSetup');
}
export function guidedConfig(input: Registration): Config | undefined {
  const { host, user, owner } = input;
  const client = workspaceHost(host);
  if (!client) return;
  return configSchema.safeParse({
    app: 'https://' + host,
    client: 'https://' + client,
    owner,
    user,
    mode: 'managed',
    port: 6768,
    gateway: 8919,
    guided: true,
  }).data;
}
export function setupAllowed() {
  return (
    process.env.SERVERMON_ORCA_DISABLED !== '1' &&
    process.env.NEXT_PUBLIC_SERVERMON_ORCA !== '0' &&
    !process.env.ORCA_GATEWAY_PORT &&
    !process.env.ORCA_PORT &&
    !process.env.ORCA_CODEX_HOME &&
    !process.env.ORCA_CLAUDE_CONFIG_DIR &&
    !process.env.ORCA_XDG_DATA_HOME &&
    !process.env.ORCA_MODE &&
    !process.env.ORCA_OWNER_ID &&
    !process.env.ORCA_USER &&
    !process.env.ORCA_ORIGIN &&
    !process.env.ORCA_PROFILE &&
    !process.env.ORCA_EXECUTABLE &&
    process.env.NEXT_PUBLIC_SERVERMON_ORCA !== '1'
  );
}
export async function currentConfig() {
  if (process.env.SERVERMON_ORCA_DISABLED === '1') return;
  const manual = configuration();
  if (manual || !setupAllowed() || !process.env.MONGO_URI) return manual;
  const stored = await (await registry()).findOne({ _id: 'local' });
  if (!stored) return;
  const c = guidedConfig(registration.parse(stored));
  if (!c || (process.env.JWT_SECRET?.length ?? 0) < 32)
    throw new Error('Invalid saved Orca configuration');
  return c;
}
export async function register(c: Config) {
  const collection = await registry();
  try {
    await collection.insertOne({
      _id: 'local',
      host: new URL(c.app).host,
      user: c.user,
      owner: c.owner,
    });
    return true;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) return false;
    throw error;
  }
}
export async function hubLink(c: Config) {
  const origin = await fleetOrigin();
  if (origin && origin !== c.app && origin !== c.client)
    return origin + '/orca/fleet?server=' + encodeURIComponent(new URL(c.app).hostname);
}
