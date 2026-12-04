/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IWahaInstance } from '@/models/WahaInstance';

const { mockFindOne, mockFindById, mockCreate, mockRm, mockMkdir, mockHealth } = vi.hoisted(() => ({
  mockFindOne: vi.fn(),
  mockFindById: vi.fn(),
  mockCreate: vi.fn(),
  mockRm: vi.fn(),
  mockMkdir: vi.fn(),
  mockHealth: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock('node:fs/promises', () => ({ rm: mockRm, mkdir: mockMkdir }));
vi.mock('@/lib/waha/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/waha/client')>();
  return { ...actual, wahaHealth: mockHealth };
});

vi.mock('@/models/WahaInstance', () => ({
  default: { findOne: mockFindOne, findById: mockFindById, create: mockCreate },
  maskApiKey: (key: string) => (key.length <= 4 ? '••••' : `••••${key.slice(-4)}`),
}));

import {
  WahaCreateSchema,
  checkWahaInstanceHealth,
  createWahaInstance,
  deleteWahaInstance,
  updateWahaInstance,
} from './service';
import type { DockerCommandRunner } from './docker-enrichment';

function makeDoc(overrides: Partial<IWahaInstance> = {}): IWahaInstance {
  return {
    _id: { toString: () => 'inst-1' },
    name: 'Primary', slug: 'primary', baseUrl: 'http://127.0.0.1:3000', apiKey: 'secret-key-1234',
    enabled: true, notes: undefined, containerName: undefined, deployment: undefined,
    lastHealthAt: undefined, lastHealthy: undefined, lastError: undefined,
    createdAt: new Date('2026-12-04T00:00:00Z'), updatedAt: new Date('2026-12-04T00:00:00Z'),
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

beforeEach(() => {
  vi.clearAllMocks();
  const nullChain = Promise.resolve(null) as Promise<unknown> & {
    lean: () => Promise<unknown>;
  };
  nullChain.lean = () => nullChain;
  mockFindOne.mockReturnValue(nullChain);
  mockRm.mockResolvedValue(undefined);
  mockMkdir.mockResolvedValue(undefined);
});

describe('WahaCreateSchema', () => {
  it('accepts connect and deploy modes', () => {
    expect(WahaCreateSchema.parse({ mode: 'connect', name: 'A', baseUrl: 'http://x', apiKey: 'k' }).mode).toBe('connect');
    expect(WahaCreateSchema.parse({ mode: 'deploy', name: 'A', port: 3000 }).mode).toBe('deploy');
  });
  it('rejects unknown modes and bad ports', () => {
    expect(() => WahaCreateSchema.parse({ mode: 'other', name: 'A' })).toThrow();
    expect(() => WahaCreateSchema.parse({ mode: 'deploy', name: 'A', port: 99999 })).toThrow();
  });
});

describe('createWahaInstance (connect)', () => {
  it('creates a connected instance and masks the key in the DTO', async () => {
    mockCreate.mockResolvedValue(makeDoc());
    const dto = await createWahaInstance({
      mode: 'connect', name: 'Primary', baseUrl: 'http://127.0.0.1:3000', apiKey: 'secret-key-1234',
    });
    expect(dto.apiKeyMasked).toBe('••••1234');
    expect(dto).not.toHaveProperty('apiKey');
    expect(dto.slug).toBe('primary');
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
    expect(deployment).toMatchObject({ managed: true, port: 3000, status: 'pending', bindAddress: '127.0.0.1' });
    expect((stored as { baseUrl: string }).baseUrl).toBe('http://127.0.0.1:3000');
    expect(dto.apiKey).toMatch(/^[a-f0-9]{48}$/);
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
      deployment: { managed: true, port: 3000, status: 'running', dataPath: '/var/lib/servermon/waha/primary/sessions' },
    });
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    const runMock = vi.fn().mockResolvedValue({ code: 0, output: '' });
    const result = await deleteWahaInstance('inst-1', { run: runMock });
    expect(runMock).toHaveBeenCalledWith(['rm', '-f', 'servermon-waha-primary']);
    expect(mockRm).toHaveBeenCalledWith('/var/lib/servermon/waha/primary/sessions', { recursive: true, force: true });
    expect(result.message).toContain('container');
  });

  it('refuses to delete data paths outside the WAHA root', async () => {
    const doc = makeDoc({
      deployment: { managed: true, dataPath: '/etc/passwd' },
    });
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    await deleteWahaInstance('inst-1', { run: vi.fn() });
    expect(mockRm).not.toHaveBeenCalled();
  });
});

describe('checkWahaInstanceHealth', () => {
  it('records healthy state', async () => {
    const doc = makeDoc();
    doc.save = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    mockHealth.mockResolvedValue(true);
    const result = await checkWahaInstanceHealth('inst-1');
    expect(result.healthy).toBe(true);
    expect(doc.lastHealthy).toBe(true);
    expect(doc.save).toHaveBeenCalledOnce();
  });

  it('records the error message on failure', async () => {
    const doc = makeDoc();
    doc.save = vi.fn().mockResolvedValue(doc);
    findByIdResolves(doc);
    mockHealth.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const result = await checkWahaInstanceHealth('inst-1');
    expect(result.healthy).toBe(false);
    expect(result.error).toContain('ECONNREFUSED');
    expect(doc.lastError).toContain('ECONNREFUSED');
  });
});
