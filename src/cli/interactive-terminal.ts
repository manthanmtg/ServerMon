import { io } from 'socket.io-client';
import { StringDecoder } from 'node:string_decoder';
import { CliError, parseCliInput } from '../lib/cli/contract';
import { terminalNamespace, terminalTarget, terminalTicket } from '../lib/cli/terminal-protocol';
import type { Credentials } from './contexts';
import { cliRequest } from './client';

export async function openTerminal(credentials: Credentials, node?: string) {
  const target = parseCliInput(terminalTarget, { node });
  const result = await cliRequest(credentials, '/terminal', target);
  const auth = terminalTicket.safeParse(result.data);
  if (!auth.success)
    throw new CliError('INCOMPATIBLE_VERSION', 'Update ServerMon to enable interactive terminals.');
  const socket = io(credentials.server + terminalNamespace, {
    path: '/api/socket',
    transports: ['websocket'],
    auth: auth.data,
    reconnection: false,
    autoConnect: false,
    forceNew: true,
    timeout: 10000,
  });
  const { stdin, stdout } = process;
  const wasRaw = stdin.isRaw;
  const decoder = new StringDecoder('utf8');
  function size() {
    return {
      cols: Math.min(500, Math.max(10, stdout.columns || 80)),
      rows: Math.min(200, Math.max(5, stdout.rows || 24)),
    };
  }
  function resize() {
    socket.emit('resize', size());
  }
  function input(chunk: Buffer) {
    for (let offset = 0; offset < chunk.length; offset += 16384) {
      const data = decoder.write(chunk.subarray(offset, offset + 16384));
      if (data) socket.emit('input', data);
    }
  }
  let cleanup: (() => void) | undefined;
  try {
    return await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => fail('Timed out waiting for the terminal.'), 25000);
      function fail(message: string) {
        clearTimeout(timer);
        reject(new CliError('TRANSPORT_ERROR', message));
      }
      function finish(code: number) {
        clearTimeout(timer);
        resolve(code);
      }
      function interrupt() {
        finish(130);
      }
      function hangup() {
        finish(129);
      }
      function terminate() {
        finish(143);
      }
      function failedIO() {
        fail('Local terminal I/O failed.');
      }
      process.once('SIGINT', interrupt);
      process.once('SIGHUP', hangup);
      process.once('SIGTERM', terminate);
      stdin.once('error', failedIO);
      stdout.once('error', failedIO);
      stdin.once('end', hangup);
      socket.once('connect', () => socket.emit('start', size()));
      socket.once('connect_error', (error) =>
        fail('Could not connect to the ServerMon terminal. ' + error.message)
      );
      socket.once('failure', (message) => fail(String(message)));
      socket.once('disconnect', () => fail('Terminal connection lost.'));
      socket.once('exit', (code) =>
        finish(Number.isInteger(code) && code >= 0 && code <= 255 ? code : 1)
      );
      socket.on('output', (data, ack) => {
        if (typeof data === 'string') stdout.write(data, () => ack?.());
      });
      socket.once('ready', () => {
        clearTimeout(timer);
        try {
          stdin.setRawMode(true);
          stdin.on('data', input);
          stdout.on('resize', resize);
          resize();
          stdin.resume();
        } catch {
          failedIO();
        }
      });
      cleanup = () => {
        clearTimeout(timer);
        process.off('SIGINT', interrupt);
        process.off('SIGHUP', hangup);
        process.off('SIGTERM', terminate);
        stdin.off('error', failedIO);
        stdout.off('error', failedIO);
        stdin.off('end', hangup);
        stdin.off('data', input);
        stdout.off('resize', resize);
      };
      socket.connect();
    });
  } finally {
    cleanup?.();
    socket.removeAllListeners();
    socket.disconnect();
    stdin.pause();
    if (stdin.isRaw !== wasRaw) stdin.setRawMode(wasRaw);
  }
}
