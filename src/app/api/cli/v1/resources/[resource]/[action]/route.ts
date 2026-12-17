import { cronsService } from '@/lib/crons/service';
import { canUseCliScope, CliError, findCliAction, parseCliInput } from '@/lib/cli/contract';
import { handleAiRunnerCliAction } from '@/lib/cli/ai-runner';
import { handleCliRequest, readCliRequestBody } from '@/lib/cli/http';
import {
  getCliDisk,
  getCliProcess,
  listCliDisks,
  listCliProcesses,
  readCliDiskHealth,
  readCliProcessSummary,
} from '@/lib/cli/host-inventory';
import {
  getCliApp,
  getCliEndpoint,
  getCliPythonEnvironment,
  listCliApps,
  listCliEndpoints,
  listCliPythonEnvironments,
} from '@/lib/cli/module-inventory';
import { enqueueCliAppOperation, getCliAppOperation } from '@/lib/cli/apps';
import {
  createCliEndpoint,
  deleteCliEndpoint,
  duplicateCliEndpoint,
  getCliEndpointLog,
  listCliEndpointLogs,
  setCliEndpointEnabled,
  updateCliEndpoint,
} from '@/lib/cli/endpoints';
import { getCliNode, listCliNodes, readCliHealth } from '@/lib/cli/readers';
import { requestSystemReboot } from '@/lib/system-reboot';
import {
  createCliScript,
  editCliScript,
  getCliScript,
  getCliScriptSource,
  getCliScriptRun,
  getCliScriptSchedule,
  getRunOutputPage,
  listCliScriptRuns,
  listCliScripts,
  readCliRunnerStatus,
  stopCliScriptRun,
  updateCliScriptMetadata,
  startCliScriptRun,
  rerunCliScriptRun,
  deleteCliScript,
  updateCliScriptSchedule,
  deleteCliScriptSchedule,
} from '@/lib/cli/script-runner';
import {
  disableCliUpdateSchedule,
  getCliUpdateLogs,
  getCliUpdateRun,
  getCliUpdateSchedule,
  getCliUpdatesStatus,
  listCliUpdateHistory,
  setCliUpdateSchedule,
  startCliUpdate,
} from '@/lib/cli/servermon-updates';

export const dynamic = 'force-dynamic';

function recordResult(data: unknown, label: string) {
  if (data === null || data === undefined)
    throw new CliError('RECORD_NOT_FOUND', label + ' not found.');
  return { data };
}

export function POST(
  request: Request,
  { params }: { params: Promise<{ resource: string; action: string }> }
) {
  return handleCliRequest(request, async (credential) => {
    const { resource, action } = await params;
    const descriptor = findCliAction(resource, action);
    if (!canUseCliScope(credential, descriptor.scope)) {
      throw new CliError('INSUFFICIENT_SCOPE', 'Use a token with ' + descriptor.scope + ' access.');
    }
    const body = await readCliRequestBody(
      request,
      'inputLimit' in descriptor ? descriptor.inputLimit : undefined
    );
    switch (descriptor.key) {
      case 'database': {
        const parsed = parseCliInput(descriptor.schema, body);
        if (
          resource === 'databases' &&
          action === 'create' &&
          'publish' in parsed &&
          parsed.publish &&
          !canUseCliScope(credential, 'execute')
        )
          throw new CliError(
            'INSUFFICIENT_SCOPE',
            'Public database creation needs write and execute access.'
          );
        const { handleDatabaseCli } = await import('@/lib/cli/databases');
        return handleDatabaseCli(
          'tokenName' in credential ? credential.tokenName : undefined,
          resource,
          action,
          parsed
        );
      }
      case 'crons.list':
        parseCliInput(descriptor.schema, body);
        return { data: await cronsService.getSnapshot() };
      case 'crons.get': {
        const { id } = parseCliInput(descriptor.schema, body);
        return recordResult(
          (await cronsService.getSnapshot()).jobs.find((job) => job.id === id),
          'Cron job'
        );
      }
      case 'crons.create': {
        if (!(await cronsService.getSnapshot()).crontabAvailable)
          throw new CliError('CONFLICT', 'Crontab is unavailable; no job was created.');
        const result = await cronsService.createJob(parseCliInput(descriptor.schema, body));
        if (!result.success) throw new CliError('INVALID_INPUT', result.message);
        return { data: result, status: 201 };
      }
      case 'crons.update': {
        const { id, ...changes } = parseCliInput(descriptor.schema, body);
        if (!(await cronsService.getSnapshot()).crontabAvailable)
          throw new CliError('CONFLICT', 'Crontab is unavailable; no job was updated.');
        const result = await cronsService.updateJob(id, changes);
        if (!result.success)
          throw new CliError(
            result.message === 'Cron job not found' ? 'RECORD_NOT_FOUND' : 'INVALID_INPUT',
            result.message
          );
        return { data: result };
      }
      case 'crons.delete': {
        const { id } = parseCliInput(descriptor.schema, body);
        if (!(await cronsService.getSnapshot()).crontabAvailable)
          throw new CliError('CONFLICT', 'Crontab is unavailable; no job was deleted.');
        const result = await cronsService.deleteJob(id);
        if (!result.success)
          throw new CliError(
            result.message === 'Cron job not found' ? 'RECORD_NOT_FOUND' : 'INVALID_INPUT',
            result.message
          );
        return { data: result };
      }
      case 'crons.start': {
        const { id } = parseCliInput(descriptor.schema, body);
        const snapshot = await cronsService.getSnapshot();
        if (!snapshot.crontabAvailable)
          throw new CliError('CONFLICT', 'Crontab is unavailable; no job was started.');
        const job = snapshot.jobs.find((entry) => entry.id === id);
        if (!job) throw new CliError('RECORD_NOT_FOUND', 'Cron job not found.');
        if (job.source !== 'user')
          throw new CliError('INVALID_INPUT', 'Only user cron jobs can be run manually.');
        return { data: cronsService.runJobNow(id, job.command) };
      }
      case 'crons.runs': {
        const { id } = parseCliInput(descriptor.schema, body);
        return { data: await cronsService.listRuns(id) };
      }
      case 'system.health':
        parseCliInput(descriptor.schema, body);
        return { data: readCliHealth() };
      case 'system.reboot':
        parseCliInput(descriptor.schema, body);
        try {
          return { data: await requestSystemReboot() };
        } catch {
          throw new CliError('INTERNAL_ERROR', 'Could not issue the reboot command.');
        }
      case 'nodes.list':
        return listCliNodes(parseCliInput(descriptor.schema, body));
      case 'nodes.get':
      case 'nodes.metrics': {
        const { slug } = parseCliInput(descriptor.schema, body);
        const node = await getCliNode(slug);
        if (!node) throw new CliError('RECORD_NOT_FOUND', 'Fleet node not found.');
        return { data: action === 'metrics' ? { slug, metrics: node.metrics } : node };
      }
      case 'apps.list':
        return listCliApps(parseCliInput(descriptor.schema, body));
      case 'apps.get':
        return recordResult(await getCliApp(parseCliInput(descriptor.schema, body).slug), 'App');
      case 'apps.deploy': {
        const { slug } = parseCliInput(descriptor.schema, body);
        return enqueueCliAppOperation(credential, { type: 'deploy', slug });
      }
      case 'apps.rollback': {
        const { slug, releaseId } = parseCliInput(descriptor.schema, body);
        return enqueueCliAppOperation(credential, { type: 'rollback', slug, releaseId });
      }
      case 'apps.delete': {
        const { slug } = parseCliInput(descriptor.schema, body);
        return enqueueCliAppOperation(credential, { type: 'delete', slug });
      }
      case 'apps.operations.get': {
        const { id } = parseCliInput(descriptor.schema, body);
        return recordResult(await getCliAppOperation(id), 'Operation');
      }
      case 'endpoints.list':
        return listCliEndpoints(parseCliInput(descriptor.schema, body));
      case 'endpoints.get':
        return recordResult(
          await getCliEndpoint(parseCliInput(descriptor.schema, body).slug),
          'Endpoint'
        );
      case 'endpoints.logs':
        return listCliEndpointLogs(parseCliInput(descriptor.schema, body));
      case 'endpoints.output': {
        const { slug, executionId } = parseCliInput(descriptor.schema, body);
        return recordResult(await getCliEndpointLog(slug, executionId), 'Execution');
      }
      case 'endpoints.create':
        return createCliEndpoint(parseCliInput(descriptor.schema, body));
      case 'endpoints.update':
        return updateCliEndpoint(parseCliInput(descriptor.schema, body));
      case 'endpoints.enable': {
        const { slug } = parseCliInput(descriptor.schema, body);
        const result = await setCliEndpointEnabled(slug, true);
        if (!result) throw new CliError('RECORD_NOT_FOUND', 'Endpoint not found.');
        return result;
      }
      case 'endpoints.disable': {
        const { slug } = parseCliInput(descriptor.schema, body);
        const result = await setCliEndpointEnabled(slug, false);
        if (!result) throw new CliError('RECORD_NOT_FOUND', 'Endpoint not found.');
        return result;
      }
      case 'endpoints.duplicate': {
        const { slug } = parseCliInput(descriptor.schema, body);
        const result = await duplicateCliEndpoint(slug);
        if (!result) throw new CliError('RECORD_NOT_FOUND', 'Endpoint not found.');
        return result;
      }
      case 'endpoints.delete': {
        const { slug } = parseCliInput(descriptor.schema, body);
        return recordResult(await deleteCliEndpoint(slug), 'Endpoint');
      }
      case 'python-environments.list':
        return listCliPythonEnvironments(parseCliInput(descriptor.schema, body));
      case 'python-environments.get':
        return recordResult(
          await getCliPythonEnvironment(parseCliInput(descriptor.schema, body).id),
          'Python environment'
        );
      case 'disk.list':
        parseCliInput(descriptor.schema, body);
        return { data: await listCliDisks() };
      case 'disk.get':
        return recordResult(
          await getCliDisk(parseCliInput(descriptor.schema, body).mount),
          'Filesystem'
        );
      case 'disk.health':
        parseCliInput(descriptor.schema, body);
        return { data: await readCliDiskHealth() };
      case 'processes.list':
        return { data: await listCliProcesses(parseCliInput(descriptor.schema, body)) };
      case 'processes.get':
        return recordResult(
          await getCliProcess(parseCliInput(descriptor.schema, body).pid),
          'Process'
        );
      case 'processes.summary':
        parseCliInput(descriptor.schema, body);
        return { data: await readCliProcessSummary() };
      case 'scripts.list':
        return listCliScripts(parseCliInput(descriptor.schema, body));
      case 'scripts.create':
        return { data: await createCliScript(parseCliInput(descriptor.schema, body)), status: 201 };
      case 'scripts.source':
        return recordResult(
          await getCliScriptSource(parseCliInput(descriptor.schema, body).id),
          'Saved script'
        );
      case 'scripts.edit':
        return recordResult(
          await editCliScript(parseCliInput(descriptor.schema, body)),
          'Saved script'
        );
      case 'runs.list':
        return listCliScriptRuns(parseCliInput(descriptor.schema, body));
      case 'scripts.status':
        parseCliInput(descriptor.schema, body);
        return { data: await readCliRunnerStatus() };
      case 'scripts.update': {
        const data = await updateCliScriptMetadata(parseCliInput(descriptor.schema, body));
        if (!data) throw new CliError('RECORD_NOT_FOUND', 'Saved script not found.');
        return { data };
      }
      case 'scripts.schedule': {
        const { id } = parseCliInput(descriptor.schema, body);
        const data = await getCliScriptSchedule(id);
        if (!data) throw new CliError('RECORD_NOT_FOUND', 'Saved script not found.');
        return { data };
      }
      case 'runs.stop': {
        const { id } = parseCliInput(descriptor.schema, body);
        const data = await stopCliScriptRun(id);
        if (!data) throw new CliError('RECORD_NOT_FOUND', 'Script run not found.');
        return { data };
      }
      case 'scripts.start': {
        const { scriptId } = parseCliInput(descriptor.schema, body);
        return startCliScriptRun(credential, scriptId);
      }
      case 'runs.rerun': {
        const { rerunOf } = parseCliInput(descriptor.schema, body);
        return rerunCliScriptRun(credential, rerunOf);
      }
      case 'runs.output': {
        const { id, cursor } = parseCliInput(descriptor.schema, body);
        const page = await getRunOutputPage(id, cursor);
        if (!page) throw new CliError('RECORD_NOT_FOUND', 'Run not found.');
        return page;
      }
      case 'scripts.delete': {
        const { id } = parseCliInput(descriptor.schema, body);
        return recordResult(await deleteCliScript(id), 'Saved script');
      }
      case 'schedules.update': {
        const input = parseCliInput(descriptor.schema, body);
        const timing =
          'calendar' in input
            ? { calendar: input.calendar }
            : { intervalMinutes: input.intervalMinutes };
        return recordResult(
          await updateCliScriptSchedule(credential, input.id, timing, input.enabled),
          'Schedule'
        );
      }
      case 'schedules.delete': {
        const { id } = parseCliInput(descriptor.schema, body);
        return recordResult(await deleteCliScriptSchedule(id), 'Schedule');
      }
      case 'scripts.get':
      case 'runs.get': {
        const { id } = parseCliInput(descriptor.schema, body);
        const data =
          descriptor.key === 'scripts.get' ? await getCliScript(id) : await getCliScriptRun(id);
        if (!data) {
          throw new CliError(
            'RECORD_NOT_FOUND',
            descriptor.key === 'scripts.get' ? 'Saved script not found.' : 'Script run not found.'
          );
        }
        return { data };
      }
      case 'updates.status':
        return getCliUpdatesStatus(parseCliInput(descriptor.schema, body));
      case 'updates.start':
        return startCliUpdate(credential, parseCliInput(descriptor.schema, body));
      case 'updates.history':
        return listCliUpdateHistory(parseCliInput(descriptor.schema, body));
      case 'updates.show':
        return getCliUpdateRun(parseCliInput(descriptor.schema, body));
      case 'updates.logs':
        return getCliUpdateLogs(parseCliInput(descriptor.schema, body));
      case 'updates.schedule-show':
        return getCliUpdateSchedule(parseCliInput(descriptor.schema, body));
      case 'updates.schedule-set':
        return setCliUpdateSchedule(credential, parseCliInput(descriptor.schema, body));
      case 'updates.schedule-disable':
        return disableCliUpdateSchedule(credential, parseCliInput(descriptor.schema, body));
      default:
        return handleAiRunnerCliAction(descriptor, body);
    }
  });
}
