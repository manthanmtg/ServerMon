/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockGetLocalUpdateReadiness,
  mockListUpdateRuns,
  mockGetUpdateRunDetails,
  mockGetUpdateRunLogs,
  mockTriggerUpdate,
  mockTriggerAgentUpdate,
  mockLoadAutoUpdateSettings,
  mockSaveAutoUpdateSettings,
  mockGetAutoUpdateScheduleState,
} = vi.hoisted(() => ({
  mockGetLocalUpdateReadiness: vi.fn(),
  mockListUpdateRuns: vi.fn(),
  mockGetUpdateRunDetails: vi.fn(),
  mockGetUpdateRunLogs: vi.fn(),
  mockTriggerUpdate: vi.fn(),
  mockTriggerAgentUpdate: vi.fn(),
  mockLoadAutoUpdateSettings: vi.fn(),
  mockSaveAutoUpdateSettings: vi.fn(),
  mockGetAutoUpdateScheduleState: vi.fn(),
}));

vi.mock('@/lib/updates/system-service', () => ({
  systemUpdateService: {
    getLocalUpdateReadiness: mockGetLocalUpdateReadiness,
    listUpdateRuns: mockListUpdateRuns,
    getUpdateRunDetails: mockGetUpdateRunDetails,
    getUpdateRunLogs: mockGetUpdateRunLogs,
    triggerUpdate: mockTriggerUpdate,
    triggerAgentUpdate: mockTriggerAgentUpdate,
  },
}));

vi.mock('@/lib/updates/auto-update', () => ({
  loadAutoUpdateSettings: mockLoadAutoUpdateSettings,
  saveAutoUpdateSettings: mockSaveAutoUpdateSettings,
  getAutoUpdateScheduleState: mockGetAutoUpdateScheduleState,
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { CliError } from './contract';
import {
  disableCliUpdateSchedule,
  getCliUpdateLogs,
  getCliUpdateRun,
  getCliUpdatesStatus,
  listCliUpdateHistory,
  setCliUpdateSchedule,
  startCliUpdate,
} from './servermon-updates';

describe('servermon-updates CLI adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadAutoUpdateSettings.mockResolvedValue({
      enabled: false,
      time: '03:00',
      timezone: 'UTC',
    });
    mockGetAutoUpdateScheduleState.mockReturnValue({
      enabled: false,
      nextRunAt: null,
      localDate: '2026-01-01',
      localTime: '00:00',
      timezone: 'UTC',
    });
  });

  it('projects status without leaking paths or internal metadata', async () => {
    mockGetLocalUpdateReadiness.mockResolvedValueOnce({
      target: 'servermon',
      ready: true,
      installed: true,
      state: 'ready',
      installMode: 'source',
      managedAvailable: true,
    });
    mockGetLocalUpdateReadiness.mockResolvedValueOnce({
      target: 'agent',
      ready: false,
      installed: false,
      state: 'not-installed',
      reason: 'servermon-agent service is not installed on this host',
      managedAvailable: true,
    });
    mockListUpdateRuns.mockResolvedValue([
      {
        runId: '11111111-1111-4111-8111-111111111111',
        type: 'packages',
        trigger: 'manual',
        status: 'completed',
        startedAt: '2026-01-01T02:00:00.000Z',
        finishedAt: '2026-01-01T02:01:00.000Z',
        exitCode: 0,
      },
      {
        runId: '22222222-2222-4222-8222-222222222222',
        type: 'servermon',
        trigger: 'manual',
        status: 'completed',
        startedAt: '2026-01-01T01:00:00.000Z',
        finishedAt: '2026-01-01T01:01:00.000Z',
        exitCode: 0,
      },
    ]);

    const res = await getCliUpdatesStatus({});
    expect(res.data).toHaveLength(2);
    expect(res.data[0].latestRun?.runId).toBe('22222222-2222-4222-8222-222222222222');
    expect(res.data[1].state).toBe('not-installed');
    expect(JSON.stringify(res.data)).not.toContain('/opt/servermon');
  });

  it('orders history by start time desc and runId desc and binds cursor to target', async () => {
    mockListUpdateRuns.mockResolvedValue([
      {
        runId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        type: 'servermon',
        trigger: 'manual',
        status: 'completed',
        startedAt: '2026-01-01T01:00:00.000Z',
        finishedAt: '2026-01-01T01:01:00.000Z',
        exitCode: 0,
      },
      {
        runId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        type: 'servermon',
        trigger: 'scheduled',
        status: 'failed',
        startedAt: '2026-01-01T01:00:00.000Z',
        finishedAt: '2026-01-01T01:01:00.000Z',
        exitCode: 1,
      },
      {
        runId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        type: 'packages',
        trigger: 'manual',
        status: 'completed',
        startedAt: '2026-01-01T02:00:00.000Z',
        finishedAt: '2026-01-01T02:01:00.000Z',
        exitCode: 0,
      },
    ]);

    const page1 = await listCliUpdateHistory({ target: 'servermon', limit: 1 });
    expect(page1.data).toHaveLength(1);
    expect(page1.data[0].runId).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    expect(page1.nextCursor).toBeTruthy();

    await expect(
      listCliUpdateHistory({ target: 'agent', limit: 10, cursor: page1.nextCursor! })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

    const page2 = await listCliUpdateHistory({
      target: 'servermon',
      limit: 10,
      cursor: page1.nextCursor!,
    });
    expect(page2.data.map((r) => r.runId)).toEqual(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']);
    expect(page2.nextCursor).toBeNull();
  });

  it('rejects OS-package or combined runs on direct lookup and logs', async () => {
    mockGetUpdateRunDetails.mockResolvedValue({
      runId: '123',
      type: 'packages',
      status: 'completed',
      startedAt: '2026-01-01T00:00:00.000Z',
      exitCode: 0,
    });
    await expect(getCliUpdateRun({ runId: '123' })).rejects.toMatchObject({
      code: 'RECORD_NOT_FOUND',
    });

    mockGetUpdateRunLogs.mockResolvedValue({
      run: { runId: '123', type: 'combined', status: 'completed' },
      output: 'secret',
      truncated: false,
    });
    await expect(getCliUpdateLogs({ runId: '123' })).rejects.toMatchObject({
      code: 'RECORD_NOT_FOUND',
    });
  });

  it('maps start results to typed CLI errors', async () => {
    mockTriggerUpdate.mockResolvedValueOnce({
      status: 'busy',
      success: false,
      message: 'Another update is running',
    });
    await expect(
      startCliUpdate({ tokenName: 'ops' }, { target: 'servermon', runId: 'uuid-1' })
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    mockTriggerAgentUpdate.mockResolvedValueOnce({
      status: 'unsupported',
      success: false,
      message: 'Not installed',
    });
    await expect(
      startCliUpdate({ tokenName: 'ops' }, { target: 'agent', runId: 'uuid-2' })
    ).rejects.toMatchObject({ code: 'UPDATE_UNAVAILABLE' });

    mockTriggerUpdate.mockResolvedValueOnce({
      status: 'uncertain',
      success: false,
      runId: 'uuid-3',
      message: 'Timed out',
    });
    await expect(
      startCliUpdate({ tokenName: 'ops' }, { target: 'servermon', runId: 'uuid-3' })
    ).rejects.toThrow(CliError);
  });

  it('requires readiness to enable schedule but allows disabling a removed agent', async () => {
    mockGetLocalUpdateReadiness.mockResolvedValue({
      target: 'agent',
      ready: false,
      installed: false,
      state: 'not-installed',
      reason: 'Agent not installed',
      managedAvailable: true,
    });
    await expect(
      setCliUpdateSchedule(
        { tokenName: 'ops' },
        { target: 'agent', time: '03:00', timezone: 'Asia/Kolkata' }
      )
    ).rejects.toMatchObject({ code: 'UPDATE_UNAVAILABLE' });

    mockSaveAutoUpdateSettings.mockResolvedValue({
      enabled: false,
      time: '03:00',
      timezone: 'Asia/Kolkata',
    });
    const disabled = await disableCliUpdateSchedule({ tokenName: 'ops' }, { target: 'agent' });
    expect(disabled.data.enabled).toBe(false);
    expect(disabled.data.time).toBe('03:00');
  });
});
