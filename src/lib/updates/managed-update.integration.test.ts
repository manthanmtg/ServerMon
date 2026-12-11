/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isValidUpdateRunId, normalizeUpdateRunId } from './run-id';

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

function hasFlock(): boolean {
  try {
    execFileSync('which', ['flock'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('managed updates integration', () => {
  let logDir: string;

  beforeEach(async () => {
    vi.resetModules();
    logDir = await mkdtemp(join(tmpdir(), 'servermon-managed-update-test-'));
    vi.stubEnv('UPDATE_LOG_DIR', logDir);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(logDir, { recursive: true, force: true });
  });

  it('validates canonical UUID and legacy numeric run IDs and rejects traversal', () => {
    expect(isValidUpdateRunId('c16587f2-d387-4a94-a773-2d44ebe53827')).toBe(true);
    expect(isValidUpdateRunId('1712345678901')).toBe(true);
    expect(isValidUpdateRunId('../etc/passwd')).toBe(false);
    expect(isValidUpdateRunId('servermon_update_123')).toBe(false);
    expect(normalizeUpdateRunId('C16587F2-D387-4A94-A773-2D44EBE53827')).toBe(
      'c16587f2-d387-4a94-a773-2d44ebe53827'
    );
    expect(normalizeUpdateRunId('servermon_update_1712345678901', { allowPrefix: true })).toBe(
      '1712345678901'
    );
    expect(normalizeUpdateRunId('servermon_update_bad', { allowPrefix: true })).toBeNull();
  });

  it('reconciles managed runs from disk sidecars and marks missing outcomes as unknown', async () => {
    const { systemUpdateService } = await import('./system-service');
    const completedId = '11111111-1111-4111-8111-111111111111';
    const unknownId = '22222222-2222-4222-8222-222222222222';
    const rejectedId = '33333333-3333-4333-8333-333333333333';

    await writeFile(
      join(logDir, `servermon_update_${completedId}.json`),
      JSON.stringify({
        runId: completedId,
        timestamp: '2026-01-01T00:00:00.000Z',
        type: 'servermon',
        trigger: 'manual',
        status: 'running',
        pid: 999999,
        exitCode: null,
        startedAt: '2026-01-01T00:00:00.000Z',
        managed: true,
        admissionState: 'admitted',
      })
    );
    await writeFile(
      join(logDir, `servermon_update_${completedId}.outcome.json`),
      JSON.stringify({
        runId: completedId,
        status: 'completed',
        exitCode: 0,
        finishedAt: '2026-01-01T00:01:00.000Z',
      })
    );

    await writeFile(
      join(logDir, `servermon_update_${unknownId}.json`),
      JSON.stringify({
        runId: unknownId,
        timestamp: '2026-01-01T00:00:00.000Z',
        type: 'agent',
        trigger: 'manual',
        status: 'running',
        pid: 999998,
        exitCode: null,
        startedAt: '2026-01-01T00:00:00.000Z',
        managed: true,
        admissionState: 'admitted',
        wrapperIdentity: { pid: 999998 },
      })
    );

    await writeFile(
      join(logDir, `servermon_update_${rejectedId}.json`),
      JSON.stringify({
        runId: rejectedId,
        timestamp: '2026-01-01T00:00:00.000Z',
        type: 'servermon',
        trigger: 'manual',
        status: 'running',
        pid: 0,
        exitCode: null,
        startedAt: '2026-01-01T00:00:00.000Z',
        managed: true,
        admissionState: 'pending',
      })
    );
    await writeFile(
      join(logDir, `servermon_update_${rejectedId}.admission.json`),
      JSON.stringify({
        runId: rejectedId,
        admitted: false,
        reason: 'busy',
        recordedAt: '2026-01-01T00:00:01.000Z',
      })
    );

    const runs = await systemUpdateService.listUpdateRuns();
    expect(runs.map((r) => r.runId).sort()).toEqual([completedId, unknownId].sort());

    const completed = await systemUpdateService.getUpdateRunDetails(completedId);
    expect(completed?.status).toBe('completed');
    expect(completed?.exitCode).toBe(0);

    const unknown = await systemUpdateService.getUpdateRunDetails(unknownId);
    expect(unknown?.status).toBe('unknown');
    expect(unknown?.exitCode).toBeNull();
  });

  it('reads bounded log tails and handles empty logs for admitted runs', async () => {
    const { systemUpdateService } = await import('./system-service');
    const runId = '44444444-4444-4444-8444-444444444444';
    await writeFile(
      join(logDir, `servermon_update_${runId}.json`),
      JSON.stringify({
        runId,
        timestamp: '2026-01-01T00:00:00.000Z',
        type: 'servermon',
        trigger: 'manual',
        status: 'running',
        pid: process.pid,
        exitCode: null,
        startedAt: new Date().toISOString(),
        managed: true,
        admissionState: 'admitted',
        wrapperIdentity: { pid: process.pid },
      })
    );

    const emptyLogs = await systemUpdateService.getUpdateRunLogs(runId, 64);
    expect(emptyLogs?.output).toBe('');
    expect(emptyLogs?.truncated).toBe(false);

    await writeFile(join(logDir, `servermon_update_${runId}.log`), '0123456789'.repeat(10));
    const bounded = await systemUpdateService.getUpdateRunLogs(runId, 15);
    expect(bounded?.truncated).toBe(true);
    expect(bounded?.output).toBe('567890123456789');
  });

  it('preserves in-flight runs while pruning terminal runs and sidecars', async () => {
    const { systemUpdateService } = await import('./system-service');
    const internal = systemUpdateService as unknown as {
      pruneOldRuns: (dir: string) => Promise<void>;
    };

    const runningId = '55555555-5555-4555-8555-555555555555';
    await writeFile(
      join(logDir, `servermon_update_${runningId}.json`),
      JSON.stringify({
        runId: runningId,
        status: 'running',
        startedAt: '2020-01-01T00:00:00.000Z',
      })
    );

    for (let i = 1; i <= 52; i++) {
      await writeFile(
        join(logDir, `servermon_update_${i}.json`),
        JSON.stringify({
          runId: String(i),
          status: 'completed',
          startedAt: `2025-01-01T00:00:${String(i).padStart(2, '0')}.000Z`,
        })
      );
      await writeFile(join(logDir, `servermon_update_${i}.log`), 'ok\n');
    }

    await internal.pruneOldRuns(logDir);
    expect(existsSync(join(logDir, `servermon_update_${runningId}.json`))).toBe(true);
  });

  it.skipIf(!hasFlock())(
    'runs scripts/run-managed-update.sh with real flock and writes admission and outcome',
    async () => {
      const runId = '66666666-6666-4666-8666-666666666666';
      const wrapper = join(process.cwd(), 'scripts', 'run-managed-update.sh');
      execFileSync('bash', [wrapper, logDir, runId, '--', 'bash', '-c', 'echo hello; exit 0']);

      const admission = JSON.parse(
        await readFile(join(logDir, `servermon_update_${runId}.admission.json`), 'utf-8')
      ) as { admitted: boolean; wrapperIdentity: { pid: number } };
      const outcome = JSON.parse(
        await readFile(join(logDir, `servermon_update_${runId}.outcome.json`), 'utf-8')
      ) as { status: string; exitCode: number };

      expect(admission.admitted).toBe(true);
      expect(admission.wrapperIdentity.pid).toBeGreaterThan(0);
      expect(outcome.status).toBe('completed');
      expect(outcome.exitCode).toBe(0);
    }
  );
});
