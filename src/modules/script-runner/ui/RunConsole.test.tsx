import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutputBatch, ScriptRun } from '../types';

const mockWorkingDirectoryLabel = vi.hoisted(() => vi.fn((run: ScriptRun) => run.cwd ?? 'Default'));

vi.mock('./client', async () => {
  const actual = await vi.importActual<typeof import('./client')>('./client');
  return {
    ...actual,
    workingDirectoryLabel: (run: ScriptRun) => mockWorkingDirectoryLabel(run),
  };
});

import RunConsole from './RunConsole';

class MockEventSource {
  static instances: MockEventSource[] = [];
  listeners = new Map<string, Array<(event: Event) => void>>();
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();

  constructor(public url: string) {
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: Event) => void) {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  removeEventListener(type: string, listener: (event: Event) => void) {
    const existing = this.listeners.get(type);
    if (!existing) return;
    this.listeners.set(
      type,
      existing.filter((item) => item !== listener)
    );
  }

  emit(type: string, payload: OutputBatch) {
    this.emitRaw(type, JSON.stringify(payload));
  }

  emitRaw(type: string, data: string) {
    const event = new MessageEvent(type, { data });
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  emitBare(type: string) {
    const event = new Event(type);
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

const baseRun: ScriptRun = {
  id: 'run-1',
  title: 'Deploy script',
  language: 'bash',
  status: 'running',
  cwd: '/srv/app',
  args: [],
  timeoutSeconds: 60,
  requestedBy: 'admin',
  createdAt: '2026-12-26T07:00:00.000Z',
  startedAt: '2026-12-26T07:00:00.000Z',
  outputTruncated: false,
  exitCode: null,
  signal: null,
};

describe('RunConsole', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T07:00:05.000Z'));
    MockEventSource.instances = [];
    mockWorkingDirectoryLabel.mockClear();
    vi.stubGlobal('EventSource', MockEventSource);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('ticks live elapsed time without re-rendering OutputConsole', () => {
    render(<RunConsole run={baseRun} onRerun={vi.fn()} />);

    const source = MockEventSource.instances[0];
    expect(source).toBeDefined();

    act(() => {
      source.emit('output', {
        run: baseRun,
        cursor: 1,
        entries: [{ time: '2026-12-26T07:00:01.000Z', stream: 'stdout', text: 'line 1\n' }],
      });
    });

    expect(screen.getByText('line 1')).toBeInTheDocument();
    expect(screen.getByText(/5s/)).toBeInTheDocument();

    mockWorkingDirectoryLabel.mockClear();

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(screen.getByText(/8s/)).toBeInTheDocument();
    expect(mockWorkingDirectoryLabel).not.toHaveBeenCalled();

    const finishedRun: ScriptRun = {
      ...baseRun,
      status: 'succeeded',
      exitCode: 0,
      finishedAt: '2026-12-26T07:00:10.000Z',
    };

    act(() => {
      source.emit('done', {
        run: finishedRun,
        cursor: 1,
        entries: [],
      });
    });

    expect(screen.getByText(/10s/)).toBeInTheDocument();
    expect(source.close).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.getByText(/10s/)).toBeInTheDocument();
  });

  it('ignores malformed and invalid SSE payloads without closing or firing onFinished', () => {
    const onFinished = vi.fn();
    render(<RunConsole run={baseRun} onRerun={vi.fn()} onFinished={onFinished} />);

    const source = MockEventSource.instances[0];
    expect(source).toBeDefined();

    act(() => {
      source.emitBare('output');
      source.emitRaw('output', '{not json');
      source.emitRaw('output', JSON.stringify({ cursor: '1', entries: [], run: baseRun }));
      source.emitRaw(
        'output',
        JSON.stringify({
          cursor: 1,
          entries: [{ time: '2026-12-26T07:00:01.000Z', stream: 'other', text: 'bad' }],
          run: baseRun,
        })
      );
      source.emitRaw(
        'output',
        JSON.stringify({
          cursor: 1,
          entries: [],
          run: { ...baseRun, status: 'unknown_status' },
        })
      );
      source.emitRaw(
        'done',
        JSON.stringify({
          cursor: 1,
          entries: [],
          run: { ...baseRun, pythonEnvironment: { environmentId: 'env-1' } },
        })
      );
    });

    expect(onFinished).not.toHaveBeenCalled();
    expect(source.close).not.toHaveBeenCalled();

    const finishedRun: ScriptRun = {
      ...baseRun,
      status: 'succeeded',
      exitCode: 0,
      finishedAt: '2026-12-26T07:00:10.000Z',
      pythonEnvironment: {
        environmentId: 'env-1',
        revisionId: 'abcdef123456',
        name: 'ml-env',
        pythonVersion: '3.12',
      },
    };

    act(() => {
      source.emit('done', {
        run: finishedRun,
        cursor: 2,
        entries: [{ time: '2026-12-26T07:00:02.000Z', stream: 'stderr', text: 'warn\n' }],
      });
    });

    expect(screen.getByText('warn')).toBeInTheDocument();
    expect(screen.getByText(/ml-env · Python 3.12 · Revision abcdef12/)).toBeInTheDocument();
    expect(onFinished).toHaveBeenCalledWith(finishedRun);
    expect(source.close).toHaveBeenCalledTimes(1);
  });
});
