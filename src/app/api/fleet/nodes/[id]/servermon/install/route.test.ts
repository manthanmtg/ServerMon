/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockGetSession,
  mockNodeFindById,
  mockNodeUpdateOne,
  mockRouteFindOne,
  mockFrpFindOne,
  mockStoreCommandSecret,
  mockFleetLogCreate,
  mockRecordAudit,
  mockCreateRoute,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockNodeFindById: vi.fn(),
  mockNodeUpdateOne: vi.fn(),
  mockRouteFindOne: vi.fn(),
  mockFrpFindOne: vi.fn(),
  mockStoreCommandSecret: vi.fn(),
  mockFleetLogCreate: vi.fn(),
  mockRecordAudit: vi.fn(),
  mockCreateRoute: vi.fn(),
}));

vi.mock('@/app/api/fleet/routes/route', () => ({ POST: mockCreateRoute }));

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/fleet/commandSecrets', () => ({
  storeCommandSecret: mockStoreCommandSecret,
}));
vi.mock('@/lib/fleet/audit', () => ({
  recordAudit: mockRecordAudit,
}));
vi.mock('@/models/Node', () => ({
  default: {
    findById: mockNodeFindById,
    updateOne: mockNodeUpdateOne,
  },
}));
vi.mock('@/models/PublicRoute', () => ({
  default: {
    findOne: mockRouteFindOne,
  },
}));
vi.mock('@/models/FrpServerState', () => ({
  default: {
    findOne: mockFrpFindOne,
  },
}));
vi.mock('@/models/FleetLogEvent', () => ({
  default: {
    create: mockFleetLogCreate,
  },
}));

import { POST } from './route';

function makeReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/fleet/nodes/node-1/servermon/install', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function makeContext(id = 'node-1') {
  return { params: Promise.resolve({ id }) };
}

const onlineNode = {
  _id: 'node-1',
  name: 'Orion',
  slug: 'orion',
  tunnelStatus: 'connected',
  status: 'online',
  servermon: { installed: false },
};

describe('POST /api/fleet/nodes/[id]/servermon/install', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ user: { username: 'admin', role: 'admin' } });
    mockNodeFindById.mockResolvedValue(onlineNode);
    mockNodeUpdateOne.mockResolvedValue({ modifiedCount: 1 });
    mockRouteFindOne.mockResolvedValue(null);
    mockFrpFindOne.mockReturnValue({
      lean: vi.fn().mockResolvedValue({ subdomainHost: 'apps.example.com' }),
    });
    mockStoreCommandSecret.mockResolvedValue(undefined);
    mockFleetLogCreate.mockResolvedValue({});
    mockRecordAudit.mockResolvedValue(undefined);
    mockCreateRoute.mockResolvedValue(
      new Response(JSON.stringify({ route: { _id: 'route-1' } }), { status: 201 })
    );
  });

  it('queues install-servermon with encrypted secret reference only', async () => {
    const res = await POST(
      makeReq({
        mongoUri: 'mongodb://user:pass@db/servermon',
        port: 8912,
        createPublicRoute: true,
      }),
      makeContext()
    );

    expect(res.status).toBe(202);
    const json = await res.json();
    expect(json.queued).toBe(true);
    expect(json.routeIntent.domain).toBe('orion-servermon.apps.example.com');
    expect(mockCreateRoute).toHaveBeenCalledOnce();

    expect(mockStoreCommandSecret).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: 'node-1',
        payload: { mongoUri: 'mongodb://user:pass@db/servermon' },
      })
    );
    const update = mockNodeUpdateOne.mock.calls[0][1] as {
      $push: { pendingCommands: { args: Record<string, unknown> } };
    };
    expect(update.$push.pendingCommands.args.mongoUri).toBeUndefined();
    expect(update.$push.pendingCommands.args.secretRef).toBe(json.commandId);
    expect(update.$push.pendingCommands.args.installMode).toBe('release');
    expect(update.$push.pendingCommands.args.versionTarget).toBe('latest');
    expect(JSON.stringify(update)).not.toContain('mongodb://user:pass@db/servermon');
  });

  it('reports a route creation failure without hiding that the install was queued', async () => {
    mockCreateRoute.mockResolvedValue(
      new Response(JSON.stringify({ error: 'Route creation failed' }), { status: 403 })
    );
    const res = await POST(
      makeReq({ mongoUri: 'mongodb://db/servermon', createPublicRoute: true }),
      makeContext()
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({
      queued: true,
      routeCreated: false,
      routeError: 'Route creation failed',
    });
    expect(mockNodeUpdateOne).toHaveBeenCalledOnce();
  });

  it('does not create a route when queueing the install fails', async () => {
    mockNodeUpdateOne.mockRejectedValue(new Error('database unavailable'));
    const res = await POST(
      makeReq({ mongoUri: 'mongodb://db/servermon', createPublicRoute: true }),
      makeContext()
    );
    expect(res.status).toBe(500);
    expect(mockCreateRoute).not.toHaveBeenCalled();
  });

  it('queues pinned release and source install options', async () => {
    const releaseRes = await POST(
      makeReq({
        mongoUri: 'mongodb://db/servermon',
        installMode: 'release',
        versionTarget: 'v0.1.1',
        releaseBaseUrl: 'https://mirror.example.com/releases/v0.1.1',
      }),
      makeContext()
    );

    expect(releaseRes.status).toBe(202);
    const releaseUpdate = mockNodeUpdateOne.mock.calls.at(-1)![1] as {
      $push: { pendingCommands: { args: Record<string, unknown> } };
    };
    expect(releaseUpdate.$push.pendingCommands.args).toMatchObject({
      installMode: 'release',
      versionTarget: 'v0.1.1',
      releaseBaseUrl: 'https://mirror.example.com/releases/v0.1.1',
    });

    const sourceRes = await POST(
      makeReq({
        mongoUri: 'mongodb://db/servermon',
        installMode: 'source',
        sourceRef: 'develop',
      }),
      makeContext()
    );

    expect(sourceRes.status).toBe(202);
    const sourceUpdate = mockNodeUpdateOne.mock.calls.at(-1)![1] as {
      $push: { pendingCommands: { args: Record<string, unknown> } };
    };
    expect(sourceUpdate.$push.pendingCommands.args).toMatchObject({
      installMode: 'source',
      sourceRef: 'develop',
    });
  });

  it('rejects non-admin users', async () => {
    mockGetSession.mockResolvedValue({ user: { username: 'op', role: 'operator' } });
    const res = await POST(makeReq({ mongoUri: 'mongodb://db/servermon' }), makeContext());
    expect(res.status).toBe(403);
  });

  it('returns conflict before queueing when route domain is already configured', async () => {
    mockRouteFindOne.mockResolvedValue({ _id: 'route-1' });
    const res = await POST(
      makeReq({
        mongoUri: 'mongodb://db/servermon',
        createPublicRoute: true,
        routeDomain: 'orion-servermon.apps.example.com',
      }),
      makeContext()
    );

    expect(res.status).toBe(409);
    expect(mockNodeUpdateOne).not.toHaveBeenCalled();
    expect(mockStoreCommandSecret).not.toHaveBeenCalled();
  });
});
