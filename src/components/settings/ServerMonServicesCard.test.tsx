import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ServerMonServicesCard from './ServerMonServicesCard';

const mockToast = vi.fn();

vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className }: React.HTMLAttributes<HTMLDivElement>) => (
      <div className={className}>{children}</div>
    ),
  },
}));

const mockFetch = vi.fn();
global.fetch = mockFetch;

const VALID_AGENT = {
  serviceName: 'servermon-agent.service',
  installed: true,
  active: true,
  enabled: true,
  updateSupported: true,
};

const VALID_SETTINGS = {
  enabled: true,
  time: '03:00',
  timezone: 'UTC',
};

const VALID_SCHEDULE = {
  enabled: true,
  nextRunAt: '2026-12-28T03:00:00.000Z',
  localDate: '2026-12-28',
  localTime: '03:00',
  timezone: 'UTC',
};

function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  const status = init.status ?? 200;
  return {
    ok: init.ok ?? (status >= 200 && status < 300),
    status,
    json: async () => body,
  };
}

function invalidJsonResponse(status: number) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      throw new SyntaxError('Unexpected token < in JSON');
    },
  };
}

function installDefaultRoutes(
  overrides: Partial<Record<string, (...args: unknown[]) => Promise<unknown>>> = {}
) {
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    if (overrides[key]) {
      return overrides[key](url, init);
    }
    if (overrides[url]) {
      return overrides[url](url, init);
    }
    if (url === '/api/modules/updates/agent') {
      return jsonResponse({ agent: VALID_AGENT });
    }
    if (url.startsWith('/api/system/update/auto?type=')) {
      return jsonResponse({ settings: VALID_SETTINGS, schedule: VALID_SCHEDULE, readiness: null });
    }
    if (url === '/api/fleet/server') {
      return jsonResponse({ state: { enabled: false } });
    }
    return jsonResponse({ error: 'Not found' }, { status: 404 });
  });
}

describe('ServerMonServicesCard resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('retries a transient 503 response when loading agent status', async () => {
    let agentAttempts = 0;
    installDefaultRoutes({
      '/api/modules/updates/agent': async () => {
        agentAttempts += 1;
        if (agentAttempts === 1) {
          return invalidJsonResponse(503);
        }
        return jsonResponse({ agent: VALID_AGENT });
      },
    });

    render(<ServerMonServicesCard onOpenHistory={vi.fn()} />);

    await waitFor(
      () => {
        expect(screen.getByText('Agent Installed')).toBeDefined();
      },
      { timeout: 3000 }
    );
    expect(agentAttempts).toBe(2);
  });

  it('shows a clear error when agent status returns a malformed payload', async () => {
    installDefaultRoutes({
      '/api/modules/updates/agent': async () => jsonResponse({ agent: { broken: true } }),
    });

    render(<ServerMonServicesCard onOpenHistory={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Agent Check Failed')).toBeDefined();
    });
    expect(screen.getByText('Received invalid agent status response.')).toBeDefined();
  });

  it('shows schedule unavailable when auto-update settings fail to load', async () => {
    installDefaultRoutes({
      '/api/system/update/auto?type=servermon': async () =>
        jsonResponse({ error: 'Database unavailable' }, { status: 500 }),
    });

    render(<ServerMonServicesCard onOpenHistory={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Schedule unavailable')).toBeDefined();
    });
    expect(screen.getByText('Database unavailable')).toBeDefined();
  });

  it('handles a non-JSON 503 response on update trigger without retrying', async () => {
    let postCalls = 0;
    installDefaultRoutes({
      'POST /api/modules/updates/run': async () => {
        postCalls += 1;
        return invalidJsonResponse(503);
      },
    });

    render(<ServerMonServicesCard onOpenHistory={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText('Update ServerMon')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Update ServerMon' }));
    fireEvent.click(screen.getByRole('button', { name: 'Update ServerMon App' }));

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Update outcome uncertain',
          variant: 'destructive',
        })
      );
    });
    expect(postCalls).toBe(1);
  });

  it('rejects a malformed schedule PATCH response with an error toast', async () => {
    installDefaultRoutes({
      'PATCH /api/system/update/auto?type=servermon': async () =>
        jsonResponse({ settings: { bad: 'payload' } }),
    });

    render(<ServerMonServicesCard onOpenHistory={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Configure App Schedule' })).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Configure App Schedule' }));
    fireEvent.click(screen.getByRole('button', { name: /save schedule/i }));

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Schedule save failed',
          description: 'Received invalid schedule response from server.',
          variant: 'destructive',
        })
      );
    });
  });

  it('aborts in-flight GET requests on unmount', () => {
    const signals: AbortSignal[] = [];
    mockFetch.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise(() => {});
    });

    const { unmount } = render(<ServerMonServicesCard onOpenHistory={vi.fn()} />);
    expect(signals.length).toBeGreaterThanOrEqual(4);
    unmount();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
});
