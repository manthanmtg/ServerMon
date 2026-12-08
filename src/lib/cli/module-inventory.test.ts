/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCliApp, listCliApps } from './module-inventory';

const queries = vi.hoisted(() => ({ connect: vi.fn(), find: vi.fn(), findOne: vi.fn() }));

vi.mock('@/lib/db', () => ({ default: queries.connect }));
vi.mock('@/lib/python-environments/references', () => ({ pythonEnvironmentHost: 'host' }));
vi.mock('@/models/CustomEndpoint', () => ({
  default: { find: vi.fn(), findOne: vi.fn() },
}));
vi.mock('@/models/ManagedApp', () => ({
  default: { find: queries.find, findOne: queries.findOne },
}));
vi.mock('@/models/PythonEnvironment', () => ({
  PythonEnvironment: { find: vi.fn() },
}));

const base = {
  slug: 'web',
  name: 'Web',
  status: 'running',
  domain: 'web.example.com',
  port: 3000,
  tlsEnabled: true,
  sourceType: 'git',
  lastDeployedAt: new Date('2026-12-08T10:00:00Z'),
};

function mockOne(row: unknown) {
  queries.findOne.mockReturnValue({
    maxTimeMS: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(row),
  });
}

describe('CLI app reads', () => {
  beforeEach(() => vi.resetAllMocks());

  it('keeps the list summary compact without releases', async () => {
    queries.find.mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maxTimeMS: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([base]),
    });
    await expect(listCliApps({ limit: 50 })).resolves.toEqual({
      data: [
        {
          slug: 'web',
          name: 'Web',
          status: 'running',
          domain: 'web.example.com',
          port: 3000,
          tlsEnabled: true,
          sourceType: 'git',
          lastDeployedAt: '2026-12-08T10:00:00.000Z',
        },
      ],
      nextCursor: null,
    });
  });

  it('includes the current release and releases sorted newest first for get', async () => {
    mockOne({
      ...base,
      currentReleaseId: '20261208-101500-ccc111',
      releases: [
        {
          id: '20261208-101500-ccc111',
          status: 'active',
          createdAt: new Date('2026-12-08T10:15:00Z'),
          activatedAt: new Date('2026-12-08T10:16:00Z'),
        },
        {
          id: '20261207-090000-bbb222',
          status: 'superseded',
          createdAt: new Date('2026-12-07T09:00:00Z'),
          activatedAt: null,
        },
      ],
    });
    await expect(getCliApp('web')).resolves.toEqual({
      slug: 'web',
      name: 'Web',
      status: 'running',
      domain: 'web.example.com',
      port: 3000,
      tlsEnabled: true,
      sourceType: 'git',
      lastDeployedAt: '2026-12-08T10:00:00.000Z',
      currentReleaseId: '20261208-101500-ccc111',
      releases: [
        {
          id: '20261208-101500-ccc111',
          status: 'active',
          createdAt: '2026-12-08T10:15:00.000Z',
          activatedAt: '2026-12-08T10:16:00.000Z',
        },
        {
          id: '20261207-090000-bbb222',
          status: 'superseded',
          createdAt: '2026-12-07T09:00:00.000Z',
          activatedAt: null,
        },
      ],
    });
  });

  it('returns null for a deleted or unknown app', async () => {
    mockOne(null);
    await expect(getCliApp('ghost')).resolves.toBeNull();
  });
});
