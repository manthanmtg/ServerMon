/** @vitest-environment node */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIRunnerRunDTO } from '@/modules/ai-runner/types';
import { readAiRunOutput } from './ai-runner-output';

describe('AI Runner output pagination', () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'servermon-ai-cli-output-'));
  });
  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('resumes artifact output across a UTF-8 page boundary and binds cursors to runs and streams', async () => {
    const file = join(folder, 'combined.log');
    const text = 'a'.repeat(64 * 1024 - 1) + '🙂tail';
    await writeFile(file, text);
    const run: AIRunnerRunDTO = {
      _id: 'run',
      agentProfileId: 'profile',
      promptContent: '',
      workingDirectory: folder,
      command: '',
      status: 'completed',
      stdout: '',
      stderr: '',
      rawOutput: '',
      queuedAt: new Date().toISOString(),
      triggeredBy: 'manual',
      combinedPath: file,
    };
    const legacy = vi.fn();
    const first = await readAiRunOutput(run, 'combined', undefined, legacy);
    expect(first.data.text).toBe('a'.repeat(64 * 1024 - 1));
    expect(first.nextCursor).toBe(first.data.resumeCursor);
    const second = await readAiRunOutput(run, 'combined', first.data.resumeCursor, legacy);
    expect(first.data.text + second.data.text).toBe(text);
    expect(second.nextCursor).toBeNull();
    expect(legacy).not.toHaveBeenCalled();
    await expect(
      readAiRunOutput(run, 'stdout', first.data.resumeCursor, legacy)
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await expect(
      readAiRunOutput({ ...run, _id: 'other' }, 'combined', first.data.resumeCursor, legacy)
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });
});
