import { randomBytes, createHash } from 'node:crypto';
import { z } from 'zod';
import connectDB from '../db';
import User from '../../models/User';
import { providerEnvironment, type Config } from './config';

const identity = z.object({
  sid: z.string().uuid(),
  auth_time: z.number(),
  exp: z.number(),
  user: z.object({ id: z.string(), role: z.literal('admin') }),
});
type Grant = {
  _id: string;
  sid: string;
  owner: string;
  origin: string;
  instance: string;
  expires: Date;
  validUntil: Date;
};
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
// Changing the local profile, owner or parent origin invalidates earlier grants.
const instance = (c: Config) =>
  digest(
    JSON.stringify([c.app, c.user, c.mode, c.port, c.profile, c.executable, providerEnvironment(c)])
  );
const secret = () => randomBytes(32).toString('hex');
export const cookie = '__Host-orca';
async function grants() {
  const db = await connectDB();
  return db.connection.collection<Grant>('orcaGrants');
}
async function active(c: Pick<Config, 'owner'>, sid: string) {
  const store = await grants();
  return (
    !(await store.findOne({ _id: 'logout-' + sid })) &&
    !!(await User.exists({ _id: c.owner, role: 'admin', isActive: true }))
  );
}

export async function authorize(c: Pick<Config, 'owner'>, payload: unknown) {
  const actor = identity.safeParse(payload).data;
  if (
    !actor ||
    actor.user.id !== c.owner ||
    actor.exp * 1000 <= Date.now() ||
    (actor.auth_time + 86400) * 1000 <= Date.now() ||
    !(await active(c, actor.sid))
  )
    return;
  return actor;
}

export async function revoke(sid: unknown) {
  if (typeof sid !== 'string' || !z.string().uuid().safeParse(sid).success) return;
  const store = await grants();
  // Logout can precede the first ticket on hosts using guided setup.
  await store.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  await store.updateOne(
    { _id: 'logout-' + sid },
    { $set: { expires: new Date(Date.now() + 26 * 3600000) } },
    { upsert: true }
  );
  await store.deleteMany({ sid });
}

export async function ticket(c: Config, actor: z.infer<typeof identity>) {
  const code = secret();
  const store = await grants();
  await store.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  await store.insertOne({
    _id: digest(code),
    sid: actor.sid,
    owner: c.owner,
    origin: c.client,
    instance: instance(c),
    expires: new Date(Date.now() + 30000),
    validUntil: new Date(Math.min(actor.exp, actor.auth_time + 86400) * 1000),
  });
  return code;
}

export async function exchange(c: Config, code: string) {
  const store = await grants();
  const grant = await store.findOneAndDelete({
    _id: digest(code),
    owner: c.owner,
    origin: c.client,
    instance: instance(c),
    expires: { $gt: new Date() },
    validUntil: { $gt: new Date() },
  });
  if (!grant || !(await active(c, grant.sid))) return;
  const token = secret();
  await store.insertOne({ ...grant, _id: 'access-' + digest(token), expires: grant.validUntil });
  return (
    cookie +
    '=' +
    token +
    '; Path=/; HttpOnly; Secure; SameSite=Strict; Expires=' +
    grant.validUntil.toUTCString()
  );
}

export async function allowed(c: Config, header = '') {
  const token = header.match(/(?:^|;\s*)__Host-orca=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!token) return false;
  const grant = await (
    await grants()
  ).findOne({
    _id: 'access-' + digest(token),
    owner: c.owner,
    origin: c.client,
    instance: instance(c),
    expires: { $gt: new Date() },
  });
  return !!grant && active(c, grant.sid);
}
