import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connection: { readyState: 1 },
  getCurrent: vi.fn(),
  getConnectionCount: vi.fn(),
}));
vi.mock('mongoose', () => ({ default: { connection: mocks.connection } }));
vi.mock('@/lib/metrics', () => ({
  metricsService: { getCurrent: mocks.getCurrent, getConnectionCount: mocks.getConnectionCount },
}));

import { getHealthSnapshot } from './health-snapshot';

describe('getHealthSnapshot', () => {
  beforeEach(() => {
    mocks.connection.readyState = 1;
    mocks.getCurrent.mockReset().mockReturnValue({ cpu: 12, memory: 34 });
    mocks.getConnectionCount.mockReset().mockReturnValue(2);
  });

  it('reports connected database and current metrics', () => {
    expect(getHealthSnapshot()).toMatchObject({
      status: 'ok',
      database: 'connected',
      metrics: { cpu: 12, memory: 34 },
      sseConnections: 2,
    });
  });

  it('reports degraded when the database is disconnected or metrics are absent', () => {
    mocks.connection.readyState = 0;
    expect(getHealthSnapshot()).toMatchObject({ status: 'degraded', database: 'disconnected' });
    mocks.connection.readyState = 1;
    mocks.getCurrent.mockReturnValue(null);
    expect(getHealthSnapshot()).toMatchObject({ status: 'degraded', metrics: null });
  });

  it('reports degraded when metrics collection fails', () => {
    mocks.getCurrent.mockImplementation(() => {
      throw new Error('unavailable');
    });
    expect(getHealthSnapshot()).toMatchObject({
      status: 'degraded',
      metrics: null,
      sseConnections: 0,
    });
  });
});
