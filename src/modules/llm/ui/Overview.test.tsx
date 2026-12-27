import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Dashboard, Event, Instance } from '@/lib/llm/contract';
import { ActivityPage, Overview } from './Overview';
import { Context, type Workspace } from './shared';

const trendPropsSpy = vi.hoisted(() => vi.fn());

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('./Trend', () => ({
  Trend: (props: { events: Event[]; samples?: Event[] }) => {
    trendPropsSpy(props);
    return (
      <div data-testid="trend">
        {props.events.length}:{props.samples?.length ?? 0}
      </div>
    );
  },
}));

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

function makeInstance(overrides: Partial<Instance> & Pick<Instance, '_id' | 'name'>): Instance {
  return {
    serverId: 'hub',
    port: 11434,
    provider: 'ollama',
    enabled: true,
    maintenance: false,
    maxLoaded: 1,
    ramReserve: 768,
    diskReserve: 1024,
    context: 4096,
    output: 1024,
    temperature: 0.7,
    keep: 5,
    timeout: 180,
    concurrency: 1,
    queue: 8,
    seen: 1_700_000_000_000,
    models: [],
    ...overrides,
  };
}

it('memoizes filtered overview series and metrics across unrelated rerenders', () => {
  trendPropsSpy.mockClear();
  const instances: Instance[] = [
    makeInstance({
      _id: 'inst-1',
      name: 'Node One',
      serverId: 'hub',
      models: [
        {
          name: 'llama3.2:latest',
          digest: 'sha256:1',
          size: 1073741824,
          modified: '2026-01-01',
          capabilities: [],
          loaded: true,
        },
      ],
    }),
    makeInstance({
      _id: 'inst-2',
      name: 'Node Two',
      serverId: 'a'.repeat(24),
      models: [
        {
          name: 'qwen2.5:7b',
          digest: 'sha256:2',
          size: 2147483648,
          modified: '2026-01-01',
          capabilities: [],
          loaded: false,
        },
      ],
    }),
  ];
  const events: Event[] = [
    makeEvent({
      _id: 'evt-1',
      instanceId: 'inst-1',
      model: 'llama3.2:latest',
      duration: 120,
      speed: 40,
    }),
    makeEvent({
      _id: 'evt-2',
      instanceId: 'inst-2',
      model: 'qwen2.5:7b',
      duration: 240,
      speed: 20,
    }),
  ];
  const samples: Event[] = [
    makeEvent({ _id: 'smp-1', action: 'sample', instanceId: 'inst-1' }),
    makeEvent({ _id: 'smp-2', action: 'sample', instanceId: 'inst-2' }),
    makeEvent({ _id: 'smp-orphan', action: 'sample', instanceId: 'missing' }),
  ];
  const dashboard: Dashboard = {
    now: 1_700_000_000_000,
    userId: 'user-1',
    user: 'alice',
    role: 'operator',
    publicUrl: '',
    retention: 30,
    presets: [],
    servers: [
      { id: 'hub', name: 'Hub' },
      { id: 'a'.repeat(24), name: 'Edge' },
    ],
    instances,
    endpoints: [],
    keys: [],
    jobs: [],
    events,
    samples,
    active: {},
  };

  const { rerender } = render(
    <Context.Provider value={{ ...makeWorkspace(), d: dashboard, busy: false }}>
      <Overview />
    </Context.Provider>
  );

  expect(screen.getByTestId('trend')).toHaveTextContent('2:2');
  expect(screen.getByText('2 Healthy')).toBeInTheDocument();
  expect(screen.getByText('120 ms')).toBeInTheDocument();
  const initialCall = trendPropsSpy.mock.calls.at(-1)?.[0] as {
    events: Event[];
    samples: Event[];
  };

  rerender(
    <Context.Provider value={{ ...makeWorkspace(), d: dashboard, busy: true }}>
      <Overview />
    </Context.Provider>
  );

  const rerenderCall = trendPropsSpy.mock.calls.at(-1)?.[0] as {
    events: Event[];
    samples: Event[];
  };
  expect(rerenderCall.events).toBe(initialCall.events);
  expect(rerenderCall.samples).toBe(initialCall.samples);

  fireEvent.change(screen.getByLabelText('Server'), { target: { value: 'hub' } });
  expect(screen.getByTestId('trend')).toHaveTextContent('1:1');
  expect(screen.getByText('1 Healthy')).toBeInTheDocument();
  expect(screen.getByText('1 loaded · 1.0 GiB logical')).toBeInTheDocument();
});
