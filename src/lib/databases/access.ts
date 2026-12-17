import { z } from 'zod';
import { DatabaseFault, requireState } from './runtime';

const scope = z.enum(['view', 'operate', 'publish', 'restore', 'rotate', 'purge', 'explore']);
const policy = z.record(z.string().regex(/^[a-f0-9]{24}$/), z.array(scope));

// This policy only narrows the existing active administrator check. A configured
// allowlist requires explicit membership, including for read-only requests.
export function requireDatabaseAccess(actor: string, permission: z.infer<typeof scope>) {
  const configured = process.env.SERVERMON_DATABASE_ACCESS;
  if (configured === undefined) return;
  let permissions;
  try {
    permissions = policy.parse(JSON.parse(configured))[actor];
  } catch {
    throw new DatabaseFault('Invalid database access policy', 503);
  }
  requireState(
    permissions?.includes('view') && permissions.includes(permission),
    'Missing database permission for ' + permission,
    403
  );
}
