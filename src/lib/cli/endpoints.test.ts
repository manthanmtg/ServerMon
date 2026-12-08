/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCliEndpoint,
  deleteCliEndpoint,
  duplicateCliEndpoint,
  getCliEndpointLog,
  listCliEndpointLogs,
  setCliEndpointEnabled,
  updateCliEndpoint,
} from './endpoints';

const models = vi.hoisted(() => ({
  endpointFindOne: vi.fn(),
  endpointCreate: vi.fn(),
  endpointUpdate: vi.fn(),
  endpointDelete: vi.fn(),
  logsFind: vi.fn(),
  logsCount: vi.fn(),
  logFindOne: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: vi.fn() }));
vi.mock('@/models/CustomEndpoint', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/models/CustomEndpoint')>();
  return {
    ...actual,
    default: {
      findOne: models.endpointFindOne,
      create: models.endpointCreate,
      findOneAndUpdate: models.endpointUpdate,
      deleteOne: models.endpointDelete,
    },
  };
});
vi.mock('@/models/EndpointExecutionLog', () => ({
  default: {
    find: models.logsFind,
    findOne: models.logFindOne,
    countDocuments: models.logsCount,
  },
}));

const slug = 'billing-hook';
const summary = {
  slug,
  name: 'Billing hook',
  method: 'POST',
  type: 'webhook',
  enabled: true,
  executionCount: 0,
  lastExecutedAt: null,
  lastStatus: null,
};

function lookup(row: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    maxTimeMS: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(row),
  };
}

function resolved(value: unknown) {
  return {
    maxTimeMS: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(value),
  };
}

beforeEach(() => vi.resetAllMocks());

describe('createCliEndpoint', () => {
  it('derives the slug from the name and returns a summary', async () => {
    models.endpointFindOne.mockReturnValue(lookup(null));
    models.endpointCreate.mockResolvedValue({
      toObject: () => ({ ...summary, endpointType: 'webhook', tokens: [], executionCount: 0 }),
    });
    await expect(
      createCliEndpoint({
        name: 'Billing Hook',
        method: 'POST',
        endpointType: 'webhook',
        webhookConfig: { targetUrl: 'https://example.com/hook' },
      })
    ).resolves.toEqual({ data: summary });
    expect(models.endpointCreate).toHaveBeenCalledWith(
      expect.objectContaining({ slug, tokens: [], executionCount: 0 })
    );
  });

  it('rejects duplicate slugs with a conflict', async () => {
    models.endpointFindOne.mockReturnValue(lookup({ _id: 'x' }));
    await expect(
      createCliEndpoint({ name: 'Billing Hook', method: 'POST', endpointType: 'script' })
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
  });

  it('validates the record against the endpoint schema', async () => {
    models.endpointFindOne.mockReturnValue(lookup(null));
    await expect(
      createCliEndpoint({
        name: 'X',
        method: 'BREW' as never,
        endpointType: 'script' as never,
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(models.endpointCreate).not.toHaveBeenCalled();
  });
});

describe('updateCliEndpoint', () => {
  const existing = {
    _id: { toString: () => 'ep-1' },
    slug,
    name: 'Billing hook',
    method: 'POST',
    endpointType: 'webhook',
    webhookConfig: { targetUrl: 'https://example.com/hook' },
    envVars: { A: '1' },
    enabled: true,
  };

  it('merges the patch and clears configuration of other endpoint types', async () => {
    models.endpointFindOne.mockReturnValue(lookup(existing));
    models.endpointUpdate.mockReturnValue(
      resolved({ ...summary, endpointType: 'script', enabled: false })
    );
    await expect(
      updateCliEndpoint({ slug, endpointType: 'script', scriptContent: 'echo hi' })
    ).resolves.toMatchObject({ data: { type: 'script', enabled: false } });
    const [filter, set] = models.endpointUpdate.mock.calls[0];
    expect(filter).toEqual({ slug });
    expect(set).toMatchObject({
      endpointType: 'script',
      scriptContent: 'echo hi',
      webhookConfig: undefined,
      envVars: { A: '1' },
    });
  });

  it('reports missing endpoints', async () => {
    models.endpointFindOne.mockReturnValue(lookup(null));
    await expect(updateCliEndpoint({ slug, enabled: false })).rejects.toMatchObject({
      code: 'RECORD_NOT_FOUND',
    });
  });
});

describe('toggle, duplicate, and delete', () => {
  it('enables and disables with a summary', async () => {
    models.endpointUpdate.mockReturnValue(resolved({ ...summary, enabled: true }));
    await expect(setCliEndpointEnabled(slug, true)).resolves.toMatchObject({
      data: { enabled: true },
    });
    expect(models.endpointUpdate).toHaveBeenCalledWith(
      { slug },
      { $set: { enabled: true } },
      { new: true }
    );
    models.endpointUpdate.mockReturnValue(resolved(null));
    await expect(setCliEndpointEnabled(slug, false)).resolves.toBeNull();
  });

  it('duplicates as a disabled copy with an available slug', async () => {
    models.endpointFindOne
      .mockReturnValueOnce(
        lookup({
          _id: { toString: () => 'ep-1' },
          slug,
          name: 'Billing hook',
          method: 'POST',
          endpointType: 'webhook',
        })
      )
      .mockReturnValueOnce(lookup({ _id: 'taken' }))
      .mockReturnValueOnce(lookup(null));
    models.endpointCreate.mockResolvedValue({
      toObject: () => ({ ...summary, slug: `${slug}-copy-2`, enabled: false }),
    });
    await expect(duplicateCliEndpoint(slug)).resolves.toMatchObject({
      data: { slug: `${slug}-copy-2`, enabled: false },
    });
    expect(models.endpointCreate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Billing hook (Copy)', enabled: false })
    );
  });

  it('returns null when duplicating a missing endpoint', async () => {
    models.endpointFindOne.mockReturnValue(lookup(null));
    await expect(duplicateCliEndpoint(slug)).resolves.toBeNull();
  });

  it('deletes only existing endpoints', async () => {
    models.endpointDelete.mockResolvedValue({ deletedCount: 1 });
    await expect(deleteCliEndpoint(slug)).resolves.toEqual({ slug, deleted: true });
    models.endpointDelete.mockResolvedValue({ deletedCount: 0 });
    await expect(deleteCliEndpoint(slug)).resolves.toBeNull();
  });
});

describe('execution logs and output', () => {
  it('lists metadata-only logs with paging and status filters', async () => {
    models.endpointFindOne.mockReturnValue(lookup({ _id: { toString: () => 'ep-1' }, slug }));
    const createdAt = new Date('2026-12-08T00:00:00Z');
    const rows = Array.from({ length: 3 }, (_, index) => ({
      _id: { toString: () => `log-${index}` },
      method: 'POST',
      statusCode: 500,
      duration: 12,
      triggeredBy: 'external',
      createdAt,
    }));
    models.logsFind.mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maxTimeMS: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(rows),
    });
    models.logsCount.mockResolvedValue(150);
    const result = await listCliEndpointLogs({ slug, limit: 2, cursor: 10, status: 'error' });
    expect(result.data.logs).toHaveLength(2);
    expect(result.data.logs[0]).toMatchObject({
      id: 'log-0',
      method: 'POST',
      statusCode: 500,
      createdAt: createdAt.toISOString(),
    });
    expect(result.data.total).toBe(150);
    expect(result.nextCursor).toBe('12');
    expect(models.logsFind.mock.calls[0][0]).toEqual({
      endpointId: 'ep-1',
      statusCode: { $gte: 400 },
    });
    expect(models.logsFind.mock.calls[0][1]).toBe(
      '_id method statusCode duration triggeredBy createdAt'
    );
  });

  it('reports a missing endpoint for logs and output', async () => {
    models.endpointFindOne.mockReturnValue(lookup(null));
    await expect(listCliEndpointLogs({ slug, limit: 50 })).rejects.toMatchObject({
      code: 'RECORD_NOT_FOUND',
    });
    await expect(getCliEndpointLog(slug, 'a'.repeat(24))).resolves.toBeNull();
  });

  it('returns the full execution content for the output action', async () => {
    models.endpointFindOne.mockReturnValue(lookup({ _id: { toString: () => 'ep-1' }, slug }));
    models.logFindOne.mockReturnValue({
      maxTimeMS: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue({
        _id: { toString: () => 'log-1' },
        method: 'POST',
        statusCode: 500,
        duration: 8,
        triggeredBy: 'test',
        createdAt: new Date('2026-12-08T00:00:00Z'),
        error: 'boom',
        stdout: 'partial out',
        stderr: 'err',
        requestBody: '{}',
        responseBody: null,
      }),
    });
    await expect(getCliEndpointLog(slug, 'a'.repeat(24))).resolves.toEqual({
      id: 'log-1',
      slug,
      method: 'POST',
      statusCode: 500,
      duration: 8,
      triggeredBy: 'test',
      createdAt: '2026-12-08T00:00:00.000Z',
      error: 'boom',
      stdout: 'partial out',
      stderr: 'err',
      requestBody: '{}',
      responseBody: null,
    });
  });
});
