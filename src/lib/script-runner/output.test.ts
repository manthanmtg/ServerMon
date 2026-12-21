// @vitest-environment node
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OutputEntry } from '@/modules/script-runner/types';
import { captureOutput, readOutput } from './output';

interface FakeChild {
  child: ChildProcess;
  emitter: EventEmitter;
  stdout: PassThrough | null;
  stderr: PassThrough | null;
}

function createFakeChild(options?: { withStdout?: boolean; withStderr?: boolean }): FakeChild {
  const emitter = new EventEmitter();
  const stdout = options?.withStdout === false ? null : new PassThrough();
  const stderr = options?.withStderr === false ? null : new PassThrough();
  const child = Object.assign(emitter, { stdout, stderr }) as unknown as ChildProcess;
  return { child, emitter, stdout, stderr };
}

function parseLines(content: string): OutputEntry[] {
  return content
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as OutputEntry);
}

describe('captureOutput', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'servermon-output-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('captures stdout and stderr entries with owner-only permissions', async () => {
    const filePath = join(dir, 'run.ndjson');
    const { child, emitter, stdout, stderr } = createFakeChild();

    const capturePromise = captureOutput(child, filePath);
    stdout?.end('hello stdout\n');
    stderr?.end('hello stderr\n');
    emitter.emit('close', 0, null);

    const result = await capturePromise;
    expect(result).toEqual({ code: 0, signal: null, error: undefined, truncated: false });

    const mode = (await stat(filePath)).mode & 0o777;
    expect(mode).toBe(0o600);

    const entries = parseLines(await readFile(filePath, 'utf8'));
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => ({ stream: entry.stream, text: entry.text }))).toEqual(
      expect.arrayContaining([
        { stream: 'stdout', text: 'hello stdout\n' },
        { stream: 'stderr', text: 'hello stderr\n' },
      ])
    );
    for (const entry of entries) {
      expect(Number.isNaN(Date.parse(entry.time))).toBe(false);
    }
  });

  it('handles null stdout and stderr streams cleanly', async () => {
    const filePath = join(dir, 'null-streams.ndjson');
    const { child, emitter } = createFakeChild({ withStdout: false, withStderr: false });

    const capturePromise = captureOutput(child, filePath);
    emitter.emit('close', 7, 'SIGTERM');

    await expect(capturePromise).resolves.toEqual({
      code: 7,
      signal: 'SIGTERM',
      error: undefined,
      truncated: false,
    });
    expect(await readFile(filePath, 'utf8')).toBe('');
  });

  it('reassembles multi-byte UTF-8 characters split across chunks', async () => {
    const filePath = join(dir, 'utf8.ndjson');
    const { child, emitter, stdout, stderr } = createFakeChild();
    const rocket = Buffer.from('🚀', 'utf8');

    const capturePromise = captureOutput(child, filePath);
    stdout?.write(rocket.subarray(0, 2));
    stdout?.end(rocket.subarray(2));
    stderr?.end();
    emitter.emit('close', 0, null);

    const result = await capturePromise;
    expect(result.truncated).toBe(false);

    const entries = parseLines(await readFile(filePath, 'utf8'));
    expect(entries.map((entry) => entry.text).join('')).toBe('🚀');
  });

  it('splits large text without breaking UTF-16 surrogate pairs at chunk boundaries', async () => {
    const filePath = join(dir, 'surrogate.ndjson');
    const { child, emitter, stdout, stderr } = createFakeChild();
    // Place the high surrogate at index 4095 so a naive 4096-code-unit slice would split it.
    const payload = `${'a'.repeat(4095)}😀tail`;

    const capturePromise = captureOutput(child, filePath);
    stdout?.end(payload);
    stderr?.end();
    emitter.emit('close', 0, null);

    const result = await capturePromise;
    expect(result.truncated).toBe(false);

    const entries = parseLines(await readFile(filePath, 'utf8'));
    expect(entries.length).toBe(2);
    expect(entries[0].text.endsWith('😀')).toBe(true);
    expect(entries[1].text).toBe('tail');
    expect(entries.map((entry) => entry.text).join('')).toBe(payload);
  });

  it('truncates cleanly when output exceeds the byte limit', async () => {
    const filePath = join(dir, 'limit.ndjson');
    const emitter = new EventEmitter();
    const first = 'first-line\n';
    const firstLineBytes = Buffer.byteLength(
      JSON.stringify({ time: new Date().toISOString(), stream: 'stdout', text: first }) + '\n'
    );
    const stdout = Readable.from([first, 'second-line-that-overflows\n']);
    const stderr = new PassThrough();
    const child = Object.assign(emitter, { stdout, stderr }) as unknown as ChildProcess;

    const capturePromise = captureOutput(child, filePath, firstLineBytes);
    stderr.end();
    emitter.emit('close', 0, null);

    const result = await capturePromise;
    expect(result.truncated).toBe(true);

    const entries = parseLines(await readFile(filePath, 'utf8'));
    expect(entries).toHaveLength(1);
    expect(entries[0].text).toBe(first);
  });

  it('marks output truncated without throwing when the output file cannot be opened', async () => {
    const missingDirPath = join(dir, 'missing-dir', 'run.ndjson');
    const { child, emitter, stdout, stderr } = createFakeChild();

    const capturePromise = captureOutput(child, missingDirPath);
    stdout?.end('ignored data\n');
    stderr?.end();
    emitter.emit('close', 1, null);

    await expect(capturePromise).resolves.toEqual({
      code: 1,
      signal: null,
      error: undefined,
      truncated: true,
    });
  });

  it('captures child process error message alongside exit metadata', async () => {
    const filePath = join(dir, 'error.ndjson');
    const { child, emitter, stdout, stderr } = createFakeChild();

    const capturePromise = captureOutput(child, filePath);
    emitter.emit('error', new Error('spawn ENOENT'));
    stdout?.end();
    stderr?.end();
    emitter.emit('close', null, null);

    await expect(capturePromise).resolves.toEqual({
      code: null,
      signal: null,
      error: 'spawn ENOENT',
      truncated: false,
    });
  });

  it('marks output truncated when a readable stream emits an error', async () => {
    const filePath = join(dir, 'stream-error.ndjson');
    const emitter = new EventEmitter();
    const stdout = new Readable({
      read() {
        this.destroy(new Error('stream broken'));
      },
    });
    const stderr = new PassThrough();
    const child = Object.assign(emitter, { stdout, stderr }) as unknown as ChildProcess;

    const capturePromise = captureOutput(child, filePath);
    stderr.end();
    emitter.emit('close', 0, null);

    const result = await capturePromise;
    expect(result.truncated).toBe(true);
    expect(result.code).toBe(0);
  });
});

describe('readOutput', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'servermon-read-output-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('returns an empty result with unchanged cursor when the file does not exist', async () => {
    const result = await readOutput(join(dir, 'missing.ndjson'), 42);
    expect(result).toEqual({ entries: [], cursor: 42, more: false });
  });

  it('rethrows non-ENOENT errors when opening the output file fails', async () => {
    const regularFile = join(dir, 'not-a-directory');
    await writeFile(regularFile, 'x', 'utf8');

    await expect(readOutput(join(regularFile, 'child.ndjson'), 0)).rejects.toMatchObject({
      code: 'ENOTDIR',
    });
  });

  it('reads complete lines and leaves incomplete trailing lines for the next poll', async () => {
    const filePath = join(dir, 'partial.ndjson');
    const first: OutputEntry = { time: '2026-12-21T00:00:00.000Z', stream: 'stdout', text: 'ok' };
    const firstLine = `${JSON.stringify(first)}\n`;
    const partialLine = '{"time":"2026-12-21T00:00:01.000Z","stream":"stdout","te';
    await writeFile(filePath, firstLine + partialLine, 'utf8');

    const firstRead = await readOutput(filePath, 0);
    expect(firstRead).toEqual({
      entries: [first],
      cursor: Buffer.byteLength(firstLine),
      more: false,
    });

    const tail = 'xt":"done"}\n';
    await writeFile(filePath, firstLine + partialLine + tail, 'utf8');
    const secondRead = await readOutput(filePath, firstRead.cursor);
    expect(secondRead.entries).toEqual([
      { time: '2026-12-21T00:00:01.000Z', stream: 'stdout', text: 'done' },
    ]);
    expect(secondRead.more).toBe(false);
    expect(secondRead.cursor).toBe(Buffer.byteLength(firstLine + partialLine + tail));
  });

  it('paginates across files larger than one page without losing or duplicating entries', async () => {
    const filePath = join(dir, 'paged.ndjson');
    const expected: OutputEntry[] = Array.from({ length: 60 }, (_, index) => ({
      time: '2026-12-21T00:00:00.000Z',
      stream: index % 2 === 0 ? 'stdout' : 'stderr',
      text: `${index}:${'x'.repeat(4000)}`,
    }));
    await writeFile(filePath, expected.map((entry) => JSON.stringify(entry)).join('\n') + '\n');

    const collected: OutputEntry[] = [];
    let cursor = 0;
    let pages = 0;
    let more = true;

    while (more) {
      const page = await readOutput(filePath, cursor);
      collected.push(...page.entries);
      cursor = page.cursor;
      more = page.more;
      pages += 1;
      expect(pages).toBeLessThan(10);
    }

    expect(pages).toBeGreaterThan(1);
    expect(collected).toEqual(expected);

    const eof = await readOutput(filePath, cursor);
    expect(eof).toEqual({ entries: [], cursor, more: false });
  });
});
