import { open } from 'node:fs/promises';
import { z } from 'zod';
import { getAIRunnerLogFilePath, getAIRunnerLogSessionId } from '@/lib/ai-runner/logs';
import type { AIRunnerRunDTO } from '@/modules/ai-runner/types';
import { invalidCursor, readCursor } from './pagination';

const pageBytes = 64 * 1024;
const cursorShape = z.strictObject({
  source: z.string().min(1),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

function outputOffset(cursor: string | undefined, source: string) {
  if (!cursor) return 0;
  const parsed = readCursor(cursor, cursorShape);
  if (parsed.source !== source) throw invalidCursor();
  return parsed.offset;
}

function outputCursor(source: string, offset: number) {
  return Buffer.from(JSON.stringify({ source, offset })).toString('base64url');
}

// Keep an incomplete UTF-8 character for the next read instead of splitting it across pages.
function completeLength(bytes: Buffer) {
  let start = bytes.length - 1;
  while (start >= 0 && bytes.length - start <= 4 && (bytes[start] & 0xc0) === 0x80) start--;
  if (start < 0 || bytes.length - start > 4) return bytes.length;
  const lead = bytes[start];
  const width =
    lead >= 0xf0 && lead <= 0xf4
      ? 4
      : lead >= 0xe0 && lead <= 0xef
        ? 3
        : lead >= 0xc2 && lead <= 0xdf
          ? 2
          : 1;
  return bytes.length - start < width ? start : bytes.length;
}

async function readFilePage(path: string, offset: number) {
  let file;
  try {
    file = await open(path, 'r');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const { size } = await file.stat();
    if (offset > size) throw invalidCursor();
    const buffer = Buffer.alloc(Math.min(size - offset, pageBytes));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
    return { bytes: buffer.subarray(0, bytesRead), more: offset + bytesRead < size };
  } finally {
    await file.close();
  }
}

export async function readAiRunOutput(
  run: AIRunnerRunDTO,
  stream: 'combined' | 'stdout' | 'stderr',
  cursor: string | undefined,
  legacyOutput: () => Promise<AIRunnerRunDTO | null>
) {
  const source = 'ai-run:' + run._id + ':' + stream;
  const offset = outputOffset(cursor, source);
  const path = { combined: run.combinedPath, stdout: run.stdoutPath, stderr: run.stderrPath }[
    stream
  ];
  let page = path ? await readFilePage(path, offset) : null;
  if (!page && !path) {
    const legacy = await legacyOutput();
    const text = stream === 'combined' ? legacy?.rawOutput : legacy?.[stream];
    const buffer = Buffer.from(text ?? '', 'utf8');
    if (offset > buffer.length) throw invalidCursor();
    page = {
      bytes: buffer.subarray(offset, offset + pageBytes),
      more: offset + pageBytes < buffer.length,
    };
  }
  const active = ['queued', 'running', 'retrying'].includes(run.status);
  const bytes = page?.bytes ?? Buffer.alloc(0);
  const length = page?.more || active ? completeLength(bytes) : bytes.length;
  const resumeCursor = outputCursor(source, offset + length);
  return {
    data: {
      id: run._id,
      stream,
      status: run.status,
      lastError: run.lastError,
      text: bytes.toString('utf8', 0, length),
      resumeCursor,
    },
    nextCursor: page?.more ? resumeCursor : null,
  };
}

export async function readAiLogOutput(cursor: string | undefined) {
  const sessionId = getAIRunnerLogSessionId();
  const source = 'ai-logs:' + sessionId;
  const offset = outputOffset(cursor, source);
  const page = await readFilePage(getAIRunnerLogFilePath(), offset);
  const bytes = page?.bytes ?? Buffer.alloc(0);
  const length = completeLength(bytes);
  const resumeCursor = outputCursor(source, offset + length);
  return {
    data: { sessionId, text: bytes.toString('utf8', 0, length), resumeCursor },
    nextCursor: page?.more ? resumeCursor : null,
  };
}
