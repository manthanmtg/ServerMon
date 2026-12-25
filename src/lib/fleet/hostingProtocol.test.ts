import { describe, expect, it } from 'vitest';
import { hostReport, hostingInstruction, managedConnection } from './hostingProtocol';

const uuid = '550e8400-e29b-41d4-a716-446655440000';
const grant = { ca: 'ca', cert: 'cert', serial: uuid, ticket: 'a'.repeat(64) };

describe('Fleet hosting protocol', () => {
  it('accepts a minimal host report', () => {
    expect(hostReport.safeParse({ phase: 'available' }).success).toBe(true);
  });

  it('accepts a complete host report', () => {
    expect(
      hostReport.safeParse({
        phase: 'configured',
        generation: uuid,
        serial: uuid,
        publicKey: 'a'.repeat(120),
        localBackup: true,
      }).success
    ).toBe(true);
  });

  it('rejects unknown phases and invalid identifiers', () => {
    expect(hostReport.safeParse({ phase: 'unknown' }).success).toBe(false);
    expect(hostReport.safeParse({ phase: 'available', generation: 'bad' }).success).toBe(false);
  });

  it('rejects malformed or short public keys', () => {
    expect(hostReport.safeParse({ phase: 'available', publicKey: 'a'.repeat(119) }).success).toBe(
      false
    );
    expect(hostReport.safeParse({ phase: 'available', publicKey: '!'.repeat(120) }).success).toBe(
      false
    );
  });

  it('accepts instructions with and without a grant', () => {
    expect(hostingInstruction.safeParse({ enabled: false, generation: uuid }).success).toBe(true);
    expect(hostingInstruction.safeParse({ enabled: true, generation: uuid, grant }).success).toBe(
      true
    );
  });

  it('rejects malformed tickets and oversized certificates', () => {
    expect(
      hostingInstruction.safeParse({
        enabled: true,
        generation: uuid,
        grant: { ...grant, ticket: 'A'.repeat(64) },
      }).success
    ).toBe(false);
    expect(
      hostingInstruction.safeParse({
        enabled: true,
        generation: uuid,
        grant: { ...grant, cert: 'x'.repeat(4097) },
      }).success
    ).toBe(false);
  });

  it('accepts secure websocket connections', () => {
    expect(
      managedConnection.safeParse({ ...grant, url: 'wss://example.com/tunnel', key: 'key' }).success
    ).toBe(true);
  });

  it('rejects insecure websocket URLs and oversized keys', () => {
    expect(
      managedConnection.safeParse({ ...grant, url: 'ws://example.com', key: 'key' }).success
    ).toBe(false);
    expect(
      managedConnection.safeParse({ ...grant, url: 'wss://example.com', key: 'x'.repeat(4097) })
        .success
    ).toBe(false);
  });
});
