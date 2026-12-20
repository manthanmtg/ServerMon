import { NextResponse } from 'next/server';
import si from 'systeminformation';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';

export const dynamic = 'force-dynamic';
const log = createLogger('api:processes');

const PROCESS_SORT_FIELDS = [
  'pid',
  'parentPid',
  'name',
  'command',
  'path',
  'user',
  'state',
  'cpu',
  'mem',
  'memRss',
  'started',
  'priority',
] as const;

type ProcessSortField = (typeof PROCESS_SORT_FIELDS)[number];

const killProcessSchema = z.object({
  pid: z.number().int().positive(),
  signal: z.string().optional(),
});

function parseSortField(raw: string | null): ProcessSortField {
  if (raw && (PROCESS_SORT_FIELDS as readonly string[]).includes(raw)) {
    return raw as ProcessSortField;
  }
  return 'cpu';
}

function parseLimit(raw: string | null): number {
  if (!raw) return 50;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return 50;
  return Math.min(Math.floor(parsed), 200);
}

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const limitParam = parseLimit(searchParams.get('limit'));
  const sortKey = parseSortField(searchParams.get('sort'));
  const search = (searchParams.get('search') || '').slice(0, 200);

  try {
    const [procs, cpuInfo, memInfo] = await Promise.all([
      si.processes(),
      si.currentLoad(),
      si.mem(),
    ]);

    const q = search.toLowerCase();
    const matchingProcesses = q
      ? procs.list.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.command || p.name).toLowerCase().includes(q) ||
            String(p.pid).includes(q) ||
            (p.user || 'system').toLowerCase().includes(q)
        )
      : procs.list;

    let list = matchingProcesses.map((p) => ({
      pid: p.pid,
      parentPid: p.parentPid,
      name: p.name,
      command: p.command || p.name,
      path: p.path || '',
      user: p.user || 'system',
      state: p.state || 'unknown',
      cpu: p.cpu,
      mem: p.mem,
      memRss: p.memRss,
      started: p.started || '',
      priority: p.priority,
    }));

    list.sort((a, b) => {
      const aVal = a[sortKey];
      const bVal = b[sortKey];
      if (typeof aVal === 'number' && typeof bVal === 'number') return bVal - aVal;
      return String(bVal).localeCompare(String(aVal));
    });

    list = list.slice(0, limitParam);

    const summary = {
      total: procs.all,
      running: procs.running,
      sleeping: procs.sleeping,
      blocked: procs.blocked,
      cpuLoad: cpuInfo.currentLoad,
      memTotal: memInfo.total,
      memUsed: memInfo.active,
      memPercent: (memInfo.active / memInfo.total) * 100,
    };

    return NextResponse.json({ processes: list, summary });
  } catch (error: unknown) {
    log.error('Failed to fetch processes', error);
    return NextResponse.json({ error: 'Failed to retrieve process list' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const parsed = killProcessSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Valid positive integer PID required' }, { status: 400 });
    }

    const { pid, signal } = parsed.data;
    const sig = signal === 'SIGKILL' ? 'SIGKILL' : 'SIGTERM';
    process.kill(pid, sig);

    log.info(`Sent ${sig} to PID ${pid}`);
    return NextResponse.json({ success: true, pid, signal: sig });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to send signal';
    log.error(`Failed to kill process`, error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
