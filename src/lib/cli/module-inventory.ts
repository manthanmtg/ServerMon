import { z } from 'zod';
import connectDB from '@/lib/db';
import { pythonEnvironmentHost } from '@/lib/python-environments/references';
import CustomEndpoint, { type ICustomEndpoint } from '@/models/CustomEndpoint';
import ManagedApp, { type IManagedApp } from '@/models/ManagedApp';
import {
  PythonEnvironment,
  type PythonEnvironmentRecord,
  type PythonRevisionRecord,
} from '@/models/PythonEnvironment';
import {
  appStatus,
  endpointMethod,
  endpointSlug,
  endpointType,
  nodeSlug,
  type appListInput,
  type endpointListInput,
  type pythonEnvironmentListInput,
} from './contract';
import { invalidCursor, page, readCursor } from './pagination';

const appFields = '-_id slug name status domain port tlsEnabled sourceType lastDeployedAt';
const appDetailFields =
  appFields +
  ' currentReleaseId releases.id releases.status releases.createdAt releases.activatedAt';
const endpointFields =
  '-_id slug name method endpointType enabled executionCount lastExecutedAt lastStatus';
const environmentFields =
  '_id name nameKey activeRevisionId deleting revisions.id revisions.stage revisions.pythonVersion revisions.packageCount revisions.diskBytes revisions.createdAt revisions.finishedAt';
const queryTimeout = 5000;
type AppSummaryRow = Pick<
  IManagedApp,
  'slug' | 'name' | 'status' | 'domain' | 'port' | 'tlsEnabled' | 'sourceType' | 'lastDeployedAt'
>;
interface AppReleaseRow {
  id: string;
  status?: string;
  createdAt?: Date | null;
  activatedAt?: Date | null;
}
type AppDetailRow = AppSummaryRow & {
  currentReleaseId?: string | null;
  releases?: AppReleaseRow[];
};
export type EndpointSummaryRow = Pick<
  ICustomEndpoint,
  | 'slug'
  | 'name'
  | 'method'
  | 'endpointType'
  | 'enabled'
  | 'executionCount'
  | 'lastExecutedAt'
  | 'lastStatus'
>;

const appCursor = z.strictObject({
  resource: z.literal('apps'),
  slug: nodeSlug,
  status: appStatus.nullable(),
});
const endpointCursor = z.strictObject({
  resource: z.literal('endpoints'),
  slug: endpointSlug,
  method: endpointMethod.nullable(),
  type: endpointType.nullable(),
});
const environmentCursor = z.strictObject({
  resource: z.literal('python-environments'),
  nameKey: z.string().min(1),
});

function appSummary(app: AppSummaryRow) {
  return {
    slug: app.slug,
    name: app.name,
    status: app.status ?? 'unknown',
    domain: app.domain,
    port: app.port,
    tlsEnabled: app.tlsEnabled ?? false,
    sourceType: app.sourceType ?? 'local',
    lastDeployedAt: app.lastDeployedAt?.toISOString() ?? null,
  };
}

export async function listCliApps({ status, cursor, limit }: z.output<typeof appListInput>) {
  const after = cursor ? readCursor(cursor, appCursor) : null;
  if (after && after.status !== (status ?? null)) throw invalidCursor();
  await connectDB();
  const rows = await ManagedApp.find(
    {
      deletedAt: null,
      ...(status === 'unknown' ? { status: { $in: ['unknown', null] } } : status && { status }),
      ...(after && { slug: { $gt: after.slug } }),
    },
    appFields
  )
    .sort({ slug: 1 })
    .limit(limit + 1)
    .maxTimeMS(queryTimeout)
    .lean();
  return page(rows, limit, appSummary, (app) => ({
    resource: 'apps',
    slug: app.slug,
    status: status ?? null,
  }));
}

export async function getCliApp(slug: string) {
  await connectDB();
  const app = (await ManagedApp.findOne({ slug, deletedAt: null }, appDetailFields)
    .maxTimeMS(queryTimeout)
    .lean()) as AppDetailRow | null;
  if (!app) return null;
  const releases = [...(app.releases ?? [])].sort(
    (a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0)
  );
  return {
    ...appSummary(app),
    currentReleaseId: app.currentReleaseId ?? null,
    releases: releases.map((release) => ({
      id: release.id,
      status: release.status ?? 'unknown',
      createdAt: release.createdAt?.toISOString() ?? null,
      activatedAt: release.activatedAt?.toISOString() ?? null,
    })),
  };
}

export function endpointSummary(endpoint: EndpointSummaryRow) {
  return {
    slug: endpoint.slug,
    name: endpoint.name,
    method: endpoint.method,
    type: endpoint.endpointType,
    enabled: endpoint.enabled ?? true,
    executionCount: endpoint.executionCount ?? 0,
    lastExecutedAt: endpoint.lastExecutedAt?.toISOString() ?? null,
    lastStatus: endpoint.lastStatus ?? null,
  };
}

export async function listCliEndpoints({
  method,
  type,
  cursor,
  limit,
}: z.output<typeof endpointListInput>) {
  const after = cursor ? readCursor(cursor, endpointCursor) : null;
  if (after && (after.method !== (method ?? null) || after.type !== (type ?? null))) {
    throw invalidCursor();
  }
  await connectDB();
  const rows = await CustomEndpoint.find(
    {
      ...(method && { method }),
      ...(type && { endpointType: type }),
      ...(after && { slug: { $gt: after.slug } }),
    },
    endpointFields
  )
    .sort({ slug: 1 })
    .limit(limit + 1)
    .maxTimeMS(queryTimeout)
    .lean();
  return page(rows, limit, endpointSummary, (endpoint) => ({
    resource: 'endpoints',
    slug: endpoint.slug,
    method: method ?? null,
    type: type ?? null,
  }));
}

export async function getCliEndpoint(slug: string) {
  await connectDB();
  const endpoint = await CustomEndpoint.findOne({ slug }, endpointFields)
    .maxTimeMS(queryTimeout)
    .lean();
  return endpoint ? endpointSummary(endpoint) : null;
}

function revisionSummary(revision: PythonRevisionRecord) {
  return {
    id: revision.id,
    stage: revision.stage,
    pythonVersion: revision.pythonVersion ?? null,
    packageCount: revision.packageCount ?? null,
    diskBytes: revision.diskBytes ?? null,
    createdAt: revision.createdAt.toISOString(),
    finishedAt: revision.finishedAt?.toISOString() ?? null,
  };
}

function environmentSummary(environment: PythonEnvironmentRecord) {
  const revisions = environment.revisions ?? [];
  const active = revisions.find(({ id }) => id === environment.activeRevisionId);
  return {
    id: environment._id,
    name: environment.name,
    activeRevisionId: active?.id ?? null,
    pythonVersion: active?.pythonVersion ?? null,
    latestStage: revisions.at(-1)?.stage ?? null,
    revisionCount: revisions.length,
    diskBytes: revisions.reduce((total, { diskBytes }) => total + (diskBytes ?? 0), 0),
    deleting: environment.deleting ?? false,
  };
}

export async function listCliPythonEnvironments({
  cursor,
  limit,
}: z.output<typeof pythonEnvironmentListInput>) {
  const after = cursor ? readCursor(cursor, environmentCursor) : null;
  await connectDB();
  const rows = await PythonEnvironment.find(
    { host: pythonEnvironmentHost, ...(after && { nameKey: { $gt: after.nameKey } }) },
    environmentFields
  )
    .sort({ nameKey: 1 })
    .limit(limit + 1)
    .maxTimeMS(queryTimeout)
    .lean();
  return page(rows, limit, environmentSummary, (environment) => ({
    resource: 'python-environments',
    nameKey: environment.nameKey,
  }));
}

export async function getCliPythonEnvironment(id: string) {
  await connectDB();
  const environment = await PythonEnvironment.findOne(
    { _id: id, host: pythonEnvironmentHost },
    environmentFields
  )
    .maxTimeMS(queryTimeout)
    .lean();
  if (!environment) return null;
  return {
    ...environmentSummary(environment),
    revisions: (environment.revisions ?? []).toReversed().map(revisionSummary),
  };
}
