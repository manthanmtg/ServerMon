/** @vitest-environment node */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const {
  mockGetSession,
  mockEnforceRbac,
  mockFindById,
  mockUpdateOne,
  mockFleetLogCreate,
  mockLogError,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockEnforceRbac: vi.fn(),
  mockFindById: vi.fn(),
  mockUpdateOne: vi.fn(),
  mockFleetLogCreate: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: mockLogError, debug: vi.fn() }),
}));
vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/fleet/rbac', () => ({ enforceRbac: mockEnforceRbac }));
vi.mock('@/models/Node', () => ({
  default: {
    findById: mockFindById,
    updateOne: mockUpdateOne,
  },
}));
vi.mock('@/models/FleetLogEvent', () => ({
  default: {
    create: mockFleetLogCreate,
  },
}));

import { POST } from './route';

function req(body?: unknown, contentType?: string): NextRequest {
  const headers: Record<string, string> = {};
  if (contentType !== undefined) {
    headers['content-type'] = contentType;
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  return new NextRequest('http://localhost/api/fleet/nodes/node-1/updates', {
    method: 'POST',
    headers: Object.keys(headers).length ? headers : undefined,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function ctx(id = 'node-1') {
  return { params: Promise.resolve({ id }) };
}

describe('POST /api/fleet/nodes/[id]/updates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ user: { username: 'admin', role: 'admin' } });
    mockEnforceRbac.mockReturnValue(null);
    mockFindById.mockResolvedValue({ _id: 'node-1', name: 'Node One' });
    mockUpdateOne.mockResolvedValue({});
    mockFleetLogCreate.mockResolvedValue({});
  });

  it('queues update command arguments for release and source overrides', async () => {
    const res = await POST(
      req({
        mode: 'release',
        versionTarget: 'v0.1.1',
        releaseBaseUrl: 'https://mirror.example/releases/v0.1.1',
        sourceRef: 'main',
      }),
      ctx()
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      ok: true,
      queued: true,
      commandId: expect.stringMatching(/^[0-9a-f]{16}$/),
    });
    expect(mockUpdateOne).toHaveBeenCalledWith(
      { _id: 'node-1' },
      {
        $push: {
          pendingCommands: expect.objectContaining({
            id: body.commandId,
            command: 'update',
            args: {
              mode: 'release',
              versionTarget: 'v0.1.1',
              releaseBaseUrl: 'https://mirror.example/releases/v0.1.1',
              sourceRef: 'main',
            },
          }),
        },
      }
    );
    expect(mockFleetLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: 'node-1',
        service: 'agent',
        level: 'info',
        eventType: 'agent.update.queued',
        message: 'Agent update queued for Node One',
        metadata: expect.objectContaining({ commandId: body.commandId }),
      })
    );
  });

  it('returns the RBAC response immediately when access is denied', async () => {
    const denied = NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    mockEnforceRbac.mockReturnValue(denied);

    const res = await POST(req({ mode: 'auto' }), ctx());

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Forbidden' });
    expect(mockEnforceRbac).toHaveBeenCalledWith(
      { username: 'admin', role: 'admin' },
      'can_mutate_node_config'
    );
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockUpdateOne).not.toHaveBeenCalled();
    expect(mockFleetLogCreate).not.toHaveBeenCalled();
  });

  it('returns 401 when no session exists and RBAC does not intercept', async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await POST(req(), ctx());

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockUpdateOne).not.toHaveBeenCalled();
  });

  it('returns 404 when the target node does not exist', async () => {
    mockFindById.mockResolvedValue(null);

    const res = await POST(req({ mode: 'release' }), ctx('missing-node'));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Node not found' });
    expect(mockFindById).toHaveBeenCalledWith('missing-node');
    expect(mockUpdateOne).not.toHaveBeenCalled();
    expect(mockFleetLogCreate).not.toHaveBeenCalled();
  });

  it('queues an update with undefined args when the request has no JSON content-type', async () => {
    const res = await POST(req('mode=release', 'text/plain'), ctx());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(mockUpdateOne).toHaveBeenCalledWith(
      { _id: 'node-1' },
      {
        $push: {
          pendingCommands: expect.objectContaining({
            id: body.commandId,
            command: 'update',
            args: undefined,
          }),
        },
      }
    );
    expect(mockFleetLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { commandId: body.commandId, args: undefined },
      })
    );
  });

  it('queues an update with undefined args when JSON body is malformed', async () => {
    const res = await POST(req('{not valid json', 'application/json'), ctx());

    expect(res.status).toBe(200);
    expect(mockUpdateOne).toHaveBeenCalledWith(
      { _id: 'node-1' },
      {
        $push: {
          pendingCommands: expect.objectContaining({
            command: 'update',
            args: undefined,
          }),
        },
      }
    );
  });

  it('queues an update with undefined args for empty, null, or primitive JSON bodies', async () => {
    for (const payload of [null, {}, 'release', 42]) {
      vi.clearAllMocks();
      mockGetSession.mockResolvedValue({ user: { username: 'admin', role: 'admin' } });
      mockEnforceRbac.mockReturnValue(null);
      mockFindById.mockResolvedValue({ _id: 'node-1', name: 'Node One' });
      mockUpdateOne.mockResolvedValue({});
      mockFleetLogCreate.mockResolvedValue({});

      const res = await POST(req(payload, 'application/json'), ctx());

      expect(res.status).toBe(200);
      expect(mockUpdateOne).toHaveBeenCalledWith(
        { _id: 'node-1' },
        {
          $push: {
            pendingCommands: expect.objectContaining({
              command: 'update',
              args: undefined,
            }),
          },
        }
      );
    }
  });

  it('drops invalid update arguments when schema validation fails', async () => {
    const res = await POST(req({ mode: 'nightly', versionTarget: 'v1.0.0' }), ctx());

    expect(res.status).toBe(200);
    expect(mockUpdateOne).toHaveBeenCalledWith(
      { _id: 'node-1' },
      {
        $push: {
          pendingCommands: expect.objectContaining({
            command: 'update',
            args: undefined,
          }),
        },
      }
    );
  });

  it('supports updateMode/installMode and version aliases and trims values', async () => {
    const res = await POST(
      req({
        installMode: 'source',
        version: '  v1.2.3  ',
        releaseBaseUrl: '  https://example.com/rel  ',
        sourceRef: '  release/1.2  ',
      }),
      ctx()
    );

    expect(res.status).toBe(200);
    expect(mockUpdateOne).toHaveBeenCalledWith(
      { _id: 'node-1' },
      {
        $push: {
          pendingCommands: expect.objectContaining({
            command: 'update',
            args: {
              mode: 'source',
              versionTarget: 'v1.2.3',
              releaseBaseUrl: 'https://example.com/rel',
              sourceRef: 'release/1.2',
            },
          }),
        },
      }
    );
  });

  it('prefers mode over updateMode/installMode and versionTarget over version', async () => {
    const res = await POST(
      req({
        mode: 'auto',
        updateMode: 'release',
        installMode: 'source',
        versionTarget: 'v2.0.0',
        version: 'v1.0.0',
      }),
      ctx()
    );

    expect(res.status).toBe(200);
    expect(mockUpdateOne).toHaveBeenCalledWith(
      { _id: 'node-1' },
      {
        $push: {
          pendingCommands: expect.objectContaining({
            command: 'update',
            args: {
              mode: 'auto',
              versionTarget: 'v2.0.0',
            },
          }),
        },
      }
    );
  });

  it('falls back to updateMode when mode is omitted', async () => {
    const res = await POST(req({ updateMode: 'release', installMode: 'source' }), ctx());

    expect(res.status).toBe(200);
    expect(mockUpdateOne).toHaveBeenCalledWith(
      { _id: 'node-1' },
      {
        $push: {
          pendingCommands: expect.objectContaining({
            command: 'update',
            args: { mode: 'release' },
          }),
        },
      }
    );
  });

  it('returns 500 and logs an error when persistence fails', async () => {
    const dbError = new Error('write failed');
    mockUpdateOne.mockRejectedValue(dbError);

    const res = await POST(req({ mode: 'auto' }), ctx());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to queue update' });
    expect(mockLogError).toHaveBeenCalledWith('Failed to queue agent update', dbError);
    expect(mockFleetLogCreate).not.toHaveBeenCalled();
  });

  it('returns 500 when creating the fleet log event fails', async () => {
    mockFleetLogCreate.mockRejectedValue(new Error('log failed'));

    const res = await POST(req(), ctx());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to queue update' });
    expect(mockLogError).toHaveBeenCalled();
  });
});
