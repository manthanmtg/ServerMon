/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IWahaInstance } from '@/models/WahaInstance';
import { DockerCommandRunner } from './docker-enrichment';

const { mockFindById, mockMkdir, mockToDTO } = vi.hoisted(() => ({
  mockFindById: vi.fn(),
  mockMkdir: vi.fn(),
  mockToDTO: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('node:fs/promises', () => ({ mkdir: mockMkdir }));
vi.mock('@/models/WahaInstance', () => ({
  default: { findById: mockFindById },
  maskApiKey: (key: string) => (key.length <= 4 ? '••••' : `••••${key.slice(-4)}`),
}));
vi.mock('./service', () => ({ toWahaInstanceDTO: mockToDTO }));

import { waitForWahaHealth, deployWahaInstance } from './deploy';

function makeDoc(overrides: Partial<IWahaInstance> = {}): IWahaInstance {
  return {
    _id: { toString: () => 'inst-1' },
    name: 'Primary',
    slug: 'primary',
    baseUrl: 'http://127.0.0.1:3000',
    apiKey: 'secret-key-1234',
    enabled: true,
    containerName: undefined,
    deployment: undefined,
    lastHealthAt: undefined,
    lastHealthy: undefined,
    lastError: undefined,
    createdAt: new Date(),
    updatedAt: new Date(),
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as IWahaInstance;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockMkdir.mockResolvedValue(undefined);
  mockToDTO.mockImplementation((doc: IWahaInstance) => ({ id: String(doc._id) }));
});

/** Makes findById mockable for both `await findById(id)` and `await findById(id).select('+apiKey')`. */
function findByIdResolves(doc: IWahaInstance | null): void {
  const chain = Promise.resolve(doc) as Promise<IWahaInstance | null> & {
    select: () => Promise<IWahaInstance | null>;
  };
  chain.select = () => chain;
  mockFindById.mockReturnValue(chain);
}

describe('waitForWahaHealth', () => {
  it('returns as soon as the endpoint responds ok', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const sleeper = vi.fn().mockResolvedValue(undefined);
    await waitForWahaHealth('http://127.0.0.1:3000', { fetcher, sleeper, attempts: 3 });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(sleeper).not.toHaveBeenCalled();
  });

  it('retries until the deadline then throws', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const sleeper = vi.fn().mockResolvedValue(undefined);
    await expect(
      waitForWahaHealth('http://127.0.0.1:3000', { fetcher, sleeper, attempts: 3 })
    ).rejects.toThrow(/did not become healthy/);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe('deployWahaInstance', () => {
  it('pulls, runs and waits for health, then marks running', async () => {
    const doc = makeDoc({
      containerName: 'servermon-waha-primary',
      deployment: { managed: true, port: 3000, status: 'pending', logs: [] },
    });
    findByIdResolves(doc);
    const runMock = vi.fn().mockResolvedValue({ code: 0, output: 'container-id\n' });
    const runner: DockerCommandRunner = { run: runMock };
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const result = await deployWahaInstance('inst-1', runner, { healthFetcher: fetcher });
    const args = runMock.mock.calls.map((call) => call[0]);
    expect(args.some((a) => a[0] === 'pull')).toBe(true);
    expect(args.some((a) => a[0] === 'rm')).toBe(true);
    const runArgs = args.find((a) => a[0] === 'run');
    expect(runArgs).toContain('servermon-waha-primary');
    expect(mockMkdir).toHaveBeenCalled();
    expect(doc.deployment?.status).toBe('running');
    const logs = doc.deployment?.logs?.join('\n') ?? '';
    expect(logs).toContain('Running: docker run');
    expect(logs).toContain('WHATSAPP_API_KEY=********');
    expect(logs).not.toContain('secret-key-1234');
    expect(result).toEqual({ id: 'inst-1' });
  });

  it('marks the deployment failed when docker run fails', async () => {
    const doc = makeDoc({
      deployment: { managed: true, port: 3000, status: 'pending', logs: [] },
    });
    findByIdResolves(doc);
    const runner: DockerCommandRunner = {
      run: vi.fn().mockImplementation(async (cmdArgs: string[]) => {
        if (cmdArgs[0] === 'run') return { code: 125, output: 'port already in use' };
        return { code: 0, output: '' };
      }),
    };
    await deployWahaInstance('inst-1', runner);
    expect(doc.deployment?.status).toBe('failed');
    expect(doc.lastError).toContain('port already in use');
  });

  it('rejects deploying a connected (non-managed) instance', async () => {
    findByIdResolves(makeDoc({ deployment: undefined }));
    await expect(deployWahaInstance('inst-1', { run: vi.fn() })).rejects.toThrow(/managed/i);
  });

  it('rejects deploying an instance without a port', async () => {
    findByIdResolves(makeDoc({ deployment: { managed: true, status: 'pending', logs: [] } }));
    await expect(deployWahaInstance('inst-1', { run: vi.fn() })).rejects.toThrow(/port/i);
  });

  it('refuses a concurrent deploy while one is already in progress', async () => {
    findByIdResolves(
      makeDoc({
        deployment: { managed: true, port: 3000, status: 'deploying', logs: [] },
        updatedAt: new Date(),
      })
    );
    await expect(deployWahaInstance('inst-1', { run: vi.fn() })).rejects.toThrow(
      /already in progress/i
    );
  });

  it('self-heals a stale deploying state older than 45s and completes', async () => {
    const doc = makeDoc({
      deployment: { managed: true, port: 3000, status: 'deploying', logs: [] },
      updatedAt: new Date(Date.now() - 10 * 60_000),
    });
    findByIdResolves(doc);
    const runMock = vi.fn().mockResolvedValue({ code: 0, output: '' });
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    await deployWahaInstance('inst-1', { run: runMock }, { healthFetcher: fetcher });
    expect(doc.deployment?.status).toBe('running');
  });
});
