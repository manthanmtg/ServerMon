import { z } from 'zod';
import connectDB from '@/lib/db';
import {
  ScriptRunnerRun,
  ScriptRunnerScript,
  type RunRecord,
  type ScriptRecord,
} from '@/models/ScriptRunner';
import { RUN_STATUSES, SCRIPT_LANGUAGES } from '@/modules/script-runner/types';
import { enqueueRun, RunQueueError } from '@/lib/script-runner/queue';
import { applyScriptSchedule } from '@/lib/script-runner/schedules';
import { readOutput } from '@/lib/script-runner/output';
import { createSavedScript, patchSavedScript } from '@/lib/script-runner/scripts';
import { EnvironmentKeyError } from '@/lib/script-runner/environment';
import { LinkedVariableError } from '@/lib/script-runner/variables';
import { PythonEnvironmentError } from '@/lib/python-environments/requirements';
import {
  findRun,
  findScript,
  outputPath,
  publicRunStatus,
  QUEUED_STATUSES,
  requestStop,
  runnerHost,
  runnerSettings,
  runResponse,
  supported,
  workerCapabilities,
  workerOnline,
} from '@/lib/script-runner/store';
import type { ScheduleTiming } from '@/modules/script-runner/types';
import type {
  savedScriptListInput,
  scriptCreateInput,
  scriptEditInput,
  scriptMetadataUpdateInput,
  scriptRunListInput,
} from './contract';
import { CliError } from './contract';
import { invalidCursor, page, readCursor } from './pagination';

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

export async function getCliScriptSource(id: string) {
  await connectDB();
  const row = await findScript(id)
    .select(`${scriptFields} cwd args timeoutSeconds envVarIds envGroupIds pythonEnvironmentId`)
    .select('+source +attachments')
    .maxTimeMS(5000)
    .lean();
  if (!row) return null;
  return {
    ...scriptMetadata(row),
    source: row.source,
    cwd: row.cwd,
    args: row.args,
    timeoutSeconds: row.timeoutSeconds,
    attachments: row.attachments ?? [],
    envVarIds: row.envVarIds ?? [],
    envGroupIds: row.envGroupIds ?? [],
    pythonEnvironmentId: row.pythonEnvironmentId ?? null,
  };
}

function scriptMutationFailure(error: unknown): never {
  if (error instanceof EnvironmentKeyError) throw new CliError('TRANSPORT_ERROR', error.message);
  if (error instanceof LinkedVariableError || error instanceof PythonEnvironmentError) {
    const code = error.status === 409 ? 'CONFLICT' : 'INVALID_INPUT';
    throw new CliError(code, error.message);
  }
  if (error instanceof z.ZodError) {
    throw new CliError('INVALID_INPUT', 'The combined script environment is invalid.');
  }
  throw error;
}

export async function createCliScript(draft: z.output<typeof scriptCreateInput>) {
  await connectDB();
  try {
    const { id, title, folder, language, updatedAt } = await createSavedScript(draft);
    return { id, title, folder: folder ?? null, language, updatedAt };
  } catch (error) {
    scriptMutationFailure(error);
  }
}

export async function editCliScript({ id, ...draft }: z.output<typeof scriptEditInput>) {
  await connectDB();
  try {
    const script = await patchSavedScript(id, draft);
    return script ? { id, updated: true } : null;
  } catch (error) {
    scriptMutationFailure(error);
  }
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

export async function getRunOutputPage(id: string, cursor?: number) {
  await connectDB();
  const record = (await findRun(id).maxTimeMS(5000).lean()) as (RunRecord & { _id: string }) | null;
  if (!record) return null;
  if (record.logsPurgedAt) throw new CliError('RECORD_NOT_FOUND', 'These logs have expired.');
  const page = await readOutput(outputPath(id), cursor ?? 0);
  return {
    data: {
      id: record._id,
      status: publicRunStatus(record.status),
      truncated: record.outputTruncated ?? false,
      entries: page.entries.map((entry) => ({
        time: entry.time,
        stream: entry.stream,
        text: entry.text,
      })),
    },
    nextCursor: page.more ? page.cursor : null,
  };
}

export async function stopCliScriptRun(id: string) {
  await connectDB();
  const run = await requestStop(id);
  return run ? { id, status: run.status, stopRequestedAt: run.stopRequestedAt ?? null } : null;
}

interface CliCredential {
  tokenName?: string;
}

function requestedByForCli(credential: CliCredential) {
  return credential.tokenName ? 'cli:' + credential.tokenName : 'cli:environment';
}

function queueFailure(error: unknown): CliError {
  if (error instanceof RunQueueError) {
    const code =
      error.status === 503
        ? 'TRANSPORT_ERROR'
        : error.status === 404
          ? 'RECORD_NOT_FOUND'
          : error.status === 409
            ? 'CONFLICT'
            : 'INVALID_INPUT';
    return new CliError(code, error.message);
  }
  return new CliError('INTERNAL_ERROR', 'Could not queue the script run.');
}

async function queueCliRun(
  credential: CliCredential,
  input: { scriptId: string } | { rerunOf: string }
) {
  await connectDB();
  try {
    const run = await enqueueRun(input, requestedByForCli(credential));
    return { data: { run: runResponse(run) } };
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw queueFailure(error);
  }
}

export async function startCliScriptRun(
  credential: CliCredential,
  scriptId: string
): Promise<{ data: { run: ReturnType<typeof runResponse> } }> {
  return queueCliRun(credential, { scriptId });
}

export async function rerunCliScriptRun(
  credential: CliCredential,
  rerunOf: string
): Promise<{ data: { run: ReturnType<typeof runResponse> } }> {
  return queueCliRun(credential, { rerunOf });
}

export async function deleteCliScript(id: string) {
  await connectDB();
  const result = await findScript(id).deleteOne();
  return result.deletedCount ? { id, deleted: true } : null;
}

export async function updateCliScriptSchedule(
  credential: CliCredential,
  id: string,
  timing: ScheduleTiming,
  enabled: boolean
) {
  await connectDB();
  return applyScriptSchedule(id, timing, enabled, requestedByForCli(credential));
}

export async function deleteCliScriptSchedule(id: string) {
  await connectDB();
  const result = await findScript(id)
    .updateOne({}, { $unset: { schedule: 1 } }, { timestamps: false })
    .maxTimeMS(5000);
  return result.matchedCount ? { id, deleted: true } : null;
}
