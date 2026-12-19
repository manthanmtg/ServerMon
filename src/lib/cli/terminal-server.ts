import { randomUUID } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import TerminalSettings from '../../models/TerminalSettings';
import ResourcePolicy from '../../models/ResourcePolicy';
import FleetLogEvent from '../../models/FleetLogEvent';
import { createLogger } from '../logger';
import { spawnTerminal } from '../terminal-pty';
import { enforceResourceGuard } from '../fleet/resourceGuardMiddleware';
import type { HubTtyBridge, HubTtySession } from '../fleet/hubTtyBridge';
import { redeemTerminalTicket, terminalAccess, type TerminalGrant } from './terminal-auth';
import { terminalNamespace, terminalSize } from './terminal-protocol';

const log = createLogger('cli:terminal');
type Shell = Pick<HubTtySession, 'send' | 'resize' | 'close'>;
type Grant = TerminalGrant & { expiresAt: number };

export function registerCliTerminal(
  io: Server,
  bridge: Pick<HubTtyBridge, 'openSession'> | undefined,
  webCount: () => number
) {
  const nsp = io.of(terminalNamespace);
  let active = 0;
  let fleet = 0;
  nsp.use(async (socket, next) => {
    try {
      const grant =
        !socket.handshake.headers.cookie && (await redeemTerminalTicket(socket.handshake.auth));
      if (!grant) return next(new Error('Invalid or expired terminal ticket.'));
      socket.data.grant = grant;
      next();
    } catch {
      next(new Error('Could not verify terminal access.'));
    }
  });

  nsp.on('connection', (socket: Socket) => {
    const grant: Grant = socket.data.grant;
    const { nodeId, tokenName } = grant;
    const sessionId = randomUUID();
    const audit = { sessionId, nodeId, tokenName };
    let shell: Shell | undefined;
    let closed = false;
    let reserved = false;
    let lastInput = Date.now();
    let idleMs = 0;
    let checking = false;
    const startup = setTimeout(() => fail('Terminal did not become ready in time.'), 15000);
    const check = setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        if (idleMs && Date.now() - lastInput >= idleMs) return fail('Terminal idle timeout.');
        if (!(await terminalAccess(grant))) fail('Terminal access was revoked or expired.');
      } catch {
        fail('Could not verify terminal access.');
      } finally {
        checking = false;
      }
    }, 15000);
    // Token lifetimes can exceed the maximum Node timer delay.
    function expire() {
      const remaining = grant.expiresAt - Date.now();
      if (remaining <= 0) return fail('Terminal access expired.');
      expiry = setTimeout(expire, Math.min(remaining, 2147483647));
    }
    let expiry: NodeJS.Timeout | undefined;
    function close(reason: string) {
      if (closed) return;
      closed = true;
      clearTimeout(startup);
      clearTimeout(expiry);
      clearInterval(check);
      if (reserved) {
        active--;
        if (nodeId) fleet--;
      }
      try {
        shell?.close();
      } catch {
        log.warn('Terminal cleanup failed', audit);
      }
      log.info('Terminal closed', { ...audit, reason });
      socket.disconnect(true);
    }
    function fail(message: string) {
      if (closed) return;
      socket.emit('failure', message);
      close(message);
    }
    function ready() {
      clearTimeout(startup);
      log.info('Terminal opened', audit);
      socket.emit('ready');
    }
    let pendingBytes = 0;
    function output(data: string) {
      if (closed) return;
      const bytes = Buffer.byteLength(data);
      pendingBytes += bytes;
      if (pendingBytes > 4 * 1024 * 1024) return fail('Terminal output buffer exceeded.');
      socket.emit('output', data, () => {
        pendingBytes -= bytes;
      });
    }
    function exit(code: number | null) {
      if (closed) return;
      if (code === null) return fail('Fleet terminal connection lost.');
      socket.emit('exit', code);
      close('shell exit');
    }
    socket.once('disconnect', () => close('disconnected'));
    expire();
    socket.on('input', (data: unknown) => {
      if (!shell || closed) return;
      if (typeof data !== 'string' || data.length > 65536) return fail('Invalid terminal input.');
      lastInput = Date.now();
      try {
        shell.send(data);
      } catch {
        fail('Could not write to terminal.');
      }
    });
    socket.on('resize', (payload: unknown) => {
      if (!shell || closed) return;
      const size = terminalSize.safeParse(payload);
      if (!size.success) return fail('Invalid terminal size.');
      try {
        shell.resize(size.data.cols, size.data.rows);
      } catch {
        fail('Could not resize terminal.');
      }
    });
    socket.once('start', async (payload: unknown) => {
      const size = terminalSize.safeParse(payload);
      if (!size.success) return fail('Invalid terminal size.');
      const { cols, rows } = size.data;
      try {
        const settings = await TerminalSettings.findById('terminal-settings').lean();
        if (closed) return;
        if (active + webCount() >= (settings?.maxSessions ?? 8))
          return fail('Terminal session limit reached.');
        active++;
        reserved = true;
        idleMs = (settings?.idleTimeoutMinutes ?? 30) * 60000;
        if (nodeId) {
          fleet++;
          if (!bridge) return fail('Fleet terminals are unavailable on this instance.');
          const guard = await enforceResourceGuard({
            key: 'maxActiveTerminals',
            scope: 'global',
            currentCounter: async () => fleet,
            ResourcePolicy,
            FleetLogEvent,
            actorUserId: 'cli:' + tokenName,
          });
          if (closed) return;
          if (!guard.allowed) return fail('Fleet terminal limit reached.');
          const remote = await bridge.openSession({ nodeId, sessionId, cols, rows });
          if (closed) {
            remote.close();
            return;
          }
          shell = remote;
          remote.onReady(ready);
          remote.onData(output);
          remote.onExit(({ exitCode }) => exit(exitCode));
          remote.onError(() => fail('Fleet agent could not open the terminal.'));
        } else {
          const local = spawnTerminal(settings, cols, rows);
          shell = {
            send: (data) => local.write(data),
            resize: (w, h) => local.resize(w, h),
            close: () => local.kill(),
          };
          local.onData(output);
          local.onExit(({ exitCode, signal }) => {
            shell = undefined;
            exit(signal ? 128 + signal : exitCode);
          });
          ready();
        }
      } catch {
        fail(
          nodeId
            ? 'Could not reach the Fleet terminal. Check the node and its FRP tunnel.'
            : 'Could not start the instance shell. Check terminal settings.'
        );
      }
    });
  });
}
