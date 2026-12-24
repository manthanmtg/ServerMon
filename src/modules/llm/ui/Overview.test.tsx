import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Dashboard, Event } from '@/lib/llm/contract';
import { ActivityPage } from './Overview';
import { Context, type Workspace } from './shared';

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => false }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeEvent(overrides: Partial<Event> & Pick<Event, '_id'>): Event {
  return {
    at: 1_700_000_000_000,
    action: 'gateway',
    status: 200,
    actor: 'alice',
    model: 'llama3.2:latest',
    instanceId: 'inst-1',
    ...overrides,
  };
}

function makeWorkspace(overrides: Partial<Dashboard> = {}): Workspace {
  const d: Dashboard = {
    now: 1_700_000_000_000,
    userId: 'user-1',
    user: 'alice',
    role: 'operator',
    publicUrl: '',
    retention: 30,
    presets: [],
    servers: [],
    instances: [],
    endpoints: [],
    keys: [],
    jobs: [],
    events: [],
    samples: [],
    active: {},
    ...overrides,
  };
  return {
    d,
    go: vi.fn(),
    target: {},
    admin: false,
    operator: true,
    busy: false,
    run: vi.fn(async () => undefined),
    page: 0,
    setPage: vi.fn(),
  };
}

it('filters activity events case-insensitively without re-serializing on keystrokes', () => {
  const events: Event[] = [
    makeEvent({ _id: 'evt-alpha', model: 'llama3.2:latest', actor: 'alice' }),
    makeEvent({ _id: 'evt-beta', model: 'qwen2.5:7b', actor: 'bob', action: 'playground' }),
  ];
  const stringifySpy = vi.spyOn(JSON, 'stringify');
  const eventStringifyCalls = () =>
    stringifySpy.mock.calls.filter(([value]) => events.includes(value as Event)).length;
  const workspace = makeWorkspace({ events });

  render(
    <Context.Provider value={workspace}>
      <ActivityPage />
    </Context.Provider>
  );

  expect(screen.getByText('evt-alpha')).toBeInTheDocument();
  expect(screen.getByText('evt-beta')).toBeInTheDocument();
  expect(eventStringifyCalls()).toBe(2);

  const input = screen.getByRole('textbox', { name: 'Filter activity' });
  fireEvent.change(input, { target: { value: 'QWEN' } });
  expect(screen.queryByText('evt-alpha')).toBeNull();
  expect(screen.getByText('evt-beta')).toBeInTheDocument();
  expect(eventStringifyCalls()).toBe(2);

  fireEvent.change(input, { target: { value: 'alice' } });
  expect(screen.getByText('evt-alpha')).toBeInTheDocument();
  expect(screen.queryByText('evt-beta')).toBeNull();
  expect(eventStringifyCalls()).toBe(2);

  fireEvent.change(input, { target: { value: '' } });
  expect(screen.getByText('evt-alpha')).toBeInTheDocument();
  expect(screen.getByText('evt-beta')).toBeInTheDocument();
  expect(eventStringifyCalls()).toBe(2);
});

it('updates filtered results when events change', () => {
  const initialEvents: Event[] = [makeEvent({ _id: 'evt-one', model: 'mistral:7b' })];
  const nextEvents: Event[] = [makeEvent({ _id: 'evt-two', model: 'gemma2:9b' })];

  const { rerender } = render(
    <Context.Provider value={makeWorkspace({ events: initialEvents })}>
      <ActivityPage />
    </Context.Provider>
  );

  const input = screen.getByRole('textbox', { name: 'Filter activity' });
  fireEvent.change(input, { target: { value: 'gemma' } });
  expect(screen.getByText('No events in this range.')).toBeVisible();

  rerender(
    <Context.Provider value={makeWorkspace({ events: nextEvents })}>
      <ActivityPage />
    </Context.Provider>
  );

  expect(screen.getByText('evt-two')).toBeInTheDocument();
  expect(screen.queryByText('evt-one')).toBeNull();
});
