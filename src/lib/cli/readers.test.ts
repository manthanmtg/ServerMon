/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCliNode, listCliNodes } from './readers';

const queries = vi.hoisted(() => ({
  connect: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
  close: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: queries.connect }));
vi.mock('@/lib/health-snapshot', () => ({ getHealthSnapshot: vi.fn() }));
vi.mock('@/models/Node', () => ({
  default: { find: queries.find, findOne: queries.findOne },
}));

const sample = {
  slug: 'node-1',
  name: 'First',
  status: 'online',
  tunnelStatus: 'connected',
  lastSeen: new Date('2026-01-01T00:00:00Z'),
  ptyBridge: { authToken: 'secret' },
  pairingTokenHash: 'secret',
  metrics: {
    cpuLoad: 0.42,
    ramUsed: 1024,
    uptime: 42,
    capturedAt: new Date('2026-01-01T00:00:00Z'),
  },
};

function cursorFor(rows: unknown[]) {
  const query = {
    sort: vi.fn().mockReturnThis(),
    maxTimeMS: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    cursor: () => ({
      async *[Symbol.asyncIterator]() {
        yield* rows;
      },
      close: queries.close,
    }),
  };
  queries.find.mockReturnValueOnce(query);
  return query;
}

describe('CLI fleet reads', () => {
  beforeEach(() => vi.resetAllMocks());

  it('projects safe fields and uses the latest captured metrics', async () => {
    queries.findOne.mockReturnValue({
      maxTimeMS: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(sample),
    });
    expect(await getCliNode(sample.slug)).toEqual({
      slug: 'node-1',
      name: 'First',
      status: 'offline',
      lastSeen: '2026-01-01T00:00:00.000Z',
      metrics: {
        cpuLoad: 0.42,
        ramUsedBytes: 1024,
        uptimeSeconds: 42,
        capturedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    const [, projection] = queries.findOne.mock.calls[0];
    expect(projection).not.toHaveProperty('ptyBridge');
    expect(projection).not.toHaveProperty('pairingTokenHash');
  });

  it('paginates computed status across filtered nodes and ties a cursor to the status filter', async () => {
    const final = { ...sample, slug: 'node-3' };
    cursorFor([sample, { ...sample, slug: 'node-2', status: 'disabled' }, final]);
    const page = await listCliNodes({ limit: 1, status: 'offline' });
    expect(page.data.map(({ slug }) => slug)).toEqual(['node-1']);
    expect(page.nextCursor).toEqual(expect.any(String));
    const cursor = page.nextCursor ?? undefined;
    await expect(listCliNodes({ status: 'disabled', limit: 2, cursor })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    cursorFor([final]);
    expect(await listCliNodes({ status: 'offline', limit: 2, cursor })).toMatchObject({
      data: [{ slug: 'node-3' }],
      nextCursor: null,
    });
    expect(queries.find.mock.calls[1][0]).toEqual({ slug: { $gt: 'node-1' } });
    expect(queries.close).toHaveBeenCalledTimes(2);
  });
});
