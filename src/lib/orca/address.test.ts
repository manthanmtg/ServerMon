import { describe, expect, it } from 'vitest';
import { workspaceHost } from './address';

describe('workspaceHost', () => {
  it('maps the hub ServerMon host to the Orca host', () => {
    expect(workspaceHost('servermon.example.com')).toBe('orca.example.com');
  });

  it('replaces a fleet node suffix', () => {
    expect(workspaceHost('node-servermon.example.com')).toBe('node-orca.example.com');
  });

  it('appends the Orca suffix to other host labels', () => {
    expect(workspaceHost('node.example.com')).toBe('node-orca.example.com');
  });

  it.each(['', 'localhost', 'example.com', '192.168.1.1'])('rejects unsuitable host %s', (host) => {
    expect(workspaceHost(host)).toBeUndefined();
  });

  it.each(['Servermon.example.com', ' servermon.example.com', 'servermon.example.com.'])(
    'rejects noncanonical host %s',
    (host) => {
      expect(workspaceHost(host)).toBeUndefined();
    }
  );

  it.each(['*.example.com', 'bad_label.example.com', '-node.example.com'])(
    'rejects invalid host %s',
    (host) => {
      expect(workspaceHost(host)).toBeUndefined();
    }
  );

  it('rejects a generated label longer than DNS permits', () => {
    expect(workspaceHost(`${'a'.repeat(63)}.example.com`)).toBeUndefined();
  });
});
