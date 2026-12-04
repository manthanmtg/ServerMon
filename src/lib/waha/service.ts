import { rm } from 'node:fs/promises';
import { z } from 'zod';
import connectDB from '@/lib/db';
import WahaInstance, { IWahaInstance, maskApiKey } from '@/models/WahaInstance';
import type {
  WahaInstanceDTO, WahaSession, WahaSessionAction, WahaSessionsSnapshot,
} from '@/modules/waha/types';
import { wahaHealth, wahaListSessions, wahaQrImage, wahaSessionAction } from './client';
import {
  DockerCommandRunner,
  defaultDockerCommandRunner,
  findWahaContainer,
} from './docker-enrichment';
import {
  generateWahaApiKey, getLanBaseUrl, getWahaContainerName, getWahaDataPath,
  getWahaRoot, sanitizeWahaSlug,
} from './paths';

const ConnectSchema = z.object({
  mode: z.literal('connect'),
  name: z.string().min(1).max(120).trim(),
  baseUrl: z.string().url().max(500),
  apiKey: z.string().min(1).max(500),
  notes: z.string().max(500).optional(),
  containerName: z.string().max(120).optional(),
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
  baseUrl: z.string().url().max(500).optional(),
  apiKey: z.string().min(1).max(500).optional(),
  enabled: z.boolean().optional(),
  notes: z.string().max(500).nullable().optional(),
  containerName: z.string().max(120).nullable().optional(),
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
    apiKeyMasked: maskApiKey(doc.apiKey ?? ''),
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
    .select('+apiKey')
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
    const doc = await WahaInstance.create({
      name: parsed.name,
      slug,
      baseUrl: parsed.baseUrl,
      apiKey: parsed.apiKey,
      notes: parsed.notes,
      containerName: parsed.containerName,
    });
    return toWahaInstanceDTO(doc as IWahaInstance);
  }
  const slug = await uniqueWahaSlug(sanitizeWahaSlug(parsed.name));
  const bindAddress = parsed.bindAll ? '0.0.0.0' : '127.0.0.1';
  const apiKey = generateWahaApiKey();
  const doc = await WahaInstance.create({
    name: parsed.name,
    slug,
    baseUrl: bindAddress === '0.0.0.0' ? getLanBaseUrl(parsed.port) : `http://127.0.0.1:${parsed.port}`,
    apiKey,
    notes: parsed.notes,
    deployment: {
      managed: true,
      bindAddress,
      port: parsed.port,
      imageTag: parsed.imageTag,
      status: 'pending',
      logs: [],
    },
  });
  return toWahaInstanceDTO(doc as IWahaInstance, { includeApiKey: true });
}

export async function updateWahaInstance(
  id: string,
  input: z.infer<typeof WahaUpdateSchema>
): Promise<WahaInstanceDTO> {
  await connectDB();
  const doc = await WahaInstance.findById(id);
  if (!doc) throw new Error('WAHA instance not found');
  if (input.name !== undefined) doc.name = input.name;
  if (input.baseUrl !== undefined) doc.baseUrl = input.baseUrl;
  if (input.apiKey !== undefined) doc.apiKey = input.apiKey;
  if (input.enabled !== undefined) doc.enabled = input.enabled;
  if (input.notes !== undefined) doc.notes = input.notes ?? undefined;
  if (input.containerName !== undefined) doc.containerName = input.containerName ?? undefined;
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
    await runner.run(['rm', '-f', containerName]);
    message += ` and container ${containerName}`;
    const dataPath = doc.deployment.dataPath ?? getWahaDataPath(doc.slug);
    if (dataPath.startsWith(getWahaRoot())) {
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
    const healthy = await wahaHealth({ baseUrl: doc.baseUrl, apiKey: doc.apiKey ?? '' });
    doc.lastHealthy = healthy;
    doc.lastHealthAt = new Date();
    doc.lastError = healthy ? undefined : 'WAHA /health did not respond with 200';
    await doc.save();
    return { healthy };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    doc.lastHealthy = false;
    doc.lastHealthAt = new Date();
    doc.lastError = message;
    await doc.save();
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
  const container = await findWahaContainer(doc.containerName);
  doc.lastHealthy = healthy;
  doc.lastHealthAt = new Date();
  doc.lastError = error;
  await doc.save();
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
