import * as fs from 'fs';
import * as path from 'path';
import {
  execFilePromise,
  detectGitInfo,
  discoverHomeDirs,
  getHostnameCached,
} from '../process-utils';
import { createLogger } from '@/lib/logger';
import type {
  AgentAdapter,
  AgentSession,
  AgentType,
  ConversationEntry,
  ActionTimelineEntry,
} from '@/modules/ai-agents/types';

const log = createLogger('ai-agents:opencode');

// If a session was updated within this window, consider it active
const ACTIVE_THRESHOLD_MS = 120_000;

interface DbSession {
  id: string;
  slug: string;
  title: string;
  directory: string;
  time_created: number;
  time_updated: number;
}

interface DbMessageRow {
  time_created: number;
  part_data?: string | null;
  msg_data?: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDbSession(value: unknown): value is DbSession {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.slug === 'string' &&
    typeof value.title === 'string' &&
    typeof value.directory === 'string' &&
    typeof value.time_created === 'number' &&
    Number.isFinite(value.time_created) &&
    typeof value.time_updated === 'number' &&
    Number.isFinite(value.time_updated)
  );
}

function isDbMessageRow(value: unknown): value is DbMessageRow {
  return (
    isRecord(value) &&
    typeof value.time_created === 'number' &&
    Number.isFinite(value.time_created) &&
    (value.part_data === undefined ||
      value.part_data === null ||
      typeof value.part_data === 'string') &&
    (value.msg_data === undefined || value.msg_data === null || typeof value.msg_data === 'string')
  );
}

function parseRole(value: unknown): ConversationEntry['role'] {
  if (value === 'user' || value === 'assistant' || value === 'system') {
    return value;
  }
  return 'assistant';
}

function parseFiniteNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export class OpenCodeAdapter implements AgentAdapter {
  readonly agentType: AgentType = 'opencode';
  readonly displayName = 'OpenCode';

  async detect(): Promise<AgentSession[]> {
    const sessions: AgentSession[] = [];

    for (const { username, homeDir } of discoverHomeDirs()) {
      const dbPath = path.join(homeDir, '.local/share/opencode/opencode.db');
      try {
        if (!fs.existsSync(dbPath)) continue;

        const twentyFourHoursAgo = Date.now() - 24 * 60 * 60 * 1000;
        const sessionQuery = `SELECT id, slug, title, directory, time_created, time_updated FROM session WHERE time_updated > ${twentyFourHoursAgo} ORDER BY time_updated DESC LIMIT 50;`;
        const { stdout: sessionOut } = await execFilePromise('sqlite3', [
          '-json',
          dbPath,
          sessionQuery,
        ]);

        if (!sessionOut.trim()) continue;

        const parsedSessions: unknown = JSON.parse(sessionOut);
        const dbSessions = Array.isArray(parsedSessions) ? parsedSessions.filter(isDbSession) : [];

        for (const dbSes of dbSessions) {
          try {
            const session = await this.buildSession(dbSes, dbPath, username);
            if (session) sessions.push(session);
          } catch (err) {
            log.debug(`Failed to build session for ${username}:${dbSes.id}`, err);
          }
        }
      } catch (err) {
        log.debug(`OpenCode detection failed for user ${username}`, err);
      }
    }
    return sessions;
  }

  private async buildSession(
    dbSes: DbSession,
    dbPath: string,
    username: string
  ): Promise<AgentSession | null> {
    const gitInfo = await detectGitInfo(dbSes.directory);
    const detailData = await this.extractSessionDetail(dbSes.id, dbPath);
    const isActive = Date.now() - dbSes.time_updated < ACTIVE_THRESHOLD_MS;

    // Attempt to find PID if active
    let pid = 0;
    if (isActive && dbSes.directory) {
      try {
        const { stdout } = await execFilePromise('ps', ['aux']);
        const line = stdout
          .split('\n')
          .find((entry) => entry.includes('opencode') && entry.includes(dbSes.directory));
        if (line) {
          pid = parseInt(line.trim().split(/\s+/)[1], 10) || 0;
        }
      } catch {
        /* ignore */
      }
    }

    return {
      id: `opencode-${username}-${dbSes.id}`,
      agent: {
        type: 'opencode',
        displayName: 'OpenCode',
        model: detailData.model || 'big-pickle',
      },
      owner: {
        user: username,
        pid,
      },
      environment: {
        workingDirectory: dbSes.directory,
        repository: gitInfo.repository,
        gitBranch: gitInfo.branch,
        host: getHostnameCached(),
      },
      lifecycle: {
        startTime: new Date(dbSes.time_created).toISOString(),
        lastActivity: new Date(dbSes.time_updated).toISOString(),
        durationSeconds: Math.floor((dbSes.time_updated - dbSes.time_created) / 1000),
      },
      status: isActive ? 'running' : 'idle',
      currentActivity: dbSes.title || dbSes.slug || (isActive ? 'Active session' : 'Past session'),
      usage: detailData.usage,
      filesModified: detailData.filesModified,
      commandsExecuted: detailData.commandsExecuted,
      conversation: detailData.conversation,
      timeline: detailData.timeline,
      logs: detailData.logs,
    };
  }

  private async extractSessionDetail(
    sessionId: string,
    dbPath: string
  ): Promise<{
    conversation: ConversationEntry[];
    timeline: ActionTimelineEntry[];
    filesModified: string[];
    commandsExecuted: string[];
    usage: { inputTokens: number; outputTokens: number; totalTokens: number };
    logs: string[];
    model?: string;
  }> {
    const data: {
      conversation: ConversationEntry[];
      timeline: ActionTimelineEntry[];
      filesModified: string[];
      commandsExecuted: string[];
      usage: { inputTokens: number; outputTokens: number; totalTokens: number };
      logs: string[];
      model?: string;
    } = {
      conversation: [],
      timeline: [],
      filesModified: [],
      commandsExecuted: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      logs: [],
    };

    try {
      // Fetch messages and parts
      const msgQuery = `
                SELECT m.time_created, p.data as part_data, m.data as msg_data
                FROM message m 
                JOIN part p ON m.id = p.message_id 
                WHERE m.session_id = '${sessionId.replaceAll("'", "''")}' 
                ORDER BY m.time_created ASC;
            `;
      const { stdout: msgOut } = await execFilePromise('sqlite3', ['-json', dbPath, msgQuery]);

      if (msgOut.trim()) {
        const parsedRows: unknown = JSON.parse(msgOut);
        const rows = Array.isArray(parsedRows) ? parsedRows.filter(isDbMessageRow) : [];
        const conversation: ConversationEntry[] = [];
        const timeline: ActionTimelineEntry[] = [];
        const logs: string[] = [];
        const filesModified = new Set<string>();
        const commandsExecuted = new Set<string>();

        for (const row of rows) {
          let role: ConversationEntry['role'] = 'system';
          const timestamp = new Date(row.time_created).toISOString();

          if (row.msg_data) {
            try {
              const msgData: unknown = JSON.parse(row.msg_data);
              if (isRecord(msgData)) {
                role = parseRole(msgData.role);
                if (!data.model) {
                  if (typeof msgData.model === 'string') {
                    data.model = msgData.model;
                  } else if (isRecord(msgData.model) && typeof msgData.model.modelID === 'string') {
                    data.model = msgData.model.modelID;
                  }
                }
              }
            } catch {
              /* ignore */
            }
          }

          if (!row.part_data) continue;

          try {
            const partData: unknown = JSON.parse(row.part_data);
            if (!isRecord(partData)) continue;

            const partType = typeof partData.type === 'string' ? partData.type : undefined;

            // Add to logs
            if (partType) {
              logs.push(`[${timestamp}] ${partType}`);
            }

            if (partType === 'text' && typeof partData.text === 'string' && partData.text) {
              conversation.push({
                role,
                content: partData.text,
                timestamp,
              });
            } else if (partType === 'step-finish' && isRecord(partData.tokens)) {
              data.usage.inputTokens += parseFiniteNumber(partData.tokens.input);
              data.usage.outputTokens += parseFiniteNumber(partData.tokens.output);
            } else if (partType === 'tool') {
              const toolName =
                typeof partData.tool_name === 'string'
                  ? partData.tool_name
                  : typeof partData.name === 'string'
                    ? partData.name
                    : 'unknown';
              const toolInput = isRecord(partData.input) ? partData.input : {};

              timeline.push({
                timestamp,
                action: `Tool Call: ${toolName}`,
                detail: JSON.stringify(toolInput),
              });

              if (toolName === 'write_file' || toolName === 'edit_file') {
                if (typeof toolInput.path === 'string' && toolInput.path) {
                  filesModified.add(toolInput.path);
                }
              } else if (toolName === 'terminal' || toolName === 'shell') {
                if (typeof toolInput.command === 'string' && toolInput.command) {
                  commandsExecuted.add(toolInput.command);
                }
              }
            }
          } catch {
            /* ignore */
          }
        }
        data.conversation = conversation;
        data.timeline = timeline;
        data.logs = logs;
        data.filesModified = Array.from(filesModified);
        data.commandsExecuted = Array.from(commandsExecuted);
        data.usage.totalTokens = data.usage.inputTokens + data.usage.outputTokens;
      }
    } catch (err) {
      log.debug('Failed to extract OpenCode session detail', err);
    }

    return data;
  }
}
