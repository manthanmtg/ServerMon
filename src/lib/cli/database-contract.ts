import { dataRootSchema } from '../../modules/databases/storage';
import { z } from 'zod';

const node = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const name = z.string().trim().min(1).max(80);
const target = { node: node.default('hub') };
const instance = { ...target, id: name.describe('Database name, slug or immutable ID') };
const confirm = { confirm: z.literal(true) };
const page = {
  limit: z.number().int().min(1).max(100).default(50),
  cursor: z
    .string()
    .regex(/^\d{1,8}$/)
    .optional(),
};
const port = z.number().int().min(1).max(65535);
const password = z
  .string()
  .min(12)
  .max(255)
  .regex(/^[^\x00-\x1f\x7f]+$/)
  .refine((v) => v.trim() === v);
const allow = z.union([
  z.array(z.cidrv4().or(z.cidrv6())).min(1).max(64),
  z.tuple([z.literal('all')]),
]);
const hostname = z.hostname();
const srv = z.enum(['manual', 'cloudflare']);
const backupHours = z.number().int().min(0).max(168);
const job = {
  ...instance,
  ...confirm,
  idempotencyKey: z.uuid().optional(),
  revision: z.number().int().positive().optional(),
};
function command<N extends string, S extends z.ZodRawShape>(
  name: N,
  description: string,
  shape: S,
  usage = ''
) {
  return {
    name,
    key: 'database',
    scope: 'execute',
    description,
    confirmation: true,
    idField: 'id',
    schema: z.strictObject({ ...job, ...shape }),
    usage: 'servermon run databases ' + name + ' ID' + usage + ' --yes',
  } as const;
}
function hosting<N extends string>(
  name: N,
  description: string,
  action: 'enable' | 'disable' | 'retry' | 'gateway'
) {
  return {
    name,
    key: 'database',
    scope: 'execute',
    description,
    confirmation: true,
    idField: 'slug',
    hosting: action,
    schema: z.strictObject({
      slug: node,
      ...confirm,
      ...(action === 'gateway' ? { bind: z.ipv4().or(z.ipv6()) } : {}),
    }),
    usage:
      'servermon run fleet.nodes ' +
      name +
      ' SLUG' +
      (action === 'gateway' ? ' --bind IP' : '') +
      ' --yes',
  } as const;
}
export const hostingActions = [
  {
    name: 'database-hosting',
    key: 'database',
    scope: 'read',
    description: 'Inspect database enrollment and hub interfaces',
    idField: 'slug',
    schema: z.strictObject({ slug: node }),
  },
  hosting('enable-database-hosting', 'Enroll a paired ServerMon node', 'enable'),
  hosting('retry-database-hosting', 'Retry enrollment', 'retry'),
  hosting(
    'disable-database-hosting',
    'Disable database hosting and withdraw its routes',
    'disable'
  ),
  hosting('database-gateway', 'Set the shared hub gateway interface', 'gateway'),
] as const;
export const databaseResources = [
  {
    name: 'databases',
    description: 'TLS databases on the Hub or a Fleet node (--node SLUG)',
    actions: [
      {
        name: 'list',
        key: 'database',
        scope: 'read',
        description: 'List managed databases',
        schema: z.strictObject({ ...target, ...page }),
      },
      {
        name: 'get',
        key: 'database',
        scope: 'read',
        description: 'Read health, operation, recovery points, CA and redacted connections',
        idField: 'id',
        schema: z.strictObject(instance),
      },
      {
        name: 'create',
        key: 'database',
        scope: 'write',
        description:
          'Create a private draft or use --publish to deploy, back up and publish through the hub.',
        usage:
          'servermon create databases --name NAME --engine postgres --node SLUG [--data-root /data] [--publish --hostname HOST --allow CIDR|all --yes] [--hub-port PORT] [--manage-firewall] [--wait]',
        schema: z
          .strictObject({
            ...target,
            name,
            dataRoot: dataRootSchema
              .optional()
              .describe(
                'Existing directory on the deployment host. Omit for its configured default.'
              ),
            engine: z.enum(['postgres', 'mysql', 'mongo']),
            password,
            version: z.string().min(1).max(12).optional(),
            port: port.optional(),
            username: name.optional(),
            databaseName: name.optional(),
            hostname: hostname.optional(),
            memoryMb: z.number().int().min(512).max(1048576).optional(),
            cpus: z.number().min(0.25).max(256).optional(),
            backupHours: backupHours.optional(),
            restartPolicy: z.enum(['unless-stopped', 'always', 'on-failure', 'no']).optional(),
            publish: z.literal(true).optional(),
            hubPort: port.min(1024).optional(),
            allow: allow.optional(),
            tlsMode: z.enum(['letsencrypt', 'private']).optional(),
            srv: srv.optional(),
            manageFirewall: z.boolean().optional(),
            confirm: z.literal(true).optional(),
          })
          .refine(
            (v) =>
              v.publish
                ? Boolean(v.hostname && v.allow && v.confirm && !(v.engine === 'mysql' && v.srv))
                : [v.hubPort, v.allow, v.tlsMode, v.srv, v.manageFirewall, v.confirm].every(
                    (field) => field === undefined
                  ),
            'Use --publish with --hostname, --allow and --yes for public database creation.'
          ),
      },
      command('deploy', 'Deploy the reserved database', {}),
      command('start', 'Start a stopped database', {}),
      command('stop', 'Stop a database', {}),
      command('restart', 'Restart a database', {}),
      command('health', 'Queue a live health and TLS check', {}),
      command('backup', 'Create an encrypted backup', {}),
      command(
        'configure',
        'Set the backup interval in hours (0 disables)',
        { backupHours },
        ' --backup-hours HOURS'
      ),
      command(
        'restore',
        'Restore to a new instance',
        {
          backupId: z.uuid(),
          name,
          port,
          password,
          hostname: hostname.optional(),
          dataRoot: dataRootSchema.optional(),
        },
        ' --backup-id UUID --name NAME --port PORT'
      ),
      command('rotate-password', 'Replace the database password', { password }),
      command('set-reader', 'Create or rotate the read-only account', { password }),
      command('drop-reader', 'Remove the read-only account', {}),
      command('renew-certificate', 'Renew the TLS certificate', { hostname: hostname.optional() }),
      command('transfer', 'Transfer local ownership to the Fleet hub', {}),
      command('retire', 'Retire an instance', {}),
      command(
        'purge',
        'Permanently remove a retired instance',
        { confirmName: name },
        ' --confirm-name NAME'
      ),
      {
        name: 'configure-srv',
        key: 'database',
        scope: 'execute',
        confirmation: true,
        idField: 'id',
        description: 'Enable or recheck SRV discovery on a listening database endpoint',
        usage: 'servermon run databases configure-srv ID --srv manual|cloudflare --yes',
        schema: z.strictObject({ ...instance, ...confirm, srv }),
      },
      {
        name: 'gateway-port',
        key: 'database',
        scope: 'execute',
        idField: 'id',
        description: 'Find or check an available TCP port on the database gateway',
        usage: 'servermon run databases gateway-port ID [--node SLUG] [--port PORT]',
        schema: z.strictObject({ ...instance, port: port.min(1024).optional() }),
      },
      {
        name: 'publish',
        key: 'database',
        scope: 'execute',
        description: 'Expose a TLS database via the hub to selected networks or all clients',
        confirmation: true,
        idField: 'id',
        usage:
          'servermon run databases publish ID --hostname HOST [--port PORT] [--tls-mode letsencrypt|private] [--srv manual|cloudflare] --allow CIDR|all [--manage-firewall] --yes',
        schema: z.strictObject({
          ...instance,
          ...confirm,
          hostname,
          port: port.min(1024).optional(),
          tlsMode: z.enum(['letsencrypt', 'private']).optional(),
          srv: srv.optional(),
          allow,
          manageFirewall: z.boolean().optional(),
        }),
      },
      {
        name: 'cancel-setup',
        key: 'database',
        scope: 'execute',
        confirmation: true,
        idField: 'id',
        description: 'Cancel automatic publication and keep the database private',
        usage: 'servermon run databases cancel-setup ID --yes',
        schema: z.strictObject({ ...instance, ...confirm }),
      },
      {
        name: 'open-firewall',
        key: 'database',
        scope: 'execute',
        description: 'Apply the existing endpoint policy to UFW on the hub',
        confirmation: true,
        idField: 'id',
        usage: 'servermon run databases open-firewall ID --port PORT --allow CIDR|all --yes',
        schema: z.strictObject({ ...instance, ...confirm, port: port.min(1024), allow }),
      },
      {
        name: 'revoke',
        key: 'database',
        scope: 'execute',
        description: 'Withdraw the public endpoint. Use immutable IDs for offline nodes.',
        confirmation: true,
        idField: 'id',
        usage: 'servermon run databases revoke ID --yes',
        schema: z.strictObject({ ...instance, ...confirm }),
      },
    ],
  },
  {
    name: 'databases.backups',
    description: 'Encrypted recovery points',
    actions: [
      {
        name: 'list',
        key: 'database',
        scope: 'read',
        description: 'List recovery points for one database',
        usage: 'servermon list databases.backups --database ID [--node SLUG]',
        schema: z.strictObject({ ...instance, ...page }),
      },
    ],
  },
  {
    name: 'databases.endpoints',
    description: 'Public database routes on this hub',
    actions: [
      {
        name: 'list',
        key: 'database',
        scope: 'read',
        description: 'List published routes including offline targets',
        usage: 'servermon list databases.endpoints [--node SLUG]',
        schema: z.strictObject({ ...page, node: node.optional() }),
      },
    ],
  },
] as const;
