import connectDB from '@/lib/db';
import CustomEndpoint, {
  CustomEndpointZodSchema,
  type ICustomEndpointDTO,
} from '@/models/CustomEndpoint';
import EndpointExecutionLog from '@/models/EndpointExecutionLog';
import { slugify } from '@/lib/utils';
import type { z } from 'zod';
import { endpointSummary, type EndpointSummaryRow } from './module-inventory';
import { CliError } from './contract';
import type { endpointCreateInput, endpointLogInput, endpointUpdateInput } from './contract';

const queryTimeout = 5000;

type EndpointCreateInput = z.output<typeof endpointCreateInput>;
type EndpointUpdateInput = z.output<typeof endpointUpdateInput>;
type EndpointLogInput = z.output<typeof endpointLogInput>;

type ExistingEndpoint = Partial<ICustomEndpointDTO> & {
  _id: { toString: () => string } | string;
  slug: string;
  name: string;
  executionCount?: number;
  lastExecutedAt?: Date | null;
  lastStatus?: number | null;
};

function validationError(error: z.ZodError): CliError {
  return new CliError('INVALID_INPUT', error.issues[0]?.message ?? 'Invalid endpoint record.');
}

async function findEndpointBySlug(slug: string) {
  await connectDB();
  return (await CustomEndpoint.findOne({ slug })
    .maxTimeMS(queryTimeout)
    .lean()) as ExistingEndpoint | null;
}

function endpointId(endpoint: { _id: string | { toString(): string } }): string {
  return typeof endpoint._id === 'string' ? endpoint._id : endpoint._id.toString();
}

export async function createCliEndpoint(input: EndpointCreateInput) {
  const slug = input.slug ?? slugify(input.name);
  await connectDB();
  if (await CustomEndpoint.findOne({ slug }).select('_id').maxTimeMS(queryTimeout).lean()) {
    throw new CliError('CONFLICT', `Endpoint "${slug}" already exists.`);
  }
  const parsed = CustomEndpointZodSchema.safeParse({ ...input, slug });
  if (!parsed.success) throw validationError(parsed.error);
  const created = await CustomEndpoint.create({
    ...parsed.data,
    tokens: [],
    executionCount: 0,
  });
  return { data: endpointSummary(created.toObject()) };
}

function plainRecord(value: unknown): Record<string, string> | undefined {
  if (!value) return undefined;
  if (value instanceof Map) return Object.fromEntries(value as Map<string, string>);
  return value as Record<string, string>;
}

export async function updateCliEndpoint({ slug, ...patch }: EndpointUpdateInput) {
  const existing = await findEndpointBySlug(slug);
  if (!existing) throw new CliError('RECORD_NOT_FOUND', 'Endpoint not found.');

  const merged: Partial<ICustomEndpointDTO> = {
    name: patch.name ?? existing.name,
    slug: existing.slug,
    description: patch.description ?? existing.description,
    method: patch.method ?? existing.method,
    endpointType: patch.endpointType ?? existing.endpointType,
    envVars: plainRecord(patch.envVars) ?? plainRecord(existing.envVars),
    auth: patch.auth ?? existing.auth,
    tags: patch.tags ?? existing.tags,
    enabled: patch.enabled ?? existing.enabled,
    timeout: patch.timeout ?? existing.timeout,
    responseHeaders: plainRecord(patch.responseHeaders) ?? plainRecord(existing.responseHeaders),
  };
  if (merged.endpointType === 'script') {
    merged.scriptLang = patch.scriptLang ?? existing.scriptLang;
    merged.scriptContent = patch.scriptContent ?? existing.scriptContent;
    merged.logicConfig = undefined;
    merged.webhookConfig = undefined;
  } else if (merged.endpointType === 'logic') {
    merged.logicConfig = patch.logicConfig ?? existing.logicConfig;
    merged.scriptLang = undefined;
    merged.scriptContent = undefined;
    merged.webhookConfig = undefined;
  } else if (merged.endpointType === 'webhook') {
    merged.webhookConfig = patch.webhookConfig ?? existing.webhookConfig;
    merged.scriptLang = undefined;
    merged.scriptContent = undefined;
    merged.logicConfig = undefined;
  }

  const parsed = CustomEndpointZodSchema.safeParse(merged);
  if (!parsed.success) throw validationError(parsed.error);
  const updated = (await CustomEndpoint.findOneAndUpdate({ slug: existing.slug }, parsed.data, {
    new: true,
  })
    .maxTimeMS(queryTimeout)
    .lean()) as EndpointSummaryRow | null;
  if (!updated) throw new CliError('RECORD_NOT_FOUND', 'Endpoint not found.');
  return { data: endpointSummary(updated) };
}

export async function setCliEndpointEnabled(slug: string, enabled: boolean) {
  await connectDB();
  const updated = (await CustomEndpoint.findOneAndUpdate(
    { slug },
    { $set: { enabled } },
    { new: true }
  )
    .maxTimeMS(queryTimeout)
    .lean()) as EndpointSummaryRow | null;
  return updated ? { data: endpointSummary(updated) } : null;
}

export async function duplicateCliEndpoint(slug: string) {
  const source = await findEndpointBySlug(slug);
  if (!source) return null;

  let newSlug = `${slug}-copy`;
  let suffix = 1;
  while (
    await CustomEndpoint.findOne({ slug: newSlug }).select('_id').maxTimeMS(queryTimeout).lean()
  ) {
    suffix += 1;
    newSlug = `${slug}-copy-${suffix}`;
  }
  // `source` comes from a lean document with unknown field types; mongoose's
  // create overloads cannot narrow them, so the copy is constructed loosely.
  const created = (await CustomEndpoint.create({
    name: `${source.name} (Copy)`,
    slug: newSlug,
    description: source.description,
    method: source.method,
    endpointType: source.endpointType,
    scriptLang: source.scriptLang,
    scriptContent: source.scriptContent,
    logicConfig: source.logicConfig,
    webhookConfig: source.webhookConfig,
    envVars: source.envVars,
    auth: source.auth,
    tags: source.tags,
    enabled: false,
    timeout: source.timeout,
    responseHeaders: source.responseHeaders,
    tokens: [],
    executionCount: 0,
  } as never)) as { toObject: () => EndpointSummaryRow };
  return { data: endpointSummary(created.toObject()) };
}

export async function deleteCliEndpoint(slug: string) {
  await connectDB();
  const result = await CustomEndpoint.deleteOne({ slug });
  return result.deletedCount ? { slug, deleted: true } : null;
}

export async function listCliEndpointLogs({ slug, limit, cursor, status }: EndpointLogInput) {
  const endpoint = await findEndpointBySlug(slug);
  if (!endpoint) throw new CliError('RECORD_NOT_FOUND', 'Endpoint not found.');
  const offset = cursor ?? 0;
  const filter: Record<string, unknown> = { endpointId: endpointId(endpoint) };
  if (status === 'success') filter.statusCode = { $gte: 200, $lt: 300 };
  if (status === 'error') filter.statusCode = { $gte: 400 };
  // Metadata only: execution output stays behind the Execute-scoped output action.
  const fields = '_id method statusCode duration triggeredBy createdAt';
  const rows = await EndpointExecutionLog.find(filter, fields)
    .sort({ createdAt: -1 })
    .skip(offset)
    .limit(limit + 1)
    .maxTimeMS(queryTimeout)
    .lean();
  const total = await EndpointExecutionLog.countDocuments(filter);
  const page = rows.slice(0, limit);
  return {
    data: {
      slug,
      total,
      logs: page.map((log) => ({
        id: (log as { _id: { toString(): string } })._id.toString(),
        method: log.method,
        statusCode: log.statusCode,
        duration: log.duration,
        triggeredBy: log.triggeredBy,
        createdAt: log.createdAt.toISOString(),
      })),
    },
    nextCursor: rows.length > limit ? String(offset + limit) : null,
  };
}

export async function getCliEndpointLog(slug: string, executionId: string) {
  const endpoint = await findEndpointBySlug(slug);
  if (!endpoint) return null;
  await connectDB();
  const log = (await EndpointExecutionLog.findOne({
    _id: executionId,
    endpointId: endpointId(endpoint),
  })
    .maxTimeMS(queryTimeout)
    .lean()) as Record<string, unknown> | null;
  if (!log) return null;
  const createdAt = log.createdAt as Date;
  return {
    id: (log._id as { toString(): string }).toString(),
    slug,
    method: log.method,
    statusCode: log.statusCode,
    duration: log.duration,
    triggeredBy: log.triggeredBy,
    createdAt: createdAt.toISOString(),
    error: (log.error as string | undefined) ?? null,
    stdout: (log.stdout as string | undefined) ?? null,
    stderr: (log.stderr as string | undefined) ?? null,
    requestBody: (log.requestBody as string | undefined) ?? null,
    responseBody: (log.responseBody as string | undefined) ?? null,
  };
}
