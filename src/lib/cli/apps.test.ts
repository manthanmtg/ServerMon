/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActiveAppOperationError } from '@/lib/apps/repositories/operation-repository';
import { AppsWorkerUnavailableError } from '@/lib/apps/application/enqueue-operation';
import { enqueueCliAppOperation, getCliAppOperation } from './apps';
import { CliError } from './contract';

const queries = vi.hoisted(() => ({ connect: vi.fn(), findOne: vi.fn() }));
const enqueue = vi.hoisted(() => vi.fn());
const operations = vi.hoisted(() => ({ findById: vi.fn() }));

vi.mock('@/lib/db', () => ({ default: queries.connect }));
vi.mock('@/models/ManagedApp', () => ({
  default: { findOne: queries.findOne },
}));
vi.mock('@/lib/apps/application/enqueue-operation', () => ({
  APPS_WORKER_UNAVAILABLE_MESSAGE: 'Apps deployment worker is unavailable',
  AppsWorkerUnavailableError: class extends Error {
    constructor(readonly reason: string) {
      super('Apps deployment worker is unavailable');
    }
  },
  enqueueAppOperation: enqueue,
}));
vi.mock('@/lib/apps/repositories/operation-repository', () => ({
  ActiveAppOperationError: class extends Error {
    constructor(readonly appId: string) {
      super('active');
    }
  },
  findAppOperationById: operations.findById,
}));

const appRow = { _id: { toString: () => 'app-1' }, slug: 'web' };
const operation = {
  id: 'op_c16587f2-d387-4a94-a773-2d44ebe53827',
  appId: 'app-1',
  type: 'deploy',
  status: 'queued',
  phase: 'queued',
};

function mockApp(row: unknown) {
  queries.findOne.mockReturnValue({
    maxTimeMS: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(row),
  });
}

describe('CLI app operations', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockApp(appRow);
  });

  it('queues a deploy for an existing app with the CLI identity recorded', async () => {
    enqueue.mockResolvedValue({ operation });
    await expect(
      enqueueCliAppOperation({ tokenName: 'Ops' }, { type: 'deploy', slug: 'web' })
    ).resolves.toEqual({ data: { operation } });
    expect(enqueue).toHaveBeenCalledWith({
      appId: 'app-1',
      type: 'deploy',
      requestedBy: { username: 'cli:Ops', role: 'cli' },
    });
  });

  it('passes the rollback target release id', async () => {
    enqueue.mockResolvedValue({ operation });
    await enqueueCliAppOperation(
      { tokenName: 'Ops' },
      { type: 'rollback', slug: 'web', releaseId: '20261208-101500-abc123' }
    );
    expect(enqueue).toHaveBeenCalledWith({
      appId: 'app-1',
      type: 'rollback',
      targetReleaseId: '20261208-101500-abc123',
      requestedBy: { username: 'cli:Ops', role: 'cli' },
    });
  });

  it('rejects unknown apps before queueing', async () => {
    mockApp(null);
    await expect(
      enqueueCliAppOperation({}, { type: 'deploy', slug: 'ghost' })
    ).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND' });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('maps an already active operation to a conflict', async () => {
    enqueue.mockRejectedValue(new ActiveAppOperationError('app-1'));
    await expect(enqueueCliAppOperation({}, { type: 'deploy', slug: 'web' })).rejects.toMatchObject(
      { code: 'CONFLICT', status: 409 }
    );
  });

  it('maps an unavailable apps worker to a transport error', async () => {
    enqueue.mockRejectedValue(new AppsWorkerUnavailableError('stale'));
    await expect(enqueueCliAppOperation({}, { type: 'deploy', slug: 'web' })).rejects.toMatchObject(
      { code: 'TRANSPORT_ERROR', status: 503 }
    );
  });

  it('maps a deleted app race to a not-found error', async () => {
    enqueue.mockRejectedValue(new Error('App not found'));
    await expect(enqueueCliAppOperation({}, { type: 'deploy', slug: 'web' })).rejects.toMatchObject(
      { code: 'RECORD_NOT_FOUND' }
    );
  });

  it('maps unexpected failures to an internal error', async () => {
    enqueue.mockRejectedValue(new Error('boom'));
    await expect(enqueueCliAppOperation({}, { type: 'deploy', slug: 'web' })).rejects.toMatchObject(
      { code: 'INTERNAL_ERROR' }
    );
  });

  it('reads one operation by id', async () => {
    operations.findById.mockResolvedValue(operation);
    await expect(getCliAppOperation('op_c16587f2-d387-4a94-a773-2d44ebe53827')).resolves.toBe(
      operation
    );
    expect(operations.findById).toHaveBeenCalledWith('op_c16587f2-d387-4a94-a773-2d44ebe53827');
  });

  it('returns null for an unknown operation', async () => {
    operations.findById.mockResolvedValue(null);
    await expect(getCliAppOperation('op_c16587f2-d387-4a94-a773-2d44ebe53827')).resolves.toBeNull();
  });

  it('keeps CliErrors untouched while queueing', async () => {
    enqueue.mockRejectedValue(new CliError('INVALID_INPUT', 'bad'));
    await expect(enqueueCliAppOperation({}, { type: 'deploy', slug: 'web' })).rejects.toMatchObject(
      { code: 'INVALID_INPUT' }
    );
  });
});
