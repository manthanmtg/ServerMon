/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { WAHA_SESSION_STATUSES, WahaSession, WahaSessionsSnapshot, WahaInstanceDTO } from './types';

describe('waha types', () => {
  it('exposes the normalized session status union', () => {
    expect(WAHA_SESSION_STATUSES).toEqual([
      'STOPPED',
      'STARTING',
      'SCAN_QR',
      'NEEDS_PASSKEY',
      'WORKING',
      'FAILED',
      'UNKNOWN',
    ]);
  });

  it('WahaSession captures name, status, rawStatus and reason', () => {
    const session: WahaSession = {
      name: 'default',
      status: 'SCAN_QR',
      rawStatus: 'SCAN_QR_CODE',
    };
    expect(session.name).toBe('default');
    expect(session.status).toBe('SCAN_QR');
    expect(session.rawStatus).toBe('SCAN_QR_CODE');
    expect(session.reason).toBeUndefined();
  });

  it('WahaSessionsSnapshot aggregates instance, sessions, container and health', () => {
    const snapshot: WahaSessionsSnapshot = {
      instanceId: '507f1f77bcf86cd799439011',
      instanceName: 'Primary',
      baseUrl: 'http://127.0.0.1:3000',
      sessions: [{ name: 'default', status: 'WORKING' }],
      container: { containerFound: true, state: 'running', status: 'Up 2 hours' },
      healthy: true,
      checkedAt: '2026-12-04T00:00:00.000Z',
    };
    expect(snapshot.sessions).toHaveLength(1);
    expect(snapshot.container.containerFound).toBe(true);
    expect(snapshot.error).toBeUndefined();
  });

  it('WahaInstanceDTO masks the API key', () => {
    const dto: WahaInstanceDTO = {
      id: '1',
      name: 'Primary',
      slug: 'primary',
      baseUrl: 'http://127.0.0.1:3000',
      apiKeyMasked: '••••ab12',
      enabled: true,
      deployment: null,
      lastHealthAt: null,
      lastHealthy: null,
      lastError: null,
      createdAt: '2026-12-04T00:00:00.000Z',
      updatedAt: '2026-12-04T00:00:00.000Z',
    };
    expect(Object.keys(dto)).not.toContain('apiKey');
    expect(dto.apiKeyMasked).toBe('••••ab12');
    expect(JSON.stringify(dto)).not.toContain('"apiKey"');
  });
});
