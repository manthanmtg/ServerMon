import { render } from 'ink';
import { writeSync } from 'node:fs';
import type { CliCatalog } from '../client';
import type { Credentials } from '../contexts';
import { Dashboard } from './app';
import { CliError } from './cli-modules';
import { getViews } from './data';

export async function openTui(credentials: Credentials, catalog: CliCatalog, context: string) {
  const views = getViews(catalog);
  if (!views.length) {
    throw new CliError('INSUFFICIENT_SCOPE', 'The TUI requires read access to a dashboard view.');
  }
  // Ink 6 renders to the supplied stream. Use the terminal's alternate screen
  // so exiting the dashboard restores the command and scrollback.
  process.stdout.write('\x1b[?1049h');
  const restoreScreen = () => {
    try {
      writeSync(process.stdout.fd, '\x1b[?1049l\x1b[?25h');
    } catch {
      // The terminal may already be closed during process exit.
    }
  };
  process.once('exit', restoreScreen);
  try {
    const app = render(
      <Dashboard credentials={credentials} catalog={catalog} context={context} views={views} />,
      { patchConsole: false }
    );
    await app.waitUntilExit();
  } finally {
    process.off('exit', restoreScreen);
    restoreScreen();
  }
}
