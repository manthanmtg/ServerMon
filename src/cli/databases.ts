import { postgresProfile } from '../modules/databases/connections';
import { X509Certificate } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { CLI_INPUT_LIMIT, CliError, findCliAction, parseCliInput } from '../lib/cli/contract';
import { readCliText, type CliArgs } from './arguments';
import { resolveCredentials } from './contexts';
import { cliRequest } from './client';

async function readObject(file: string) {
  try {
    const stream = file === '-' ? process.stdin : createReadStream(file);
    return z
      .record(z.string(), z.unknown())
      .parse(JSON.parse(await readCliText(stream, CLI_INPUT_LIMIT)));
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError('INVALID_INPUT', 'Could not read a UTF-8 JSON object from --input.');
  }
}

const numeric = new Set(['memory', 'cpus', 'port', 'hubPort', 'backupHours', 'revision', 'limit']);
const local = new Set([
  'format',
  'context',
  'input',
  'yes',
  'wait',
  'timeout',
  'caFile',
  'serviceFile',
]);
const operation = z.object({ id: z.uuid(), state: z.string(), stage: z.string() });
const submission = z.object({ id: z.string(), nodeId: z.string(), operationId: z.uuid() });

export async function invokeDatabase(
  args: CliArgs,
  resource: string,
  action: string,
  identifier: string | undefined,
  machine: boolean,
  readHidden: (label: string) => Promise<string>
) {
  const descriptor = findCliAction(resource, action);
  if (descriptor.key !== 'database')
    throw new CliError('ACTION_UNKNOWN', 'Unknown database command.');
  const options = args.values;
  const body: Record<string, unknown> =
    options.input === undefined ? {} : await readObject(options.input);
  const confirmation =
    ('confirmation' in descriptor && descriptor.confirmation) ||
    (action === 'create' && (options.publish || body.publish === true));
  if (confirmation && !options.yes) {
    const suggestion =
      'usage' in descriptor
        ? descriptor.usage
        : action === 'create'
          ? 'servermon create databases --name NAME --engine ENGINE --publish --hostname HOST --allow CIDR --yes'
          : 'servermon run ' +
            resource +
            ' ' +
            action +
            (identifier ? ' ' + identifier : '') +
            ' --yes';
    throw new CliError('INVALID_INPUT', 'Confirm this database operation with --yes.', [
      suggestion,
    ]);
  }
  if (options.yes && !confirmation)
    throw new CliError('INVALID_INPUT', 'This command does not accept --yes.');
  if (
    options.caFile !== undefined &&
    (!options.caFile || resource !== 'databases' || action !== 'get')
  )
    throw new CliError('INVALID_INPUT', 'Use --ca-file PATH with get databases.');
  if (
    options.serviceFile !== undefined &&
    (!options.serviceFile ||
      resource !== 'databases' ||
      action !== 'get' ||
      options.serviceFile === options.caFile)
  )
    throw new CliError(
      'INVALID_INPUT',
      'Use --service-file PATH with get databases. Choose a separate CA path.'
    );
  const enrollment =
    resource === 'fleet.nodes' &&
    ['enable-database-hosting', 'retry-database-hosting'].includes(action);
  const waitable =
    enrollment ||
    (resource === 'databases' &&
      confirmation &&
      ![
        'purge',
        'publish',
        'cancel-setup',
        'open-firewall',
        'configure-srv',
        'revoke',
        'transfer',
      ].includes(action));
  const timeout = Number(options.timeout ?? 600);
  if (
    (options.wait && !waitable) ||
    (options.timeout !== undefined && !options.wait) ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 86400
  )
    throw new CliError(
      'INVALID_INPUT',
      'Use --wait for trackable database jobs and an optional --timeout of 1–86400 seconds.'
    );
  function add(key: string, value: unknown) {
    if (Object.hasOwn(body, key))
      throw new CliError('INVALID_INPUT', 'Supply ' + key + ' only once.');
    body[key] = value;
  }
  if (identifier !== undefined)
    add('idField' in descriptor ? descriptor.idField : 'id', identifier);
  if (confirmation) add('confirm', true);
  for (const [key, value] of Object.entries(options)) {
    if (local.has(key)) continue;
    const field =
      key === 'memory'
        ? 'memoryMb'
        : key === 'database'
          ? action === 'create'
            ? 'databaseName'
            : 'id'
          : key;
    if (numeric.has(key) && String(value).trim() === '')
      throw new CliError('INVALID_INPUT', 'Missing numeric value.');
    add(field, numeric.has(key) ? Number(value) : value);
  }
  if ('password' in descriptor.schema.shape && !Object.hasOwn(body, 'password')) {
    if (machine || !process.stdin.isTTY || !process.stderr.isTTY)
      throw new CliError(
        'INVALID_INPUT',
        'Supply password in a JSON object with --input - or a protected file.'
      );
    body.password = await readHidden('New database password: ');
    if (body.password !== (await readHidden('Confirm database password: ')))
      throw new CliError('INVALID_INPUT', 'Passwords do not match.');
  }
  const input = parseCliInput(descriptor.schema, body);
  const credentials = await resolveCredentials(options.context);
  if (options.wait) {
    const session = await cliRequest(credentials, '/session');
    if (
      !z
        .object({ permissions: z.array(z.string()) })
        .parse(session.data)
        .permissions.includes('read')
    )
      throw new CliError('INSUFFICIENT_SCOPE', 'Waiting requires read access. No job submitted.');
  }
  const result = await cliRequest(credentials, '/resources/' + resource + '/' + action, input);
  let profile: string | undefined;
  if (options.serviceFile) {
    const identifier = z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/i);
    const parsed = z
      .object({
        templateId: z.literal('postgres'),
        sslMode: z.literal('require'),
        username: identifier,
        databaseName: identifier,
        endpoint: z.object({
          tlsMode: z.enum(['letsencrypt', 'private']).optional(),
          host: z.hostname(),
          port: z.number().int().min(1024).max(65535),
        }),
      })
      .safeParse(result.data);
    if (!parsed.success)
      throw new CliError('CONFLICT', 'A published PostgreSQL database is required.');

    profile = postgresProfile(parsed.data, parsed.data.endpoint).contents;
  }
  if (options.caFile) {
    const parsed = z.object({ ca: z.string() }).safeParse(result.data);
    if (!parsed.success) throw new CliError('CONFLICT', 'CA unavailable. Check deployment status.');
    try {
      const cert = new X509Certificate(parsed.data.ca);
      if (!cert.ca) throw new Error();
      await writeFile(options.caFile, cert.toString() + '\n', { flag: 'wx', mode: 0o600 });
    } catch {
      throw new CliError(
        'INVALID_INPUT',
        'Could not export the CA. Check the certificate and choose a new, writable file path.'
      );
    }
  }
  if (options.serviceFile && profile) {
    try {
      await writeFile(options.serviceFile, profile, { flag: 'wx', mode: 0o600 });
    } catch {
      throw new CliError('INVALID_INPUT', 'Could not export profile. Choose a new writable path.');
    }
  }
  if (!options.wait) return result;
  if (enrollment) {
    const schema = z.object({ generation: z.uuid().nullable(), phase: z.string() });
    const { generation } = schema.parse(result.data);
    const { slug } = z.object({ slug: z.string() }).parse(input);
    const deadline = Date.now() + timeout * 1000;
    while (Date.now() < deadline) {
      const status = await cliRequest(
        credentials,
        '/resources/fleet.nodes/database-hosting',
        { slug },
        AbortSignal.timeout(Math.max(1, deadline - Date.now()))
      );
      const current = schema.parse(status.data);
      if (current.generation !== generation)
        throw new CliError('CONFLICT', 'Enrollment changed. Check database-hosting on this node.');
      if (current.phase === 'ready') return status;
      if (
        ['identity', 'unsupported', 'https', 'upgrade', 'failed', 'disabled'].includes(
          current.phase
        )
      )
        throw new CliError(
          'CONFLICT',
          'Enrollment requires attention. Check database-hosting on this node.'
        );
      await delay(Math.min(2000, Math.max(0, deadline - Date.now())));
    }
    throw new CliError(
      'TRANSPORT_ERROR',
      'Enrollment is still pending. Check database-hosting on this node.'
    );
  }
  if (action === 'create') {
    const { id, nodeId, warning } = z
      .object({ id: z.string(), nodeId: z.string(), warning: z.string().optional() })
      .parse(result.data);
    if (warning) throw new CliError('CONFLICT', warning);
    const deadline = Date.now() + timeout * 1000;
    while (Date.now() < deadline) {
      const detail = await cliRequest(
        credentials,
        '/resources/databases/get',
        { id, node: nodeId },
        AbortSignal.timeout(Math.max(1, deadline - Date.now()))
      );
      const { setup, endpoint } = z
        .object({
          setup: z.object({ stage: z.string(), error: z.string().optional() }).nullish(),
          endpoint: z.object({ status: z.string() }).nullish(),
        })
        .parse(detail.data);
      if (!setup && endpoint?.status === 'listening') return detail;
      if (!setup || setup.stage === 'failed')
        throw new CliError(
          'CONFLICT',
          setup?.error ?? 'Setup stopped. Check Network & TLS for database ' + id + '.'
        );
      await delay(Math.min(1500, Math.max(0, deadline - Date.now())));
    }
    throw new CliError(
      'TRANSPORT_ERROR',
      'Setup may still be running. Check database ' + id + ' with get databases.'
    );
  }
  const job = submission.parse(result.data);
  const deadline = Date.now() + timeout * 1000;
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const detail = await cliRequest(
      credentials,
      '/resources/databases/get',
      { id: job.id, node: job.nodeId },
      AbortSignal.timeout(Math.max(1, remaining))
    ).catch(() => {
      throw new CliError(
        'TRANSPORT_ERROR',
        'Unable to track submitted job ' +
          job.operationId +
          '. Check its status with get databases.'
      );
    });
    const { operation: current, observed } = z
      .object({ operation: operation.nullish(), observed: z.unknown().optional() })
      .parse(detail.data);
    if (current?.id !== job.operationId)
      throw new CliError(
        'CONFLICT',
        'Job ' + job.operationId + ' is no longer the latest operation.'
      );
    if (current.state === 'succeeded')
      return {
        ...result,
        data: { ...job, operation: current, ...(action === 'health' && { observed }) },
      };
    if (!['queued', 'running'].includes(current.state))
      throw new CliError(
        'CONFLICT',
        'Database job ' + job.operationId + ' ' + current.state + ' at ' + current.stage
      );
    await delay(Math.min(1500, Math.max(0, deadline - Date.now())));
  }
  throw new CliError(
    'TRANSPORT_ERROR',
    'Timed out waiting for job ' + job.operationId + '. It may still be running.'
  );
}
