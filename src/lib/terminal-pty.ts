import { existsSync } from 'node:fs';
import { spawn } from 'node-pty';

// Never copy application credentials into an interactive process.
export function terminalEnvironment() {
  const env: Record<string, string> = {};
  for (const key of [
    'HOME',
    'USER',
    'LOGNAME',
    'PATH',
    'SHELL',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TZ',
    'TMPDIR',
    'SystemRoot',
    'USERPROFILE',
    'COMSPEC',
    'PATHEXT',
  ]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

export function spawnTerminal(
  settings: { loginAsUser?: string; defaultDirectory?: string } | null,
  cols: number,
  rows: number
) {
  const user = settings?.loginAsUser;
  const windows = process.platform === 'win32';
  const login = user && !windows;
  const shell = windows
    ? 'powershell.exe'
    : process.env.SHELL ||
      ['/bin/zsh', '/bin/bash', '/bin/sh'].find((path) => existsSync(path)) ||
      'sh';
  if (login && user.startsWith('-')) throw new Error('Invalid terminal login user');
  const dir = settings?.defaultDirectory;
  return spawn(login ? 'su' : shell, login ? ['-', user] : [], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: dir && existsSync(dir) ? dir : process.cwd(),
    env: terminalEnvironment(),
  });
}
