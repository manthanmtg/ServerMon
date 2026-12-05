/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IWahaInstance } from '@/models/WahaInstance';

const {
  mockFindOne,
  mockFindById,
  mockFind,
  mockCreate,
  mockUpdateOne,
  mockRm,
  mockMkdir,
  mockHealth,
  mockListSessions,
  mockQrImage,
  mockSessionAction,
  mockFindContainer,
} = vi.hoisted(() => ({
  mockFindOne: vi.fn(),
  mockFindById: vi.fn(),
  mockFind: vi.fn(),
  mockCreate: vi.fn(),
  mockUpdateOne: vi.fn(),
  mockRm: vi.fn(),
  mockMkdir: vi.fn(),
  mockHealth: vi.fn(),
  mockListSessions: vi.fn(),
  mockQrImage: vi.fn(),
  mockSessionAction: vi.fn(),
  mockFindContainer: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('node:fs/promises', () => ({ rm: mockRm, mkdir: mockMkdir }));
vi.mock('@/lib/waha/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/waha/client')>();
  return {
    ...actual,
    wahaHealth: mockHealth,
    wahaListSessions: mockListSessions,
    wahaQrImage: mockQrImage,
    wahaSessionAction: mockSessionAction,
  };
});
vi.mock('./docker-enrichment', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./docker-enrichment')>();
  return { ...actual, findWahaContainer: mockFindContainer };
});

vi.mock('@/models/WahaInstance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/models/WahaInstance')>();
  return {
    ...actual,
    default: {
      findOne: mockFindOne,
      findById: mockFindById,
      create: mockCreate,
      find: mockFind,
      updateOne: mockUpdateOne,
    },
    maskApiKey: (key: string) => (key.length <= 4 ? '••••' : `••••${key.slice(-4)}`),
  };
});

import {
  WahaCreateSchema,
  checkWahaInstanceHealth,
  createWahaInstance,
  deleteWahaInstance,
  getWahaInstanceSessions,
  listWahaInstances,
  runWahaSessionAction,
  updateWahaInstance,
} from './service';
import type { DockerCommandRunner } from './docker-enrichment';

function makeDoc(overrides: Partial<IWahaInstance> = {}): IWahaInstance {
  return {
    _id: { toString: () => 'inst-1' },
    name: 'Primary',
    slug: 'primary',
    baseUrl: 'http://127.0.0.1:3000',
    apiKey: 'secret-key-1234',
    keyLast4: '1234',
    enabled: true,
    notes: undefined,
    containerName: undefined,
    deployment: undefined,
    lastHealthAt: undefined,
    lastHealthy: undefined,
    lastError: undefined,
    createdAt: new Date('2026-12-04T00:00:00Z'),
    updatedAt: new Date('2026-12-04T00:00:00Z'),
    ...overrides,
  } as unknown as IWahaInstance;
}

/** Makes findById mockable for both `await findById(id)` and `await findById(id).select('+apiKey')`. */
function findByIdResolves(doc: IWahaInstance | null): void {
  const chain = Promise.resolve(doc) as Promise<IWahaInstance | null> & {
    select: () => Promise<IWahaInstance | null>;
  };
  chain.select = () => chain;
  mockFindById.mockReturnValue(chain);
}

/** Makes find() mockable for the `.sort().lean()` chain in listWahaInstances. */
function findResolves(docs: IWahaInstance[]): {
  select: ReturnType<typeof vi.fn>;
} {
  const chain = Promise.resolve(docs) as Promise<IWahaInstance[]> & {
    sort: () => typeof chain;
    select: () => typeof chain;
    lean: () => Promise<IWahaInstance[]>;
  };
  chain.sort = () => chain;
  chain.select = vi.fn(() => chain);
  chain.lean = () => chain;
  mockFind.mockReturnValue(chain);
  return chain as unknown as { select: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  vi.clearAllMocks();
  const nullChain = Promise.resolve(null) as Promise<unknown> & {
    lean: () => Promise<unknown>;
  };
  nullChain.lean = () => nullChain;
  mockFindOne.mockReturnValue(nullChain);
  mockRm.mockResolvedValue(undefined);
  mockMkdir.mockResolvedValue(undefined);
  mockUpdateOne.mockResolvedValue(undefined);
  mockFindContainer.mockResolvedValue({ containerFound: false });
});

describe('WahaCreateSchema', () => {
  it('accepts connect and deploy modes', () => {
    expect(
      WahaCreateSchema.parse({ mode: 'connect', name: 'A', baseUrl: 'http://x', apiKey: 'k' }).mode
    ).toBe('connect');
    expect(WahaCreateSchema.parse({ mode: 'deploy', name: 'A', port: 3000 }).mode).toBe('deploy');
  });
  it('rejects unknown modes and bad ports', () => {
    expect(() => WahaCreateSchema.parse({ mode: 'other', name: 'A' })).toThrow();
    expect(() => WahaCreateSchema.parse({ mode: 'deploy', name: 'A', port: 99999 })).toThrow();
  });
});

describe('baseUrl validation', () => {
  it('accepts plain http(s) URLs', () => {
    expect(() =>
      WahaCreateSchema.parse({
        mode: 'connect',
        name: 'A',
        baseUrl: 'http://127.0.0.1:3000',
        apiKey: 'k',
      })
    ).not.toThrow();
    expect(() =>
      WahaCreateSchema.parse({
        mode: 'connect',
        name: 'A',
        baseUrl: 'https://waha.example.com',
        apiKey: 'k',
      })
    ).not.toThrow();
  });

  it.each([
    'file:///etc/passwd',
    'ws://127.0.0.1:3000',
    'javascript:alert(1)',
    'http://user:pass@host',
  ])('rejects unsafe baseUrl %s', (baseUrl) => {
    expect(() =>
      WahaCreateSchema.parse({ mode: 'connect', name: 'A', baseUrl, apiKey: 'k' })
    ).toThrow();
  });
});

describe('containerName validation', () => {
  it('accepts conventional docker container names', () => {
    expect(() =>
      WahaCreateSchema.parse({
        mode: 'connect',
        name: 'A',
        baseUrl: 'http://x',
        apiKey: 'k',
        containerName: 'servermon-waha-primary_1.2',
      })
    ).not.toThrow();
  });

  it('rejects names that could be parsed as docker flags or argv tricks', () => {
    expect(() =>
      WahaCreateSchema.parse({
        mode: 'connect',
        name: 'A',
        baseUrl: 'http://x',
        apiKey: 'k',
        containerName: '--volumes',
      })
    ).toThrow();
    expect(() =>
      WahaCreateSchema.parse({
        mode: 'connect',
        name: 'A',
        baseUrl: 'http://x',
        apiKey: 'k',
        containerName: '-f',
      })
    ).toThrow();
    expect(() =>
      WahaCreateSchema.parse({
        mode: 'connect',
        name: 'A',
        baseUrl: 'http://x',
        apiKey: 'k',
        containerName: 'name with spaces',
      })
    ).toThrow();
  });
});

describe('listWahaInstances', () => {
  it('returns DTOs with masked keys and no raw key', async () => {
    const chain = findResolves([makeDoc()]);
    const dtos = await listWahaInstances();
    expect(dtos).toHaveLength(1);
    // The mask is derived from keyLast4 stored at write time.
    expect(dtos[0].apiKeyMasked).toBe('••••1234');
    expect(dtos[0]).not.toHaveProperty('apiKey');
    // Raw keys must never be pulled into memory just for masking.
    expect(chain.select).not.toHaveBeenCalled();
  });
});

describe('createWahaInstance (connect)', () => {
  it('creates a connected instance, stores keyLast4, and masks the key in the DTO', async () => {
    mockCreate.mockResolvedValue(makeDoc());
    const dto = await createWahaInstance({
      mode: 'connect',
      name: 'Primary',
      baseUrl: 'http://127.0.0.1:3000',
      apiKey: 'secret-key-1234',
    });
    expect(dto.apiKeyMasked).toBe('••••1234');
    expect(dto).not.toHaveProperty('apiKey');
    expect(dto.slug).toBe('primary');
    const payload = mockCreate.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.keyLast4).toBe('1234');
    // The create payload is the Zod-parsed object (guard wired into the write
    // path), so schema defaults such as `enabled` are applied before persisting.
    expect(payload.enabled).toBe(true);
  });
});

describe('createWahaInstance (deploy)', () => {
  it('generates an API key, stores deployment, returns the key exactly once', async () => {
    let stored: Record<string, unknown> | undefined;
    mockCreate.mockImplementation(async (input: Record<string, unknown>) => {
      stored = input;
      return makeDoc({ slug: 'waha', apiKey: (input as { apiKey: string }).apiKey });
    });
    const dto = await createWahaInstance({ mode: 'deploy', name: 'Waha', port: 3000 });
    const deployment = stored?.deployment as { managed: boolean; port: number; status: string };
    expect(deployment).toMatchObject({
      managed: true,
      port: 3000,
      status: 'pending',
      bindAddress: '127.0.0.1',
    });
    expect((stored as { baseUrl: string }).baseUrl).toBe('http://127.0.0.1:3000');
    expect(dto.apiKey).toMatch(/^[a-f0-9]{48}$/);
    expect(stored?.keyLast4).toBe((dto.apiKey as string).slice(-4));
  });
});

describe('updateWahaInstance', () => {
  it('applies partial updates and saves', async () => {
    const doc = makeDoc();
    doc.save = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    const dto = await updateWahaInstance('inst-1', { enabled: false, notes: 'hi' });
    expect(doc.enabled).toBe(false);
    expect(doc.notes).toBe('hi');
    expect(doc.save).toHaveBeenCalledOnce();
    expect(dto.enabled).toBe(false);
  });
  it('updates keyLast4 when the apiKey changes', async () => {
    const doc = makeDoc();
    doc.save = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    const dto = await updateWahaInstance('inst-1', { apiKey: 'rotated-key-9999' });
    expect(doc.apiKey).toBe('rotated-key-9999');
    expect(doc.keyLast4).toBe('9999');
    expect(dto.apiKeyMasked).toBe('••••9999');
  });
  it('throws when the instance does not exist', async () => {
    findByIdResolves(null);
    await expect(updateWahaInstance('missing', {})).rejects.toThrow('not found');
  });
});

describe('deleteWahaInstance', () => {
  it('removes only the registry entry for connected instances', async () => {
    const doc = makeDoc();
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    const runner: DockerCommandRunner = { run: vi.fn() };
    const result = await deleteWahaInstance('inst-1', runner);
    expect((runner.run as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    expect(mockRm).not.toHaveBeenCalled();
    expect(doc.deleteOne).toHaveBeenCalledOnce();
    expect(result.message).toContain('Primary');
  });

  it('removes container and data for managed instances', async () => {
    const doc = makeDoc({
      containerName: 'servermon-waha-primary',
      deployment: {
        managed: true,
        port: 3000,
        status: 'running',
        dataPath: '/var/lib/servermon/waha/primary/sessions',
      },
    });
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    const runMock = vi.fn().mockResolvedValue({ code: 0, output: '' });
    const result = await deleteWahaInstance('inst-1', { run: runMock });
    // `--` terminates docker's option parsing so a stored container name can
    // never be interpreted as a flag.
    expect(runMock).toHaveBeenCalledWith(['rm', '-f', '--', 'servermon-waha-primary']);
    expect(mockRm).toHaveBeenCalledWith('/var/lib/servermon/waha/primary/sessions', {
      recursive: true,
      force: true,
    });
    expect(result.message).toContain('container');
  });

  it('refuses to delete data paths outside the WAHA root', async () => {
    const doc = makeDoc({
      deployment: { managed: true, dataPath: '/etc/passwd' },
    });
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    await deleteWahaInstance('inst-1', {
      run: vi.fn().mockResolvedValue({ code: 0, output: '' }),
    });
    expect(mockRm).not.toHaveBeenCalled();
  });

  it('keeps sibling-prefix data paths outside the WAHA root', async () => {
    const doc = makeDoc({
      deployment: {
        managed: true,
        port: 3000,
        status: 'failed',
        dataPath: '/var/lib/servermon/waha-backup/primary/sessions',
      },
    });
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    const result = await deleteWahaInstance('inst-1', {
      run: vi.fn().mockResolvedValue({ code: 0, output: '' }),
    });
    expect(mockRm).not.toHaveBeenCalled();
    expect(result.message).not.toContain('and data');
  });

  it('aborts the delete when container removal fails', async () => {
    const doc = makeDoc({
      containerName: 'servermon-waha-primary',
      deployment: {
        managed: true,
        port: 3000,
        status: 'failed',
        dataPath: '/var/lib/servermon/waha/primary/sessions',
      },
    });
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    await expect(
      deleteWahaInstance('inst-1', {
        run: vi.fn().mockResolvedValue({ code: 1, output: 'Cannot connect to the Docker daemon' }),
      })
    ).rejects.toThrow(/Container removal failed: Cannot connect to the Docker daemon/);
    // Nothing may be deleted when the container removal failed: no data dir
    // rm, no row deletion — otherwise a running container is orphaned.
    expect(mockRm).not.toHaveBeenCalled();
    expect(doc.deleteOne).not.toHaveBeenCalled();
  });

  it('proceeds when docker reports the container is already gone', async () => {
    const doc = makeDoc({
      containerName: 'servermon-waha-primary',
      deployment: {
        managed: true,
        port: 3000,
        status: 'failed',
        dataPath: '/var/lib/servermon/waha/primary/sessions',
      },
    });
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    const result = await deleteWahaInstance('inst-1', {
      run: vi.fn().mockResolvedValue({ code: 1, output: 'Error: No such container: x' }),
    });
    expect(result.message).toContain(' and container servermon-waha-primary');
    expect(mockRm).toHaveBeenCalledOnce();
    expect(doc.deleteOne).toHaveBeenCalledOnce();
  });
});

describe('getWahaInstanceSessions', () => {
  it('returns a healthy snapshot and records state via updateOne', async () => {
    const doc = makeDoc({ containerName: 'servermon-waha-primary' });
    findByIdResolves(doc);
    mockListSessions.mockResolvedValue([
      { name: 'default', status: 'WORKING', rawStatus: 'WORKING' },
    ]);
    mockFindContainer.mockResolvedValue({
      containerFound: true,
      state: 'running',
      status: 'Up 2 hours',
    });
    const snapshot = await getWahaInstanceSessions('inst-1');
    expect(snapshot.healthy).toBe(true);
    expect(snapshot.error).toBeUndefined();
    expect(snapshot.sessions).toHaveLength(1);
    expect(snapshot.instanceId).toBe('inst-1');
    expect(snapshot.container).toMatchObject({ containerFound: true, state: 'running' });
    expect(mockFindContainer).toHaveBeenCalledWith('servermon-waha-primary');
    expect(mockUpdateOne).toHaveBeenCalledOnce();
    const [filter, update] = mockUpdateOne.mock.calls[0] as [
      Record<string, unknown>,
      { $set: Record<string, unknown>; $unset?: Record<string, unknown> },
    ];
    expect(filter).toEqual({ _id: doc._id });
    expect(update.$set.lastHealthy).toBe(true);
    expect(update.$unset).toEqual({ lastError: 1 });
    expect(update.$set.lastError).toBeUndefined();
  });

  it('records an unhealthy snapshot when listing sessions fails', async () => {
    const doc = makeDoc({ containerName: 'servermon-waha-primary' });
    findByIdResolves(doc);
    mockListSessions.mockRejectedValue(new Error('connect ECONNREFUSED'));
    mockFindContainer.mockResolvedValue({ containerFound: false });
    const snapshot = await getWahaInstanceSessions('inst-1');
    expect(snapshot.healthy).toBe(false);
    expect(snapshot.error).toContain('ECONNREFUSED');
    expect(snapshot.sessions).toEqual([]);
    const [, update] = mockUpdateOne.mock.calls[0] as [
      Record<string, unknown>,
      { $set: Record<string, unknown> },
    ];
    expect(update.$set.lastHealthy).toBe(false);
    expect(update.$set.lastError).toContain('ECONNREFUSED');
  });

  it('skips container enrichment for connected instances without a container name', async () => {
    const doc = makeDoc();
    findByIdResolves(doc);
    mockListSessions.mockResolvedValue([]);
    const snapshot = await getWahaInstanceSessions('inst-1');
    expect(snapshot.container).toEqual({ containerFound: false });
    expect(mockFindContainer).not.toHaveBeenCalled();
  });

  it('enriches managed instances even without an explicit container name', async () => {
    const doc = makeDoc({ deployment: { managed: true, port: 3000, status: 'running', logs: [] } });
    findByIdResolves(doc);
    mockListSessions.mockResolvedValue([]);
    const snapshot = await getWahaInstanceSessions('inst-1');
    expect(mockFindContainer).toHaveBeenCalledWith(undefined);
    expect(snapshot.container).toEqual({ containerFound: false });
  });
});

describe('runWahaSessionAction', () => {
  it('returns a data URL QR image', async () => {
    findByIdResolves(makeDoc());
    mockQrImage.mockResolvedValue(new Uint8Array([1, 2, 3]));
    const result = await runWahaSessionAction('inst-1', 'default', 'qr');
    expect(result.qr).toMatch(/^data:image\/png;base64,/);
    expect(mockQrImage).toHaveBeenCalledOnce();
  });

  it('forwards start actions to the client and returns no qr', async () => {
    findByIdResolves(makeDoc());
    const result = await runWahaSessionAction('inst-1', 'default', 'start');
    expect(mockSessionAction).toHaveBeenCalledOnce();
    const [clientOptions, session, action] = mockSessionAction.mock.calls[0] as [
      { baseUrl: string; apiKey: string },
      string,
      string,
    ];
    expect(clientOptions.baseUrl).toBe('http://127.0.0.1:3000');
    expect(clientOptions.apiKey).toBe('secret-key-1234');
    expect(session).toBe('default');
    expect(action).toBe('start');
    expect(result).toEqual({});
  });
});

describe('checkWahaInstanceHealth', () => {
  it('records healthy state via a targeted updateOne', async () => {
    const doc = makeDoc();
    findByIdResolves(doc);
    mockHealth.mockResolvedValue({ ok: true, status: 200 });
    const result = await checkWahaInstanceHealth('inst-1');
    expect(result.healthy).toBe(true);
    expect(mockUpdateOne).toHaveBeenCalledOnce();
    const [filter, update] = mockUpdateOne.mock.calls[0] as [
      Record<string, unknown>,
      { $set: Record<string, unknown>; $unset?: Record<string, unknown> },
    ];
    expect(filter).toEqual({ _id: doc._id });
    expect(update.$set.lastHealthy).toBe(true);
    expect(update.$set.lastHealthAt).toBeInstanceOf(Date);
    expect(update.$unset).toEqual({ lastError: 1 });
  });

  it('records the HTTP status when /health responds non-200', async () => {
    findByIdResolves(makeDoc());
    mockHealth.mockResolvedValue({ ok: false, status: 503 });
    const result = await checkWahaInstanceHealth('inst-1');
    expect(result.healthy).toBe(false);
    expect(mockUpdateOne).toHaveBeenCalledOnce();
    const [, update] = mockUpdateOne.mock.calls[0] as [
      Record<string, unknown>,
      { $set: Record<string, unknown> },
    ];
    expect(update.$set.lastHealthy).toBe(false);
    expect(update.$set.lastError).toContain('HTTP 503');
  });

  it('records the error message on failure', async () => {
    findByIdResolves(makeDoc());
    mockHealth.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const result = await checkWahaInstanceHealth('inst-1');
    expect(result.healthy).toBe(false);
    expect(result.error).toContain('ECONNREFUSED');
    const [, update] = mockUpdateOne.mock.calls[0] as [
      Record<string, unknown>,
      { $set: Record<string, unknown> },
    ];
    expect(update.$set.lastHealthy).toBe(false);
    expect(update.$set.lastError).toContain('ECONNREFUSED');
  });
});
