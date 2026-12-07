import { z } from 'zod';
import connectDB from '@/lib/db';
import {
  ScriptRunnerRun,
  ScriptRunnerScript,
  type RunRecord,
  type ScriptRecord,
} from '@/models/ScriptRunner';
import { RUN_STATUSES, SCRIPT_LANGUAGES } from '@/modules/script-runner/types';
import {
  findRun,
  findScript,
  publicRunStatus,
  QUEUED_STATUSES,
  requestStop,
  runnerHost,
  runnerSettings,
  supported,
  workerCapabilities,
  workerOnline,
} from '@/lib/script-runner/store';
import {
  CliError,
  type savedScriptListInput,
  type scriptMetadataUpdateInput,
  type scriptRunListInput,
} from './contract';

const scriptFields = '_id title folder language updatedAt';
const runFields =
  '_id scriptId title language status createdAt startedAt finishedAt exitCode stopRequestedAt';
const scriptCursor = z.strictObject({
  type: z.literal('scripts'),
  id: z.uuid(),
  title: z.string(),
  language: z.enum(SCRIPT_LANGUAGES).nullable(),
});
const runCursor = z.strictObject({
  type: z.literal('runs'),
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  scriptId: z.uuid().nullable(),
  status: z.enum(RUN_STATUSES).nullable(),
});

function invalidCursor() {
  return new CliError('INVALID_INPUT', 'The cursor is invalid for this resource or filter.', [
    'cursor',
  ]);
}

function readCursor<T extends z.ZodType>(cursor: string, schema: T): z.output<T> {
  try {
    const bytes = Buffer.from(cursor, 'base64url');
    if (bytes.toString('base64url') === cursor) {
      const result = schema.safeParse(JSON.parse(bytes.toString('utf8')));
      if (result.success) return result.data;
    }
  } catch {
    // All invalid cursor encodings share one public error.
  }
  throw invalidCursor();
}

function page<Row, Data>(
  rows: Row[],
  limit: number,
  project: (row: Row) => Data,
  cursor: (row: Row) => object
) {
  const data = rows.slice(0, limit);
  return {
    data: data.map(project),
    nextCursor:
      rows.length > limit
        ? Buffer.from(JSON.stringify(cursor(data[data.length - 1]))).toString('base64url')
        : null,
  };
}

function scriptMetadata(
  row: Pick<ScriptRecord, '_id' | 'title' | 'folder' | 'language' | 'updatedAt'>
) {
  return {
    id: row._id,
    title: row.title,
    folder: row.folder ?? null,
    language: row.language ?? 'bash',
    updatedAt: row.updatedAt.toISOString(),
  };
}

function runMetadata(
  row: Pick<
    RunRecord,
    | '_id'
    | 'scriptId'
    | 'title'
    | 'language'
    | 'status'
    | 'createdAt'
    | 'startedAt'
    | 'finishedAt'
    | 'exitCode'
    | 'stopRequestedAt'
  >
) {
  return {
    id: row._id,
    scriptId: row.scriptId ?? null,
    title: row.title,
    language: row.language ?? 'bash',
    status: publicRunStatus(row.status),
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    exitCode: row.exitCode ?? null,
    stopRequestedAt: row.stopRequestedAt?.toISOString() ?? null,
  };
}

export async function listCliScripts({
  cursor,
  limit,
  language,
}: z.output<typeof savedScriptListInput>) {
  const after = cursor ? readCursor(cursor, scriptCursor) : null;
  if (after && after.language !== (language ?? null)) throw invalidCursor();
  await connectDB();
  const rows = await ScriptRunnerScript.find({
    host: runnerHost,
    ...(language && { language: language === 'bash' ? { $in: ['bash', null] } : language }),
    ...(after && {
      $or: [{ title: { $gt: after.title } }, { title: after.title, _id: { $gt: after.id } }],
    }),
  })
    .select(scriptFields)
    .sort({ title: 1, _id: 1 })
    .limit(limit + 1)
    .maxTimeMS(5000)
    .lean();
  return page(rows, limit, scriptMetadata, (row) => ({
    type: 'scripts',
    id: row._id,
    title: row.title,
    language: language ?? null,
  }));
}

export async function getCliScript(id: string) {
  await connectDB();
  const row = await findScript(id).select(scriptFields).maxTimeMS(5000).lean();
  return row ? scriptMetadata(row) : null;
}

export async function readCliRunnerStatus() {
  await connectDB();
  const settings = await runnerSettings().maxTimeMS(5000);
  const online = workerOnline(settings?.workerSeenAt);
  return {
    supported,
    online,
    runtimes: online ? workerCapabilities(settings).runtimes : [],
  };
}

export async function getCliScriptSchedule(id: string) {
  await connectDB();
  const script = await findScript(id)
    .select('schedule.enabled schedule.nextRunAt schedule.intervalMinutes schedule.calendar')
    .maxTimeMS(5000)
    .lean();
  if (!script) return null;
  const schedule = script.schedule;
  return {
    id,
    schedule: schedule
      ? {
          enabled: schedule.enabled,
          nextRunAt: schedule.nextRunAt?.toISOString() ?? null,
          intervalMinutes: schedule.intervalMinutes ?? null,
          calendar: schedule.calendar
            ? {
                frequency: schedule.calendar.frequency,
                time: schedule.calendar.time,
                timeZone: schedule.calendar.timeZone,
              }
            : null,
        }
      : null,
  };
}

export async function updateCliScriptMetadata({
  id,
  title,
  folder,
}: z.output<typeof scriptMetadataUpdateInput>) {
  await connectDB();
  const result = await findScript(id)
    .updateOne(
      {},
      {
        $set: { ...(title !== undefined && { title }), ...(folder !== undefined && { folder }) },
      }
    )
    .maxTimeMS(5000);
  return result.matchedCount ? { id, updated: true } : null;
}

export async function listCliScriptRuns({
  cursor,
  limit,
  scriptId,
  status,
}: z.output<typeof scriptRunListInput>) {
  const after = cursor ? readCursor(cursor, runCursor) : null;
  if (after && (after.scriptId !== (scriptId ?? null) || after.status !== (status ?? null))) {
    throw invalidCursor();
  }
  const createdAt = after && new Date(after.createdAt);
  await connectDB();
  const rows = await ScriptRunnerRun.find({
    host: runnerHost,
    ...(scriptId && { scriptId }),
    ...(status && { status: status === 'queued' ? { $in: QUEUED_STATUSES } : status }),
    ...(after && {
      $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: after.id } }],
    }),
  })
    .select(runFields)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .maxTimeMS(5000)
    .lean();
  return page(rows, limit, runMetadata, (row) => ({
    type: 'runs',
    id: row._id,
    createdAt: row.createdAt.toISOString(),
    scriptId: scriptId ?? null,
    status: status ?? null,
  }));
}

export async function getCliScriptRun(id: string) {
  await connectDB();
  const row = await findRun(id).select(runFields).maxTimeMS(5000).lean();
  return row ? runMetadata(row) : null;
}

export async function stopCliScriptRun(id: string) {
  await connectDB();
  const run = await requestStop(id);
  return run ? { id, status: run.status, stopRequestedAt: run.stopRequestedAt ?? null } : null;
}
