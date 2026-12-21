/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const {
  mockExistsSync,
  mockReaddirSync,
  mockStatSync,
  mockReadFileSync,
  mockDiscoverHomeDirs,
  mockDetectGitInfo,
  mockExecFilePromise,
  mockReadFileTailSync,
  mockReadFileHeadAndTailSync,
} = vi.hoisted(() => ({
  mockExistsSync: vi.fn(),
  mockReaddirSync: vi.fn(),
  mockStatSync: vi.fn(),
  mockReadFileSync: vi.fn(),
  mockDiscoverHomeDirs: vi.fn(),
  mockDetectGitInfo: vi.fn(),
  mockExecFilePromise: vi.fn(),
  mockReadFileTailSync: vi.fn(),
  mockReadFileHeadAndTailSync: vi.fn(),
}));

vi.mock('fs', () => ({
  existsSync: mockExistsSync,
  readdirSync: mockReaddirSync,
  statSync: mockStatSync,
  readFileSync: mockReadFileSync,
}));

vi.mock('../process-utils', () => ({
  discoverHomeDirs: mockDiscoverHomeDirs,
  detectGitInfo: mockDetectGitInfo,
  execFilePromise: mockExecFilePromise,
  getHostnameCached: () => 'localhost',
  readFileTailSync: mockReadFileTailSync,
  readFileHeadAndTailSync: mockReadFileHeadAndTailSync,
}));

import { GeminiCLIAdapter } from './gemini-cli';
import type { GeminiMessage } from '@/modules/ai-agents/types';

const TIMESTAMP_START = '2024-04-20T10:00:00.000Z';
const TIMESTAMP_UPDATE = '2024-04-20T10:05:00.000Z';

function makeSessionJson(
  sessionId: string,
  projectHash: string,
  messages: Partial<GeminiMessage>[] = []
) {
  return JSON.stringify({
    sessionId,
    projectHash,
    startTime: TIMESTAMP_START,
    lastUpdated: TIMESTAMP_UPDATE,
    messages: messages as GeminiMessage[],
  });
}

describe('GeminiCLIAdapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDetectGitInfo.mockResolvedValue({});
    mockExecFilePromise.mockResolvedValue({ stdout: '' });
    mockReadFileTailSync.mockImplementation((p: string) => mockReadFileSync(p, 'utf8'));
    mockReadFileHeadAndTailSync.mockImplementation((p: string) => mockReadFileSync(p, 'utf8'));
  });

  describe('detect()', () => {
    it('returns empty array when no home directories found', async () => {
      mockDiscoverHomeDirs.mockReturnValue([]);
      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();
      expect(sessions).toEqual([]);
    });

    it('returns empty array when .gemini/tmp dir does not exist', async () => {
      mockDiscoverHomeDirs.mockReturnValue([{ username: 'root', homeDir: '/root' }]);
      mockExistsSync.mockImplementation((p: string) => {
        if (p === '/root/.gemini/tmp') return false;
        return true;
      });

      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();
      expect(sessions).toEqual([]);
    });

    it('builds sessions from project folders with session JSON files', async () => {
      const now = Date.now();
      mockDiscoverHomeDirs.mockReturnValue([{ username: 'root', homeDir: '/root' }]);
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockImplementation((p: string) => {
        if (p === '/root/.gemini/tmp') return ['servermon'];
        if (p === '/root/.gemini/tmp/servermon/chats') return ['session-123.json'];
        return [];
      });
      mockStatSync.mockImplementation((p: string) => ({
        isDirectory: () => !p.endsWith('.json'),
        mtime: { getTime: () => now },
      }));

      const projectsJson = JSON.stringify({
        projects: {
          '/root/repos/ServerMon': 'servermon',
        },
      });

      const sessionJson = makeSessionJson('123', 'hash', [
        { type: 'user', content: [{ text: 'hi' }], timestamp: TIMESTAMP_START },
        { type: 'gemini', content: 'hello', timestamp: TIMESTAMP_UPDATE, model: 'gemini-pro' },
      ]);

      mockReadFileSync.mockImplementation((p: string) => {
        if (p === '/root/.gemini/projects.json') return projectsJson;
        if (p.includes('session-123.json')) return sessionJson;
        return '[]';
      });

      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();

      expect(sessions).toHaveLength(1);
      expect(sessions[0].id).toBe('gemini-cli-root-123');
      expect(sessions[0].agent.type).toBe('gemini-cli');
      expect(sessions[0].agent.model).toBe('gemini-pro');
      expect(sessions[0].conversation).toHaveLength(2);
      expect(sessions[0].conversation[0].role).toBe('user');
      expect(sessions[0].conversation[1].role).toBe('assistant');
      expect(sessions[0].environment.workingDirectory).toBe('/root/repos/ServerMon');
    });

    it('detects tool calls and populates timeline and commands', async () => {
      mockDiscoverHomeDirs.mockReturnValue([{ username: 'root', homeDir: '/root' }]);
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockImplementation((p: string) => {
        if (p === '/root/.gemini/tmp') return ['servermon'];
        if (p === '/root/.gemini/tmp/servermon/chats') return ['session-tool.json'];
        return [];
      });
      mockStatSync.mockImplementation(() => ({
        isDirectory: () => true,
        mtime: { getTime: () => Date.now() },
      }));

      const sessionJson = makeSessionJson('tool-id', 'hash', [
        {
          type: 'gemini',
          content: '',
          toolCalls: [
            {
              id: 'tc1',
              name: 'run_shell_command',
              args: { command: 'ls -la', description: 'Listing files' },
            },
            {
              id: 'tc2',
              name: 'write_file',
              args: { file_path: 'test.txt', content: 'hello' },
            },
          ],
        },
      ]);

      mockReadFileSync.mockImplementation((p: string) => {
        if (p.includes('projects.json')) return '{}';
        if (p.includes('session-tool.json')) return sessionJson;
        return '[]';
      });

      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();

      expect(sessions).toHaveLength(1);
      expect(sessions[0].timeline).toHaveLength(2);
      expect(sessions[0].timeline[0].action).toBe('Tool: run_shell_command');
      expect(sessions[0].commandsExecuted).toContain('ls -la');
      expect(sessions[0].filesModified).toContain('test.txt');
    });

    it('populates logs from logs.json', async () => {
      mockDiscoverHomeDirs.mockReturnValue([{ username: 'root', homeDir: '/root' }]);
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockImplementation((p: string) => {
        if (p === '/root/.gemini/tmp') return ['servermon'];
        if (p === '/root/.gemini/tmp/servermon/chats') return ['session-logs.json'];
        return [];
      });
      mockStatSync.mockImplementation(() => ({
        isDirectory: () => true,
        mtime: { getTime: () => Date.now() },
      }));

      const sessionJson = makeSessionJson('logs-id', 'hash', [{ type: 'user', content: 'test' }]);
      const logsJson = JSON.stringify([
        { sessionId: 'logs-id', type: 'user', message: 'test', timestamp: TIMESTAMP_START },
        { sessionId: 'other-id', type: 'user', message: 'other', timestamp: TIMESTAMP_START },
      ]);

      mockReadFileSync.mockImplementation((p: string) => {
        if (p.includes('projects.json')) return '{}';
        if (p.includes('session-logs.json')) return sessionJson;
        if (p.includes('logs.json')) return logsJson;
        return '[]';
      });

      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();

      expect(sessions[0].logs).toHaveLength(1);
      expect(sessions[0].logs[0]).toContain('test');
      expect(sessions[0].logs[0]).not.toContain('other');
    });

    it('supports .jsonl files with incremental updates', async () => {
      mockDiscoverHomeDirs.mockReturnValue([{ username: 'root', homeDir: '/root' }]);
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockImplementation((p: string) => {
        if (p === '/root/.gemini/tmp') return ['servermon'];
        if (p === '/root/.gemini/tmp/servermon/chats') return ['session-123.jsonl'];
        return [];
      });
      mockStatSync.mockImplementation(() => ({
        isDirectory: () => true,
        mtime: { getTime: () => Date.now() },
      }));

      const jsonlContent = [
        JSON.stringify({ sessionId: '123', startTime: TIMESTAMP_START }),
        JSON.stringify({ id: 'm1', type: 'user', content: 'hello', timestamp: TIMESTAMP_START }),
        JSON.stringify({ $set: { lastUpdated: TIMESTAMP_UPDATE } }),
      ].join('\n');

      mockReadFileSync.mockImplementation((p: string) => {
        if (p.includes('projects.json')) return '{}';
        if (p.endsWith('.jsonl')) return jsonlContent;
        return '[]';
      });

      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();

      expect(sessions).toHaveLength(1);
      expect(sessions[0].id).toBe('gemini-cli-root-123');
      expect(sessions[0].lifecycle.lastActivity).toBe(TIMESTAMP_UPDATE);
      expect(sessions[0].conversation).toHaveLength(1);
    });

    it('bounded-reads session files so large histories cannot block snapshots', async () => {
      mockDiscoverHomeDirs.mockReturnValue([{ username: 'root', homeDir: '/root' }]);
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockImplementation((p: string) => {
        if (p === '/root/.gemini/tmp') return ['servermon'];
        if (p === '/root/.gemini/tmp/servermon/chats') return ['session-large.jsonl'];
        return [];
      });
      mockStatSync.mockImplementation(() => ({
        isDirectory: () => true,
        mtime: { getTime: () => Date.now() },
      }));

      const jsonlContent = [
        JSON.stringify({ sessionId: 'large', startTime: TIMESTAMP_START }),
        JSON.stringify({ id: 'm1', type: 'user', content: 'bounded', timestamp: TIMESTAMP_START }),
      ].join('\n');
      mockReadFileSync.mockImplementation((p: string) => {
        if (p.includes('projects.json')) return '{}';
        if (p.includes('logs.json')) return '[]';
        return 'unexpected full read';
      });
      mockReadFileHeadAndTailSync.mockReturnValue(jsonlContent);

      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();

      expect(sessions).toHaveLength(1);
      expect(mockReadFileHeadAndTailSync).toHaveBeenCalledWith(
        '/root/.gemini/tmp/servermon/chats/session-large.jsonl',
        256 * 1024
      );
      expect(mockReadFileSync).not.toHaveBeenCalledWith(
        '/root/.gemini/tmp/servermon/chats/session-large.jsonl',
        'utf8'
      );
    });

    it('preserves session metadata when parsing large JSONL tails', async () => {
      mockDiscoverHomeDirs.mockReturnValue([{ username: 'root', homeDir: '/root' }]);
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockImplementation((p: string) => {
        if (p === '/root/.gemini/tmp') return ['servermon'];
        if (p === '/root/.gemini/tmp/servermon/chats') return ['session-large.jsonl'];
        return [];
      });
      mockStatSync.mockImplementation(() => ({
        isDirectory: () => true,
        mtime: { getTime: () => Date.now() },
      }));
      mockReadFileSync.mockImplementation((p: string) => {
        if (p.includes('projects.json')) {
          return JSON.stringify({ projects: { '/root/repos/ServerMon': 'servermon' } });
        }
        if (p.includes('logs.json')) return '[]';
        return 'unexpected full read';
      });
      mockReadFileHeadAndTailSync.mockReturnValue(
        [
          JSON.stringify({
            sessionId: 'large-session',
            startTime: TIMESTAMP_START,
            lastUpdated: TIMESTAMP_START,
          }),
          JSON.stringify({
            id: 'm1',
            type: 'user',
            content: 'recent',
            timestamp: TIMESTAMP_UPDATE,
          }),
          JSON.stringify({ $set: { lastUpdated: TIMESTAMP_UPDATE } }),
        ].join('\n')
      );

      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();

      expect(sessions).toHaveLength(1);
      expect(sessions[0].id).toBe('gemini-cli-root-large-session');
      expect(sessions[0].lifecycle.startTime).toBe(TIMESTAMP_START);
      expect(sessions[0].lifecycle.lastActivity).toBe(TIMESTAMP_UPDATE);
      expect(sessions[0].lifecycle.durationSeconds).toBe(300);
    });

    it('looks up active PID for projectPath via execFilePromise without shell execution', async () => {
      const recentIso = new Date().toISOString();
      const projectPath = '/home/user1/$(whoami)';
      mockDiscoverHomeDirs.mockReturnValue([{ username: 'user1', homeDir: '/home/user1' }]);
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockImplementation((p: string) => {
        if (p === '/home/user1/.gemini/tmp') return ['proj'];
        if (p === '/home/user1/.gemini/tmp/proj/chats') return ['session-active.json'];
        return [];
      });
      mockStatSync.mockImplementation((p: string) => ({
        isDirectory: () => !p.endsWith('.json'),
        mtime: { getTime: () => Date.now() },
      }));
      mockReadFileSync.mockImplementation((p: string) => {
        if (p === '/home/user1/.gemini/projects.json') {
          return JSON.stringify({ projects: { [projectPath]: 'proj' } });
        }
        if (p.includes('session-active.json')) {
          return JSON.stringify({
            sessionId: 'active-1',
            projectHash: 'hash',
            startTime: recentIso,
            lastUpdated: recentIso,
            messages: [{ type: 'user', content: 'hi', timestamp: recentIso }],
          });
        }
        return '[]';
      });
      mockExecFilePromise.mockImplementation(async (cmd: string, args: string[]) => {
        if (cmd === 'pgrep' && args[0] === '-f' && args[1] === 'gemini') {
          return { stdout: 'not-a-pid\n0\n-5\n12345;whoami\n4242\n9999\n' };
        }
        if (cmd === 'readlink' && args[0] === '/proc/4242/cwd') {
          return { stdout: '/other/path\n' };
        }
        if (cmd === 'readlink' && args[0] === '/proc/9999/cwd') {
          return { stdout: `${projectPath}\n` };
        }
        return { stdout: '' };
      });

      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();

      expect(sessions).toHaveLength(1);
      expect(sessions[0].owner.pid).toBe(9999);
      expect(mockExecFilePromise).toHaveBeenCalledWith('pgrep', ['-f', 'gemini']);
      expect(mockExecFilePromise).toHaveBeenCalledWith('readlink', ['/proc/4242/cwd']);
      expect(mockExecFilePromise).toHaveBeenCalledWith('readlink', ['/proc/9999/cwd']);
      expect(mockExecFilePromise).not.toHaveBeenCalledWith('readlink', ['/proc/0/cwd']);
      expect(mockExecFilePromise).not.toHaveBeenCalledWith('readlink', ['/proc/-5/cwd']);
      expect(mockExecFilePromise).not.toHaveBeenCalledWith('readlink', ['/proc/12345;whoami/cwd']);
    });

    it('falls back to ps aux via execFilePromise when active session has no projectPath', async () => {
      const recentIso = new Date().toISOString();
      mockDiscoverHomeDirs.mockReturnValue([{ username: 'user1', homeDir: '/home/user1' }]);
      mockExistsSync.mockReturnValue(true);
      mockReaddirSync.mockImplementation((p: string) => {
        if (p === '/home/user1/.gemini/tmp') return ['proj'];
        if (p === '/home/user1/.gemini/tmp/proj/chats') return ['session-active.json'];
        return [];
      });
      mockStatSync.mockImplementation((p: string) => ({
        isDirectory: () => !p.endsWith('.json'),
        mtime: { getTime: () => Date.now() },
      }));
      mockReadFileSync.mockImplementation((p: string) => {
        if (p.includes('projects.json')) return '{}';
        if (p.includes('session-active.json')) {
          return JSON.stringify({
            sessionId: 'active-2',
            projectHash: 'hash',
            startTime: recentIso,
            lastUpdated: recentIso,
            messages: [{ type: 'user', content: 'hi', timestamp: recentIso }],
          });
        }
        return '[]';
      });
      mockExecFilePromise.mockResolvedValue({
        stdout: [
          'USER PID %CPU %MEM COMMAND',
          'user1 100 0.0 0.1 /usr/bin/bash',
          'user1 7331 1.2 0.5 node /usr/bin/gemini',
        ].join('\n'),
      });

      const adapter = new GeminiCLIAdapter();
      const sessions = await adapter.detect();

      expect(sessions).toHaveLength(1);
      expect(sessions[0].owner.pid).toBe(7331);
      expect(mockExecFilePromise).toHaveBeenCalledWith('ps', ['aux']);
    });
  });
});
