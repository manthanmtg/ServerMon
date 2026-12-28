import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FirewallPage, {
  buildSearchableFirewallRules,
  getFilteredFirewallRules,
} from './FirewallPage';
import type { FirewallSnapshot } from '../types';

vi.mock('@/components/ui/skeleton', () => ({
  PageSkeleton: ({ statCards }: { statCards: number }) => (
    <div data-testid="page-skeleton" data-stat-cards={statCards}>
      Loading...
    </div>
  ),
}));

const snapshot: FirewallSnapshot = {
  timestamp: '2026-05-16T00:00:00.000Z',
  source: 'live',
  backend: 'ufw',
  available: true,
  enabled: true,
  defaultIncoming: 'deny',
  defaultOutgoing: 'allow',
  defaultRouted: 'disabled',
  rules: [
    {
      id: 'ufw-1',
      to: '22/tcp',
      action: 'limit',
      direction: 'in',
      from: 'Anywhere',
      protocol: 'tcp',
      port: '22',
      addressFamily: 'ipv4',
      raw: '22/tcp LIMIT IN Anywhere',
    },
    {
      id: 'ufw-2',
      to: '5432/tcp',
      action: 'allow',
      direction: 'in',
      from: '10.0.0.0/8',
      protocol: 'tcp',
      port: '5432',
      addressFamily: 'ipv4',
      raw: '5432/tcp ALLOW IN 10.0.0.0/8',
    },
  ],
  checks: [
    {
      id: 'firewall-active',
      title: 'Firewall is active',
      status: 'pass',
      severity: 'high',
      details: 'UFW is active.',
    },
  ],
  summary: {
    rulesCount: 2,
    allowCount: 1,
    denyCount: 0,
    rejectCount: 0,
    limitCount: 1,
    ipv6Rules: 0,
    exposedWellKnownCount: 0,
    healthScore: 98,
  },
};

function createJsonResponse(payload: FirewallSnapshot): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function createPendingFetchResponse(): Promise<Response> {
  return new Promise(() => {});
}

describe('getFilteredFirewallRules', () => {
  it('filters rules by action and search query', () => {
    expect(getFilteredFirewallRules(snapshot.rules, 'allow', '5432')).toHaveLength(1);
    expect(getFilteredFirewallRules(snapshot.rules, 'limit', 'ssh')).toHaveLength(1);
  });

  it('uses precomputed search fields without re-lowercasing rules on each filter', () => {
    const prepared = buildSearchableFirewallRules(snapshot.rules);
    const toLowerSpy = vi.spyOn(String.prototype, 'toLowerCase');

    let allowMatches: ReturnType<typeof getFilteredFirewallRules>;
    let limitMatches: ReturnType<typeof getFilteredFirewallRules>;
    let lowerCasedValues: unknown[];

    try {
      allowMatches = getFilteredFirewallRules(prepared, 'allow', 'postgres');
      limitMatches = getFilteredFirewallRules(prepared, 'limit', 'SSH');
      lowerCasedValues = [...toLowerSpy.mock.instances];
    } finally {
      toLowerSpy.mockRestore();
    }

    expect(allowMatches).toHaveLength(1);
    expect(limitMatches).toHaveLength(1);
    // Only the query string should be lowercased during filtering (once per call).
    expect(lowerCasedValues).toEqual(['postgres', 'SSH']);
  });
});

describe('FirewallPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn(async () => createJsonResponse(snapshot));
  });

  it('shows skeleton while loading', () => {
    global.fetch = vi.fn(async () => createPendingFetchResponse());
    render(<FirewallPage />);
    expect(screen.getByTestId('page-skeleton')).toBeDefined();
  });

  it('renders firewall summary, checks, and rules', async () => {
    await act(async () => render(<FirewallPage />));

    await waitFor(() => {
      expect(screen.getByText('Firewall Posture')).toBeDefined();
      expect(screen.getByText('Default Incoming')).toBeDefined();
      expect(screen.getByText('Firewall is active')).toBeDefined();
      expect(screen.getByText('5432/tcp')).toBeDefined();
      expect(screen.getByText('10.0.0.0/8')).toBeDefined();
    });
  });

  it('announces the filtered rule count', async () => {
    await act(async () => render(<FirewallPage />));

    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('2 firewall rules match');
    fireEvent.change(screen.getByRole('textbox', { name: 'Search firewall rules' }), {
      target: { value: '5432' },
    });
    expect(status.textContent).toContain('1 firewall rule matches');
  });

  it('uses responsive mobile cards without forcing table min-width below md', async () => {
    await act(async () => render(<FirewallPage />));

    const table = await screen.findByRole('table', { name: 'Firewall rules' });
    expect(table.className).toContain('max-md:block');
    expect(table.className).toContain('md:min-w-[720px]');
    expect(table.className).not.toMatch(/(?<!md:)min-w-\[720px\]/);

    const wrapper = table.parentElement;
    expect(wrapper?.className).toContain('md:overflow-x-auto');
    expect(wrapper?.className).not.toMatch(/(?<!md:)overflow-x-auto/);

    const thead = table.querySelector('thead');
    expect(thead?.className).toContain('max-md:sr-only');

    const headers = table.querySelectorAll('thead th');
    expect(headers.length).toBe(6);
    for (const header of headers) {
      expect(header.getAttribute('scope')).toBe('col');
    }

    const bodyRows = table.querySelectorAll('tbody tr');
    expect(bodyRows.length).toBe(2);
    expect(bodyRows[0].className).toContain('max-md:grid');
    expect(bodyRows[0].className).toContain('max-md:grid-cols-3');
  });

  it('exposes accessible alert, refresh focus, and decorative icon semantics', async () => {
    global.fetch = vi.fn(async () => new Response('boom', { status: 500 }));
    await act(async () => render(<FirewallPage />));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load firewall snapshot');

    const refreshButton = screen.getByRole('button', { name: 'Refresh' });
    expect(refreshButton.className).toContain('focus-visible:ring-2');
    expect(refreshButton.getAttribute('aria-busy')).toBe('false');
    expect(refreshButton.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    const decorativeSvgs = document.querySelectorAll('svg');
    expect(decorativeSvgs.length).toBeGreaterThan(0);
    for (const svg of decorativeSvgs) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
    }
  });
});
