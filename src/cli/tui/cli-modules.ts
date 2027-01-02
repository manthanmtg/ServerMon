import * as contract from '../../lib/cli/contract';
import * as client from '../client';
import * as terminal from '../terminal';

// The TUI is ESM for Ink; tsx loads the shared CLI modules as CommonJS.
function unwrap<T>(namespace: T): T {
  return (namespace as T & { default?: T }).default ?? namespace;
}

export const { CliError } = unwrap(contract);
export const { cliRequest } = unwrap(client);
export const { escapeText, scriptLanguageLabels, scriptRunStatusLabels } = unwrap(terminal);
