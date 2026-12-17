import { readFileSync } from 'node:fs';
import { createWebSocketStream, WebSocket } from 'ws';
import { managedConnection, tunnelIdentity } from '../fleet/hostingProtocol';
import { startNode, type ResolveTarget } from './gatewayTunnel';
import { createLogger } from '../logger';

const log = createLogger('databases:hosting');
export function connectManaged(
  id: string,
  raw: unknown,
  handle: (input: unknown) => Promise<unknown>,
  resolve: ResolveTarget,
  outerCA?: Buffer
) {
  const connection = managedConnection.parse(raw);
  const { url, key, cert, ca, ticket } = connection;
  return startNode(
    id,
    tunnelIdentity,
    443,
    { key: Buffer.from(key), cert: Buffer.from(cert), ca: Buffer.from(ca) },
    handle,
    resolve,
    () => {
      const ws = new WebSocket(url, {
        ca: outerCA,
        headers: { authorization: 'Bearer ' + ticket, 'x-servermon-database-node': id },
        perMessageDeflate: false,
        handshakeTimeout: 12000,
        maxPayload: 1024 * 1024,
      });
      const stream = createWebSocketStream(ws);
      stream.on('error', () => ws.terminate());
      return stream;
    },
    'https://' + new URL(url).host
  );
}
export function watchManaged(
  id: string,
  file: string,
  handle: (input: unknown) => Promise<unknown>,
  resolve: ResolveTarget
) {
  let serial: string | undefined;
  let close: (() => void) | undefined;
  const reload = () => {
    try {
      const next = managedConnection.parse(JSON.parse(readFileSync(file, 'utf8')));
      if (serial === next.serial) return;
      close?.();
      close = connectManaged(id, next, handle, resolve);
      serial = next.serial;
    } catch (error) {
      close?.();
      close = undefined;
      serial = undefined;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        log.error('Cannot load managed tunnel credentials');
    }
  };
  reload();
  setInterval(reload, 5000).unref();
}
