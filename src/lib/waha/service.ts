import { rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import connectDB from '@/lib/db';
import WahaInstance, {
  IWahaInstance,
  WahaInstanceZodSchema,
  maskApiKey,
} from '@/models/WahaInstance';
import type {
  WahaInstanceDTO,
  WahaSession,
  WahaSessionAction,
  WahaSessionsSnapshot,
} from '@/modules/waha/types';
import { wahaHealth, wahaListSessions, wahaQrImage, wahaSessionAction } from './client';
import {
  DockerCommandRunner,
  defaultDockerCommandRunner,
  findWahaContainer,
} from './docker-enrichment';
import {
  generateWahaApiKey,
  getLanBaseUrl,
  getWahaContainerName,
  getWahaDataPath,
  getWahaRoot,
  sanitizeWahaSlug,
} from './paths';
import { wahaBaseUrlSchema } from './url';

// Container names are passed as argv elements to docker; a name like
// `--volumes` would be parsed as a flag. Anchor the name to a leading
// alphanumeric so it can never start with a dash.
const WAHA_CONTAINER_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

const ConnectSchema = z.object({
  mode: z.literal('connect'),
  name: z.string().min(1).max(120).trim(),
  baseUrl: wahaBaseUrlSchema,
  apiKey: z.string().min(1).max(500),
  notes: z.string().max(500).optional(),
  containerName: z.string().max(120).regex(WAHA_CONTAINER_NAME_REGEX).optional(),
});

const DeploySchema = z.object({
  mode: z.literal('deploy'),
  name: z.string().min(1).max(120).trim(),
  port: z.coerce.number().int().min(1).max(65535),
  bindAll: z.boolean().default(false),
  imageTag: z
    .string()
    .regex(/^[A-Za-z0-9._-]+$/)
    .max(120)
    .optional(),
  notes: z.string().max(500).optional(),
});

export const WahaCreateSchema = z.discriminatedUnion('mode', [ConnectSchema, DeploySchema]);

export const WahaUpdateSchema = z.object({
  name: z.string().min(1).max(120).trim().optional(),
  baseUrl: wahaBaseUrlSchema.optional(),
  apiKey: z.string().min(1).max(500).optional(),
  enabled: z.boolean().optional(),
  notes: z.string().max(500).nullable().optional(),
  containerName: z.string().max(120).regex(WAHA_CONTAINER_NAME_REGEX).nullable().optional(),
});

export function toWahaInstanceDTO(
  doc: IWahaInstance,
  options: { includeApiKey?: boolean } = {}
): WahaInstanceDTO & { apiKey?: string } {
  const deployment = doc.deployment;
  const dto: WahaInstanceDTO & { apiKey?: string } = {
    id: String(doc._id),
    name: doc.name,
    slug: doc.slug,
    baseUrl: doc.baseUrl,
    apiKeyMasked: doc.keyLast4 ? `••••${doc.keyLast4}` : maskApiKey(doc.apiKey ?? ''),
    enabled: doc.enabled,
    notes: doc.notes,
    containerName: doc.containerName,
    deployment: deployment
      ? {
          managed: deployment.managed,
          bindAddress: deployment.bindAddress,
          port: deployment.port,
          imageTag: deployment.imageTag,
          dataPath: deployment.dataPath,
          status: deployment.status,
          logs: deployment.logs ?? [],
          deployedAt: deployment.deployedAt ? deployment.deployedAt.toISOString() : null,
        }
      : null,
    lastHealthAt: doc.lastHealthAt ? doc.lastHealthAt.toISOString() : null,
    lastHealthy: doc.lastHealthy ?? null,
    lastError: doc.lastError ?? null,
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : new Date().toISOString(),
  };
  if (options.includeApiKey) dto.apiKey = doc.apiKey;
  return dto;
}

// Check-then-insert has a race under concurrent creates; accepted for the admin
// UI — the slug unique index is the backstop that rejects the loser.
async function uniqueWahaSlug(base: string): Promise<string> {
  let candidate = base;
  for (let attempt = 2; attempt < 100; attempt += 1) {
    const existing = await WahaInstance.findOne({ slug: candidate }).lean();
    if (!existing) return candidate;
    candidate = `${base}-${attempt}`;
  }
  return `${base}-${Date.now()}`;
}

export async function listWahaInstances(): Promise<WahaInstanceDTO[]> {
  await connectDB();
  const docs = await WahaInstance.find()
    .sort({ createdAt: 1 })
    // No +apiKey here: raw keys never enter memory just for masking; keyLast4
    // (stored at write time) provides the mask.
    .lean<IWahaInstance[]>();
  return docs.map((doc) => toWahaInstanceDTO(doc));
}

export async function createWahaInstance(
  input: z.input<typeof WahaCreateSchema>
): Promise<WahaInstanceDTO & { apiKey?: string }> {
  await connectDB();
  const parsed = WahaCreateSchema.parse(input);
  if (parsed.mode === 'connect') {
    const slug = await uniqueWahaSlug(sanitizeWahaSlug(parsed.name));
    // WahaInstanceZodSchema.parse guards the write with the model's own
    // constraints (baseUrl grammar, containerName argv safety, keyLast4 cap);
    // the mongoose schema remains the persistence-layer backstop.
    const doc = await WahaInstance.create(
      WahaInstanceZodSchema.parse({
        name: parsed.name,
        slug,
        baseUrl: parsed.baseUrl,
        apiKey: parsed.apiKey,
        keyLast4: parsed.apiKey.slice(-4),
        notes: parsed.notes,
        containerName: parsed.containerName,
      })
    );
    return toWahaInstanceDTO(doc as IWahaInstance);
  }
  const slug = await uniqueWahaSlug(sanitizeWahaSlug(parsed.name));
  const bindAddress = parsed.bindAll ? '0.0.0.0' : '127.0.0.1';
  const apiKey = generateWahaApiKey();
  const doc = await WahaInstance.create(
    WahaInstanceZodSchema.parse({
      name: parsed.name,
      slug,
      baseUrl:
        bindAddress === '0.0.0.0' ? getLanBaseUrl(parsed.port) : `http://127.0.0.1:${parsed.port}`,
      apiKey,
      keyLast4: apiKey.slice(-4),
      notes: parsed.notes,
      deployment: {
        managed: true,
        bindAddress,
        port: parsed.port,
        imageTag: parsed.imageTag,
        status: 'pending',
        logs: [],
      },
    })
  );
  return toWahaInstanceDTO(doc as IWahaInstance, { includeApiKey: true });
}

export async function updateWahaInstance(
  id: string,
  input: z.input<typeof WahaUpdateSchema>
): Promise<WahaInstanceDTO> {
  await connectDB();
  const parsed = WahaUpdateSchema.parse(input);
  const doc = await WahaInstance.findById(id);
  if (!doc) throw new Error('WAHA instance not found');
  if (parsed.name !== undefined) doc.name = parsed.name;
  if (parsed.baseUrl !== undefined) doc.baseUrl = parsed.baseUrl;
  if (parsed.apiKey !== undefined) {
    doc.apiKey = parsed.apiKey;
    doc.keyLast4 = parsed.apiKey.slice(-4);
  }
  if (parsed.enabled !== undefined) doc.enabled = parsed.enabled;
  if (parsed.notes !== undefined) doc.notes = parsed.notes ?? undefined;
  if (parsed.containerName !== undefined) doc.containerName = parsed.containerName ?? undefined;
  await doc.save();
  return toWahaInstanceDTO(doc);
}

export async function deleteWahaInstance(
  id: string,
  runner: DockerCommandRunner = defaultDockerCommandRunner
): Promise<{ message: string }> {
  await connectDB();
  const doc = await WahaInstance.findById(id);
  if (!doc) throw new Error('WAHA instance not found');
  let message = `Removed WAHA instance ${doc.name}`;
  if (doc.deployment?.managed) {
    const containerName = doc.containerName ?? getWahaContainerName(doc.slug);
    const containerResult = await runner.run(['rm', '-f', '--', containerName]);
    // A failed `docker rm -f` (other than "No such container") means the
    // container may still be running with --restart unless-stopped. Aborting
    // before deleting the row/data dir keeps it recoverable instead of orphaned.
    if (containerResult.code !== 0 && !/No such container/i.test(containerResult.output)) {
      throw new Error(
        `Container removal failed: ${containerResult.output.trim() || 'docker error'}`
      );
    }
    message += ` and container ${containerName}`;
    const dataPath = doc.deployment.dataPath ?? getWahaDataPath(doc.slug);
    // path.relative guard: `startsWith` alone accepts sibling prefixes such as
    // /var/lib/servermon/waha-backup.
    const rel = path.relative(getWahaRoot(), dataPath);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      await rm(dataPath, { recursive: true, force: true });
      message += ' and data';
    }
  }
  await doc.deleteOne();
  return { message };
}

export async function checkWahaInstanceHealth(
  id: string
): Promise<{ healthy: boolean; error?: string }> {
  await connectDB();
  const doc = await WahaInstance.findById(id).select('+apiKey');
  if (!doc) throw new Error('WAHA instance not found');
  try {
    const health = await wahaHealth({ baseUrl: doc.baseUrl, apiKey: doc.apiKey ?? '' });
    const healthy = health.ok;
    const lastError = healthy
      ? undefined
      : 'WAHA /health did not respond with 200' + (health.status ? ` (HTTP ${health.status})` : '');
    // Targeted update instead of doc.save(): a monitoring read must not clobber
    // concurrent edits made to other fields by the admin UI.
    const now = new Date();
    if (healthy) {
      await WahaInstance.updateOne(
        { _id: doc._id },
        { $set: { lastHealthy: true, lastHealthAt: now }, $unset: { lastError: 1 } }
      );
    } else {
      await WahaInstance.updateOne(
        { _id: doc._id },
        { $set: { lastHealthy: false, lastHealthAt: now, lastError } }
      );
    }
    return { healthy };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const now = new Date();
    await WahaInstance.updateOne(
      { _id: doc._id },
      { $set: { lastHealthy: false, lastHealthAt: now, lastError: message } }
    );
    return { healthy: false, error: message };
  }
}

export async function getWahaInstanceSessions(id: string): Promise<WahaSessionsSnapshot> {
  await connectDB();
  const doc = await WahaInstance.findById(id).select('+apiKey');
  if (!doc) throw new Error('WAHA instance not found');
  let sessions: WahaSession[] = [];
  let healthy = false;
  let error: string | undefined;
  try {
    sessions = await wahaListSessions({ baseUrl: doc.baseUrl, apiKey: doc.apiKey ?? '' });
    healthy = true;
  } catch (err: unknown) {
    error = err instanceof Error ? err.message : String(err);
  }
  // Only probe the local docker daemon for instances we can plausibly own:
  // an explicit container name, or a locally managed deployment. Otherwise a
  // remote connected instance would misattribute whatever local WAHA container
  // happens to exist.
  const container =
    doc.containerName || doc.deployment?.managed
      ? await findWahaContainer(doc.containerName)
      : { containerFound: false };
  // Targeted update instead of doc.save(): a monitoring read must not clobber
  // concurrent edits made to other fields by the admin UI.
  const now = new Date();
  if (healthy) {
    await WahaInstance.updateOne(
      { _id: doc._id },
      {
        $set: { lastHealthy: true, lastHealthAt: now },
        $unset: { lastError: 1 },
      }
    );
  } else {
    await WahaInstance.updateOne(
      { _id: doc._id },
      {
        $set: { lastHealthy: false, lastHealthAt: now, lastError: error ?? 'Unknown error' },
      }
    );
  }
  return {
    instanceId: String(doc._id),
    instanceName: doc.name,
    baseUrl: doc.baseUrl,
    sessions,
    container,
    healthy,
    error,
    checkedAt: new Date().toISOString(),
  };
}

export async function runWahaSessionAction(
  id: string,
  session: string,
  action: WahaSessionAction
): Promise<{ qr?: string }> {
  await connectDB();
  const doc = await WahaInstance.findById(id).select('+apiKey');
  if (!doc) throw new Error('WAHA instance not found');
  const clientOptions = { baseUrl: doc.baseUrl, apiKey: doc.apiKey ?? '' };
  if (action === 'qr') {
    const bytes = await wahaQrImage(clientOptions, session);
    return { qr: `data:image/png;base64,${Buffer.from(bytes).toString('base64')}` };
  }
  await wahaSessionAction(clientOptions, session, action);
  return {};
}
