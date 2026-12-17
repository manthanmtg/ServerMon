import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Keep test transport trust independent from the native database session.
export function issueTunnelCertificates(root: string, nodeId: string) {
  const openssl = (...args: string[]) =>
    execFileSync('openssl', args, { cwd: root, stdio: 'ignore' });
  const key = ['-nodes', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256'];
  openssl(
    'req',
    '-x509',
    ...key,
    '-subj',
    '/CN=tunnel-ca',
    '-days',
    '1',
    '-keyout',
    'tunnel.key',
    '-out',
    'tunnel.crt',
    '-addext',
    'basicConstraints=critical,CA:TRUE'
  );
  const read = (file: string) => readFileSync(path.join(root, file));
  function issue(cn: string, extensions: string) {
    openssl('req', ...key, '-subj', '/CN=' + cn, '-keyout', 'leaf.key', '-out', 'leaf.csr');
    writeFileSync(path.join(root, 'extensions'), extensions);
    openssl(
      'x509',
      '-req',
      '-in',
      'leaf.csr',
      '-CA',
      'tunnel.crt',
      '-CAkey',
      'tunnel.key',
      '-set_serial',
      '0x' + randomBytes(12).toString('hex'),
      '-days',
      '1',
      '-extfile',
      'extensions',
      '-out',
      'leaf.crt'
    );
    return { key: read('leaf.key'), cert: read('leaf.crt'), ca: read('tunnel.crt') };
  }
  return {
    endpoint: () =>
      issue(
        'orders.example.test',
        'extendedKeyUsage=serverAuth\nsubjectAltName=DNS:orders.example.test'
      ),
    hub: issue('localhost', 'extendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost'),
    node: issue(nodeId, 'extendedKeyUsage=clientAuth'),
  };
}
