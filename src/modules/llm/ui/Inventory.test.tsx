import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Dashboard, Instance, Inventory } from '@/lib/llm/contract';
import { Instances, Models } from './Inventory';
import { Context, type Workspace } from './shared';

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => false }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeModel(overrides: Partial<Inventory> & Pick<Inventory, 'name'>): Inventory {
  return {
    digest: 'sha256:abc123',
    size: 1_000_000_000,
    modified: '2026-12-01T00:00:00Z',
    family: 'llama',
    parameters: '8B',
    quant: 'Q4_K_M',
    capabilities: ['completion'],
    loaded: false,
    remote: false,
    vram: 0,
    ...overrides,
  };
}

function makeInstance(overrides: Partial<Instance> & Pick<Instance, '_id' | 'name'>): Instance {
  return {
    provider: 'ollama',
    serverId: 'hub',
    port: 11434,
    enabled: true,
    maintenance: false,
    context: 8192,
    output: 1024,
    temperature: 0.7,
    keep: 5,
    maxLoaded: 1,
    ramReserve: 2048,
    diskReserve: 4096,
    timeout: 60,
    concurrency: 1,
    queue: 4,
    models: [],
    ...overrides,
  };
}

function makeWorkspace(
  overrides: Partial<Dashboard> = {},
  extra: Partial<Workspace> = {}
): Workspace {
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
    ...extra,
  };
}

it('memoizes model filtering and sorting across unrelated workspace updates', () => {
  const instances: Instance[] = [
    makeInstance({
      _id: 'inst-1',
      name: 'Primary',
      models: [
        makeModel({ name: 'z-model', family: 'qwen', size: 2_000_000_000, loaded: false }),
        makeModel({ name: 'a-model', family: 'llama', size: 500_000_000, loaded: true }),
      ],
    }),
  ];
  const compareSpy = vi.spyOn(String.prototype, 'localeCompare');

  const { rerender } = render(
    <Context.Provider value={makeWorkspace({ instances })}>
      <Models />
    </Context.Provider>
  );

  expect(compareSpy).toHaveBeenCalledTimes(1);
  const modelHeadings = () =>
    screen
      .getAllByRole('heading', { level: 3 })
      .map((el) => el.textContent)
      .filter((text) => text !== 'Job history');
  expect(modelHeadings()).toEqual(['a-model', 'z-model']);

  rerender(
    <Context.Provider value={makeWorkspace({ instances }, { busy: true })}>
      <Models />
    </Context.Provider>
  );
  expect(compareSpy).toHaveBeenCalledTimes(1);

  fireEvent.change(screen.getByRole('textbox', { name: 'Search models' }), {
    target: { value: 'QWEN' },
  });
  expect(screen.queryByText('a-model')).toBeNull();
  expect(screen.getByText('z-model')).toBeInTheDocument();

  fireEvent.change(screen.getByRole('textbox', { name: 'Search models' }), {
    target: { value: '' },
  });
  fireEvent.change(screen.getByRole('combobox', { name: 'Sort models' }), {
    target: { value: 'size' },
  });
  expect(modelHeadings()).toEqual(['z-model', 'a-model']);
});

it('prioritizes the targeted instance without mutating the source array', () => {
  const instances: Instance[] = [
    makeInstance({ _id: 'inst-1', name: 'Alpha' }),
    makeInstance({ _id: 'inst-2', name: 'Beta' }),
  ];

  render(
    <Context.Provider value={makeWorkspace({ instances }, { target: { instanceId: 'inst-2' } })}>
      <Instances />
    </Context.Provider>
  );

  expect(instances.map((i) => i._id)).toEqual(['inst-1', 'inst-2']);
  const articles = screen.getAllByRole('article');
  expect(articles[0]).toHaveTextContent('Beta');
  expect(articles[1]).toHaveTextContent('Alpha');
});
