import { canUseCliScope, CliError, parseCliInput } from '@/lib/cli/contract';
import { handleCliRequest, readCliRequestBody } from '@/lib/cli/http';
import { issueTerminalTicket } from '@/lib/cli/terminal-auth';
import { terminalTarget } from '@/lib/cli/terminal-protocol';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return handleCliRequest(request, async (credential) => {
    if (!canUseCliScope(credential, 'execute') || !credential.tokenName || !credential.revision) {
      throw new CliError(
        'INSUFFICIENT_SCOPE',
        'Opening a shell requires a CLI token with Execute permission.'
      );
    }
    const { node } = parseCliInput(terminalTarget, await readCliRequestBody(request, 1024));
    return { data: await issueTerminalTicket(credential.tokenName, credential.revision, node) };
  });
}
