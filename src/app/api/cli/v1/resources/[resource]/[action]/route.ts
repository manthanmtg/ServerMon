import { canUseCliScope, CliError, findCliAction, parseCliInput } from '@/lib/cli/contract';
import { handleCliRequest, readCliRequestBody } from '@/lib/cli/http';
import { getCliNode, listCliNodes, readCliHealth } from '@/lib/cli/readers';
import { requestSystemReboot } from '@/lib/system-reboot';
import {
  getCliScript,
  getCliScriptRun,
  getCliScriptSchedule,
  listCliScriptRuns,
  listCliScripts,
  readCliRunnerStatus,
  stopCliScriptRun,
  updateCliScriptMetadata,
} from '@/lib/cli/script-runner';

export const dynamic = 'force-dynamic';

export function POST(
  request: Request,
  { params }: { params: Promise<{ resource: string; action: string }> }
) {
  return handleCliRequest(request, async (credential) => {
    const { resource, action } = await params;
    const descriptor = findCliAction(resource, action);
    if (!canUseCliScope(credential, descriptor.scope)) {
      const permission =
        descriptor.scope === 'script-runner:read' ? 'Script Runner read' : descriptor.scope;
      throw new CliError('INSUFFICIENT_SCOPE', 'Use a token with ' + permission + ' access.');
    }
    const body = await readCliRequestBody(request);
    switch (descriptor.key) {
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
      case 'scripts.list':
        return listCliScripts(parseCliInput(descriptor.schema, body));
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
    }
  });
}
