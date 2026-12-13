/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockGetSession, mockNodeFindById, mockNodeUpdateOne, mockFleetLogCreate, mockRecordAudit } =
  vi.hoisted(() => ({
    mockGetSession: vi.fn(),
    mockNodeFindById: vi.fn(),
    mockNodeUpdateOne: vi.fn(),
    mockFleetLogCreate: vi.fn(),
    mockRecordAudit: vi.fn(),
  }));

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/fleet/audit', () => ({ recordAudit: mockRecordAudit }));
vi.mock('@/models/Node', () => ({
  default: {
    findById: mockNodeFindById,
    updateOne: mockNodeUpdateOne,
  },
}));
vi.mock('@/models/FleetLogEvent', () => ({
  default: {
    create: mockFleetLogCreate,
  },
}));

import { POST } from './route';

function makeReq(body?: unknown): NextRequest {
  return new NextRequest('http://localhost/api/fleet/nodes/node-1/servermon/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function makeContext(id = 'node-1') {
  return { params: Promise.resolve({ id }) };
}

describe('POST /api/fleet/nodes/[id]/servermon/update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ user: { username: 'admin', role: 'admin' } });
    mockNodeFindById.mockResolvedValue({
      _id: 'node-1',
      name: 'Legion',
      tunnelStatus: 'connected',
      servermon: { installed: true },
      pendingCommands: [],
    });
    mockNodeUpdateOne.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });
    mockFleetLogCreate.mockResolvedValue({});
    mockRecordAudit.mockResolvedValue(undefined);
  });

  it('queues update-servermon in source mode by default', async () => {
    const res = await POST(makeReq({}), makeContext());
    expect(res.status).toBe(202);
    const json = await res.json();
    expect(json).toMatchObject({ ok: true, queued: true });

    expect(mockNodeUpdateOne).toHaveBeenCalledWith(
      { _id: 'node-1' },
      {
        $push: {
          pendingCommands: expect.objectContaining({
            id: json.commandId,
            command: 'update-servermon',
            args: expect.objectContaining({
              installMode: 'source',
              sourceRef: 'main',
            }),
          }),
        },
      }
    );
  });

  it('rejects when ServerMon is not installed or agent is disconnected', async () => {
    mockNodeFindById.mockResolvedValueOnce({
      _id: 'node-1',
      name: 'Legion',
      tunnelStatus: 'connected',
      servermon: { installed: false },
    });
    const notInstalled = await POST(makeReq({}), makeContext());
    expect(notInstalled.status).toBe(409);

    mockNodeFindById.mockResolvedValueOnce({
      _id: 'node-1',
      name: 'Legion',
      tunnelStatus: 'disconnected',
      servermon: { installed: true },
    });
    const disconnected = await POST(makeReq({}), makeContext());
    expect(disconnected.status).toBe(409);
  });

  it('rejects duplicate pending update or install commands', async () => {
    mockNodeFindById.mockResolvedValueOnce({
      _id: 'node-1',
      name: 'Legion',
      tunnelStatus: 'connected',
      servermon: { installed: true },
      pendingCommands: [{ command: 'update-servermon' }],
    });
    const res = await POST(makeReq({}), makeContext());
    expect(res.status).toBe(409);
  });
});
