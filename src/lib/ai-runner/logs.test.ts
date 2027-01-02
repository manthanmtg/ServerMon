/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('node:fs/promises', () => {
  const m = {
    appendFile: vi.fn(),
    readdir: vi.fn(),
    readFile: vi.fn(),
    rm: vi.fn(),
    stat: vi.fn(),
    writeFile: vi.fn(),
  };
  return {
    ...m,
    default: m,
  };
});

vi.mock('node:crypto', () => {
  const m = {
    randomUUID: vi.fn(),
  };
  return {
    ...m,
    default: m,
  };
});

import {
  getAIRunnerLogSessionId,
  getAIRunnerLogFilePath,
  writeAIRunnerLogEntry,
  parseAIRunnerLogLine,
  readAIRunnerLogEntries,
  readAIRunnerLogSlice,
  resetAIRunnerLogSession,
  getAIRunnerLogSize,
} from './logs';
import { appendFile, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

describe('ai-runner/logs', () => {
  const originalEnv = process.env;
  const testSessionId = '00000000-0000-4000-8000-000000000001';
  const entryId = '00000000-0000-4000-8000-000000000002';
  const newSessionId = '00000000-0000-4000-8000-000000000003';

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.AI_RUNNER_LOG_PATH;
    delete process.env.AI_RUNNER_LOG_SESSION_ID;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('getAIRunnerLogSessionId', () => {
    it('should generate a new session ID if none exists', () => {
      vi.mocked(randomUUID).mockReturnValue(testSessionId);
      const sessionId = getAIRunnerLogSessionId();
      expect(sessionId).toBe(testSessionId);
      expect(process.env.AI_RUNNER_LOG_SESSION_ID).toBe(testSessionId);
    });

    it('should return existing session ID if it exists', () => {
      process.env.AI_RUNNER_LOG_SESSION_ID = 'existing-session-id';
      const sessionId = getAIRunnerLogSessionId();
      expect(sessionId).toBe('existing-session-id');
      expect(randomUUID).not.toHaveBeenCalled();
    });
  });

  describe('getAIRunnerLogFilePath', () => {
    it('should generate a new file path if none exists', () => {
      vi.mocked(randomUUID).mockReturnValue(testSessionId);
      const filePath = getAIRunnerLogFilePath();
      expect(filePath).toContain(`servermon-ai-runner-${testSessionId}.ndjson`);
      expect(process.env.AI_RUNNER_LOG_PATH).toBe(filePath);
    });

    it('should return existing file path if it exists', () => {
      process.env.AI_RUNNER_LOG_PATH = '/tmp/existing-log.ndjson';
      const filePath = getAIRunnerLogFilePath();
      expect(filePath).toBe('/tmp/existing-log.ndjson');
    });
  });

  describe('writeAIRunnerLogEntry', () => {
    it('should append a log entry to the file', async () => {
      vi.mocked(randomUUID).mockReturnValue(entryId);
      process.env.AI_RUNNER_LOG_SESSION_ID = 'session-id';
      process.env.AI_RUNNER_LOG_PATH = '/tmp/log.ndjson';

      const input = {
        level: 'info' as const,
        component: 'test',
        event: 'test-event',
        message: 'test-message',
        data: { key: 'value' },
      };

      await writeAIRunnerLogEntry(input);

      expect(appendFile).toHaveBeenCalledWith(
        '/tmp/log.ndjson',
        expect.stringContaining('"message":"test-message"'),
        'utf8'
      );
      expect(appendFile).toHaveBeenCalledWith(
        '/tmp/log.ndjson',
        expect.stringContaining(`"id":"${entryId}"`),
        'utf8'
      );
    });

    it('should not throw if appendFile fails', async () => {
      vi.mocked(appendFile).mockRejectedValue(new Error('disk full'));
      await expect(
        writeAIRunnerLogEntry({
          level: 'info',
          component: 'test',
          event: 'test-event',
          message: 'test-message',
        })
      ).resolves.not.toThrow();
    });
  });

  describe('parseAIRunnerLogLine', () => {
    it('should parse a valid JSON line', () => {
      const entry = {
        id: '1',
        timestamp: '2024-01-01T00:00:00Z',
        level: 'info',
        component: 'test',
        event: 'test-event',
        message: 'test-message',
        sessionId: 'session-1',
        pid: 123,
        data: { foo: 'bar' },
      };
      const result = parseAIRunnerLogLine(JSON.stringify(entry));
      expect(result).toEqual(entry);
    });

    it('should return null for invalid JSON', () => {
      expect(parseAIRunnerLogLine('invalid')).toBeNull();
    });

    it('should return null for missing required fields', () => {
      expect(parseAIRunnerLogLine(JSON.stringify({ id: '1' }))).toBeNull();
    });

    it('should return null for empty line', () => {
      expect(parseAIRunnerLogLine('  ')).toBeNull();
    });

    it('should return null for non-object JSON payloads', () => {
      expect(parseAIRunnerLogLine('null')).toBeNull();
      expect(parseAIRunnerLogLine('[]')).toBeNull();
      expect(parseAIRunnerLogLine('"text"')).toBeNull();
      expect(parseAIRunnerLogLine('42')).toBeNull();
    });

    it('should return null for unknown or prototype-key log levels', () => {
      const base = {
        id: '1',
        timestamp: '2024-01-01T00:00:00Z',
        component: 'test',
        event: 'test-event',
        message: 'test-message',
        sessionId: 'session-1',
        pid: 123,
      };
      expect(parseAIRunnerLogLine(JSON.stringify({ ...base, level: 'fatal' }))).toBeNull();
      expect(parseAIRunnerLogLine(JSON.stringify({ ...base, level: 'toString' }))).toBeNull();
    });

    it('should drop non-record data fields while preserving valid entries', () => {
      const entry = {
        id: '1',
        timestamp: '2024-01-01T00:00:00Z',
        level: 'warn',
        component: 'test',
        event: 'test-event',
        message: 'test-message',
        sessionId: 'session-1',
        pid: 123,
        data: ['not', 'a', 'record'],
      };
      expect(parseAIRunnerLogLine(JSON.stringify(entry))).toEqual({
        ...entry,
        data: undefined,
      });
    });
  });

  describe('log entry validation boundaries', () => {
    const valid = {
      id: '1',
      timestamp: 'T',
      level: 'info',
      component: 'c',
      event: 'e',
      message: 'm',
      sessionId: 's',
      pid: 1,
    };

    it.each(['id', 'timestamp', 'component', 'event', 'message', 'sessionId'] as const)(
      'rejects a non-string %s',
      (field) => {
        expect(parseAIRunnerLogLine(JSON.stringify({ ...valid, [field]: 42 }))).toBeNull();
      }
    );

    it.each(['debug', 'info', 'warn', 'error'])('accepts the %s level', (level) => {
      expect(parseAIRunnerLogLine(JSON.stringify({ ...valid, level }))?.level).toBe(level);
    });

    it('rejects a non-finite numeric pid', () => {
      expect(
        parseAIRunnerLogLine(JSON.stringify(valid).replace('"pid":1', '"pid":1e999'))
      ).toBeNull();
    });

    it('rejects a string pid', () => {
      expect(parseAIRunnerLogLine(JSON.stringify({ ...valid, pid: '1' }))).toBeNull();
    });

    it('ignores extra fields while retaining object data', () => {
      expect(
        parseAIRunnerLogLine(JSON.stringify({ ...valid, data: { nested: true }, extra: 1 }))
      ).toEqual({ ...valid, data: { nested: true } });
    });
  });

  describe('readAIRunnerLogEntries', () => {
    it('should read and parse log entries', async () => {
      process.env.AI_RUNNER_LOG_PATH = '/tmp/log.ndjson';
      const entry1 = {
        id: '1',
        timestamp: 'T1',
        level: 'info',
        component: 'c',
        event: 'e',
        message: 'm1',
        sessionId: 's',
        pid: 1,
      };
      const entry2 = {
        id: '2',
        timestamp: 'T2',
        level: 'error',
        component: 'c',
        event: 'e',
        message: 'm2',
        sessionId: 's',
        pid: 1,
      };

      vi.mocked(readFile).mockResolvedValue(
        `${JSON.stringify(entry1)}\n${JSON.stringify(entry2)}\n`
      );

      const result = await readAIRunnerLogEntries();
      expect(result.entries).toHaveLength(2);
      expect(result.entries[0].message).toBe('m1');
      expect(result.entries[1].message).toBe('m2');
    });

    it('should return empty entries if file read fails', async () => {
      vi.mocked(readFile).mockRejectedValue(new Error('not found'));
      const result = await readAIRunnerLogEntries();
      expect(result.entries).toEqual([]);
    });

    it('should respect the limit', async () => {
      const entry = (i: number) =>
        JSON.stringify({
          id: `${i}`,
          timestamp: 'T',
          level: 'info',
          component: 'c',
          event: 'e',
          message: `m${i}`,
          sessionId: 's',
          pid: 1,
        });
      vi.mocked(readFile).mockResolvedValue(`${entry(1)}\n${entry(2)}\n${entry(3)}\n`);

      const result = await readAIRunnerLogEntries(2);
      expect(result.entries).toHaveLength(2);
      expect(result.entries[0].message).toBe('m2');
      expect(result.entries[1].message).toBe('m3');
    });
  });

  describe('readAIRunnerLogSlice', () => {
    it('should read a slice of the file', async () => {
      process.env.AI_RUNNER_LOG_PATH = '/tmp/log.ndjson';
      vi.mocked(stat).mockResolvedValue({ size: 10 } as unknown as Awaited<
        ReturnType<typeof stat>
      >);
      vi.mocked(readFile).mockResolvedValue(
        Buffer.from('0123456789') as unknown as Awaited<ReturnType<typeof readFile>>
      );

      const result = await readAIRunnerLogSlice(5);
      expect(result.text).toBe('56789');
      expect(result.nextOffset).toBe(10);
    });

    it('should return empty if offset is beyond size', async () => {
      vi.mocked(stat).mockResolvedValue({ size: 100 } as unknown as Awaited<
        ReturnType<typeof stat>
      >);
      const result = await readAIRunnerLogSlice(150);
      expect(result.text).toBe('');
      expect(result.nextOffset).toBe(100);
    });

    it('should return empty if file read fails', async () => {
      vi.mocked(stat).mockRejectedValue(new Error('fail'));
      const result = await readAIRunnerLogSlice(0);
      expect(result.text).toBe('');
      expect(result.nextOffset).toBe(0);
    });
  });

  describe('resetAIRunnerLogSession', () => {
    it('should generate new session and cleanup old logs', async () => {
      vi.mocked(randomUUID).mockReturnValue(newSessionId);
      vi.mocked(readdir).mockResolvedValue([
        'servermon-ai-runner-old.ndjson',
        'other.txt',
      ] as unknown as Awaited<ReturnType<typeof readdir>>);

      const newPath = await resetAIRunnerLogSession();

      expect(process.env.AI_RUNNER_LOG_SESSION_ID).toBe(newSessionId);
      expect(newPath).toContain(`servermon-ai-runner-${newSessionId}.ndjson`);
      expect(rm).toHaveBeenCalledWith(
        expect.stringContaining('servermon-ai-runner-old.ndjson'),
        expect.anything()
      );
      expect(rm).not.toHaveBeenCalledWith(expect.stringContaining('other.txt'), expect.anything());
      expect(writeFile).toHaveBeenCalled();
      expect(appendFile).toHaveBeenCalled(); // Initial log entry
    });
  });

  describe('log resilience edge cases', () => {
    it('filters malformed lines before applying the entry limit', async () => {
      const entry = (id: string) =>
        JSON.stringify({
          id,
          timestamp: 'T',
          level: 'info',
          component: 'c',
          event: 'e',
          message: id,
          sessionId: 's',
          pid: 1,
        });
      vi.mocked(readFile).mockResolvedValue(`${entry('first')}\ninvalid\n${entry('last')}\n`);
      const result = await readAIRunnerLogEntries(1);
      expect(result.entries.map((item) => item.id)).toEqual(['last']);
    });

    it('keeps at least one entry for a nonpositive limit', async () => {
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify({
          id: 'last',
          timestamp: 'T',
          level: 'info',
          component: 'c',
          event: 'e',
          message: 'm',
          sessionId: 's',
          pid: 1,
        })
      );
      expect((await readAIRunnerLogEntries(0)).entries.map((item) => item.id)).toEqual(['last']);
    });

    it('clamps a negative slice offset to the start of the file', async () => {
      vi.mocked(stat).mockResolvedValue({ size: 3 } as unknown as Awaited<ReturnType<typeof stat>>);
      vi.mocked(readFile).mockResolvedValue(
        Buffer.from('abc') as unknown as Awaited<ReturnType<typeof readFile>>
      );
      expect(await readAIRunnerLogSlice(-5)).toEqual({ text: 'abc', nextOffset: 3 });
    });

    it('returns an empty slice when reading fails after stat succeeds', async () => {
      vi.mocked(stat).mockResolvedValue({ size: 3 } as unknown as Awaited<ReturnType<typeof stat>>);
      vi.mocked(readFile).mockRejectedValue(new Error('read failed'));
      expect(await readAIRunnerLogSlice(0)).toEqual({ text: '', nextOffset: 0 });
    });

    it('starts a new session even when old log cleanup fails', async () => {
      vi.mocked(randomUUID).mockReturnValue(newSessionId);
      vi.mocked(readdir).mockRejectedValue(new Error('cleanup failed'));
      vi.mocked(writeFile).mockResolvedValue(undefined);
      vi.mocked(appendFile).mockResolvedValue(undefined);
      const path = await resetAIRunnerLogSession();
      expect(writeFile).toHaveBeenCalledWith(path, '', 'utf8');
      expect(appendFile).toHaveBeenCalledWith(
        path,
        expect.stringContaining('session.started'),
        'utf8'
      );
    });
  });

  describe('additional log file boundaries', () => {
    it('returns the active path and session when the log cannot be read', async () => {
      process.env.AI_RUNNER_LOG_PATH = '/tmp/missing.ndjson';
      process.env.AI_RUNNER_LOG_SESSION_ID = 'active-session';
      vi.mocked(readFile).mockRejectedValue(new Error('missing'));

      expect(await readAIRunnerLogEntries()).toEqual({
        entries: [],
        filePath: '/tmp/missing.ndjson',
        sessionId: 'active-session',
      });
    });

    it('does not read the file when the slice offset equals its size', async () => {
      vi.mocked(stat).mockResolvedValue({ size: 3 } as unknown as Awaited<ReturnType<typeof stat>>);
      expect(await readAIRunnerLogSlice(3)).toEqual({ text: '', nextOffset: 3 });
      expect(readFile).not.toHaveBeenCalled();
    });

    it('returns byte offsets for multibyte log content', async () => {
      const content = Buffer.from('aéz');
      vi.mocked(stat).mockResolvedValue({ size: content.length } as unknown as Awaited<
        ReturnType<typeof stat>
      >);
      vi.mocked(readFile).mockResolvedValue(
        content as unknown as Awaited<ReturnType<typeof readFile>>
      );
      expect(await readAIRunnerLogSlice(1)).toEqual({ text: 'éz', nextOffset: 4 });
    });

    it('continues starting a session when removing an old log fails', async () => {
      vi.mocked(randomUUID).mockReturnValue(newSessionId);
      vi.mocked(readdir).mockResolvedValue(['servermon-ai-runner-old.ndjson'] as unknown as Awaited<
        ReturnType<typeof readdir>
      >);
      vi.mocked(rm).mockRejectedValue(new Error('permission denied'));
      vi.mocked(writeFile).mockResolvedValue(undefined);
      const path = await resetAIRunnerLogSession();
      expect(writeFile).toHaveBeenCalledWith(path, '', 'utf8');
      expect(appendFile).toHaveBeenCalledWith(
        path,
        expect.stringContaining('session.started'),
        'utf8'
      );
    });

    it('propagates failure to create a new session log', async () => {
      vi.mocked(randomUUID).mockReturnValue(newSessionId);
      vi.mocked(readdir).mockResolvedValue([]);
      vi.mocked(writeFile).mockRejectedValue(new Error('disk full'));
      await expect(resetAIRunnerLogSession()).rejects.toThrow('disk full');
      expect(appendFile).not.toHaveBeenCalled();
    });
  });

  describe('getAIRunnerLogSize', () => {
    it('should return file size', async () => {
      vi.mocked(stat).mockResolvedValue({ size: 1234 } as unknown as Awaited<
        ReturnType<typeof stat>
      >);
      const size = await getAIRunnerLogSize();
      expect(size).toBe(1234);
    });

    it('should return 0 if stat fails', async () => {
      vi.mocked(stat).mockRejectedValue(new Error('fail'));
      const size = await getAIRunnerLogSize();
      expect(size).toBe(0);
    });
  });
});
