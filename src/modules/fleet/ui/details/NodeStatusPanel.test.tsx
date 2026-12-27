import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';

const { mockUseFleetStream, mockToast } = vi.hoisted(() => ({
  mockUseFleetStream: vi.fn((_opts: unknown) => ({
    connected: false,
    error: null as string | null,
    lastEvent: null as { kind: string; at: string } | null,
  })),
  mockToast: vi.fn(),
}));

vi.mock('../lib/useFleetStream', () => ({
  useFleetStream: mockUseFleetStream,
}));

vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

import { NodeStatusPanel, shouldReplaceAgentUpdateLogs } from './NodeStatusPanel';

const baseNode = {
  _id: 'n1',
  name: 'Edge One',
  slug: 'edge-01',
  status: 'online',
  tunnelStatus: 'connected',
  lastSeen: new Date().toISOString(),
  connectedSince: new Date().toISOString(),
  agentVersion: '1.0.0',
  frpcVersion: '0.58.0',
  serviceManager: 'systemd',
  serviceStatus: 'running',
  hardware: {
    cpuCount: 4,
    totalRam: 8_000_000_000,
    osDistro: 'Ubuntu',
    arch: 'amd64',
  },
  capabilities: { terminal: true, metrics: true, fileOps: false },
  maintenance: { enabled: false },
  tags: ['prod'],
};

describe('NodeStatusPanel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('keeps agent update log state stable when polled logs are unchanged', () => {
    const existingLogs = [
      {
        _id: 'log-1',
        createdAt: '2026-04-29T16:55:01.000Z',
        level: 'info',
        eventType: 'agent.update.starting',
        message: 'Executing remote update...',
      },
      {
        _id: 'log-2',
        createdAt: '2026-04-29T16:55:02.000Z',
        level: 'info',
        eventType: 'agent.update.log',
        message: 'servermon-agent-update: downloaded release artifact',
      },
    ];

    expect(
      shouldReplaceAgentUpdateLogs(
        existingLogs,
        existingLogs.map((log) => ({ ...log }))
      )
    ).toBe(false);
    expect(
      shouldReplaceAgentUpdateLogs(existingLogs, [
        ...existingLogs,
        {
          _id: 'log-3',
          createdAt: '2026-04-29T16:55:03.000Z',
          level: 'info',
          eventType: 'agent.update.succeeded',
          message: 'Update finished',
        },
      ])
    ).toBe(true);
  });

  it('shows spinner then renders node status fields', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      })
    );

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('online')).toBeDefined();
    });
    expect(screen.getByText('Status')).toBeDefined();
    expect(screen.getByText('Controls')).toBeDefined();
    expect(screen.getByText('connected')).toBeDefined();
    expect(screen.getByText('1.0.0')).toBeDefined();
    expect(screen.getByText('0.58.0')).toBeDefined();
    expect(screen.getByText('systemd')).toBeDefined();
    expect(screen.getByText('running')).toBeDefined();
    expect(screen.getByText('terminal')).toBeDefined();
    expect(screen.getByText('prod')).toBeDefined();
    // fileOps is false so should not appear
    expect(screen.queryByText('fileOps')).toBeNull();
  });

  it('toggleMaintenance calls maintenance endpoint when clicked', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/maintenance')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return {
        ok: true,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('Enter maintenance')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Enter maintenance'));
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            typeof url === 'string' &&
            url.endsWith('/api/fleet/nodes/n1/maintenance') &&
            (init as { method?: string } | undefined)?.method === 'POST'
        )
      ).toBe(true);
    });
  });

  it('runDiagnose calls diagnose endpoint when clicked', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/diagnose')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return {
        ok: true,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('Run diagnose')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Run diagnose'));
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            typeof url === 'string' &&
            url.endsWith('/api/fleet/nodes/n1/diagnose') &&
            (init as { method?: string } | undefined)?.method === 'POST'
        )
      ).toBe(true);
    });
  });

  it('shows agent update logs after queuing an update', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/fleet/nodes/n1/updates' && init?.method === 'POST') {
        return { ok: true, json: async () => ({ ok: true, queued: true, commandId: 'cmd-1' }) };
      }
      if (url.startsWith('/api/fleet/logs?')) {
        return {
          ok: true,
          json: async () => ({
            events: [
              {
                _id: 'log-2',
                createdAt: new Date('2026-04-29T16:55:02.000Z').toISOString(),
                service: 'agent',
                level: 'info',
                eventType: 'agent.update.log',
                message: 'servermon-agent-update: downloaded release artifact',
                metadata: { commandId: 'cmd-1' },
              },
              {
                _id: 'log-1',
                createdAt: new Date('2026-04-29T16:55:01.000Z').toISOString(),
                service: 'agent',
                level: 'info',
                eventType: 'agent.update.starting',
                message: 'Executing remote update...',
                metadata: { commandId: 'cmd-1' },
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('Update Agent')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Update Agent'));
    });

    await waitFor(() => {
      expect(screen.getByText('Agent update logs')).toBeDefined();
      expect(screen.getByRole('log', { name: 'Agent update output' })).toHaveTextContent(
        'servermon-agent-update: downloaded release artifact'
      );
    });

    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          typeof url === 'string' &&
          url.startsWith('/api/fleet/logs?') &&
          url.includes('nodeId=n1') &&
          url.includes('service=agent') &&
          url.includes('limit=100')
      )
    ).toBe(true);
    expect(screen.getByRole('button', { name: 'Follow live output' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Autoscroll output' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Wrap output' })).toBeDefined();
  });

  it('keeps the update log controls stable during unrelated node refreshes', async () => {
    mockUseFleetStream.mockClear();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/fleet/nodes/n1/updates' && init?.method === 'POST') {
        return { ok: true, json: async () => ({ ok: true, queued: true, commandId: 'cmd-1' }) };
      }
      if (url.startsWith('/api/fleet/logs?')) {
        return {
          ok: true,
          json: async () => ({
            events: [
              {
                _id: 'log-1',
                createdAt: new Date('2026-04-29T16:55:01.000Z').toISOString(),
                service: 'agent',
                level: 'info',
                eventType: 'agent.update.succeeded',
                message: 'Agent update finished',
                metadata: { commandId: 'cmd-1' },
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          node: {
            ...baseNode,
            lastSeen: new Date(Date.now()).toISOString(),
          },
          computedStatus: 'online',
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('Update Agent')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Update Agent'));
    });

    await waitFor(() => {
      expect(screen.getByRole('log', { name: 'Agent update output' })).toHaveTextContent(
        'Agent update finished'
      );
    });

    expect(screen.queryByRole('button', { name: 'Follow live output' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Autoscroll output' })).toBeNull();
    const wrap = screen.getByRole('button', { name: 'Wrap output' });
    fireEvent.click(wrap);
    expect(wrap).toHaveAttribute('aria-pressed', 'false');
    const streamOptions = mockUseFleetStream.mock.calls[0][0] as {
      onEvent?: (event: { kind: string; at: string; data: Record<string, unknown> }) => void;
    };

    await act(async () => {
      streamOptions.onEvent?.({
        kind: 'node.heartbeat',
        at: new Date().toISOString(),
        data: {},
      });
    });

    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/fleet/nodes/n1').length).toBe(2);
    expect(wrap).toHaveAttribute('aria-pressed', 'false');
  });

  it('subscribes to the fleet event stream scoped to the nodeId', async () => {
    mockUseFleetStream.mockClear();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      })
    );

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });
    expect(mockUseFleetStream).toHaveBeenCalled();
    const arg = mockUseFleetStream.mock.calls[0][0] as {
      nodeId?: string;
      onEvent?: unknown;
    };
    expect(arg.nodeId).toBe('n1');
    expect(typeof arg.onEvent).toBe('function');
  });

  it('shows the reboot banner and runs reconcile when in a transitional state', async () => {
    const now = new Date();
    const transitionalNode = {
      ...baseNode,
      lastBootAt: new Date(now.getTime() - 30_000).toISOString(),
      lastSeen: new Date(now.getTime() - 2_000).toISOString(),
      tunnelStatus: 'disconnected',
      proxyRules: [{ name: 'http', enabled: true, status: 'active' }],
    };

    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/reconcile')) {
        return {
          ok: true,
          json: async () => ({
            report: {
              healthy: false,
              gaps: [
                {
                  id: 'tunnel_disconnected',
                  label: 'Tunnel is not connected',
                  severity: 'warn',
                  detail: 'tunnelStatus=disconnected',
                },
              ],
              checkedAt: now.toISOString(),
            },
            diagnosticRunId: 'run-42',
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({ node: transitionalNode, computedStatus: 'connecting' }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByTestId('reboot-banner')).toBeDefined();
    });
    expect(screen.getByText('Recent reboot detected')).toBeDefined();
    expect(screen.getByText('Run reconcile')).toBeDefined();

    await act(async () => {
      fireEvent.click(screen.getByText('Run reconcile'));
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            typeof url === 'string' &&
            url.endsWith('/api/fleet/nodes/n1/reconcile') &&
            (init as { method?: string } | undefined)?.method === 'POST'
        )
      ).toBe(true);
    });

    await waitFor(() => {
      expect(screen.getByText('Issues found:')).toBeDefined();
      expect(screen.getByText('Tunnel is not connected')).toBeDefined();
    });
  });

  it('hides the reboot banner when node is not in a transitional state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      })
    );

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });
    await waitFor(() => {
      expect(screen.getByText('online')).toBeDefined();
    });
    expect(screen.queryByTestId('reboot-banner')).toBeNull();
  });

  it('shows an error alert with retry when initial node load returns malformed data', async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ node: { bad: true } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid node status response');
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });

    await waitFor(() => {
      expect(screen.getByText('online')).toBeDefined();
    });
  });

  it('toasts server errors when maintenance, diagnose, or reconcile fail', async () => {
    mockToast.mockClear();
    const now = new Date();
    const transitionalNode = {
      ...baseNode,
      lastBootAt: new Date(now.getTime() - 30_000).toISOString(),
      lastSeen: new Date(now.getTime() - 2_000).toISOString(),
      tunnelStatus: 'disconnected',
      proxyRules: [{ name: 'http', enabled: true, status: 'active' }],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/maintenance')) {
          return {
            ok: false,
            status: 500,
            json: async () => ({ error: 'Maintenance toggle rejected' }),
          };
        }
        if (url.endsWith('/diagnose')) {
          return {
            ok: false,
            status: 502,
            json: async () => {
              throw new SyntaxError('Unexpected token');
            },
          };
        }
        if (url.endsWith('/reconcile')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ report: { healthy: 'yes' } }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ node: transitionalNode, computedStatus: 'connecting' }),
        };
      })
    );

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('Enter maintenance')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Enter maintenance'));
    });
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Maintenance Update Failed',
          description: 'Maintenance toggle rejected',
          variant: 'destructive',
        })
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Run diagnose'));
    });
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Diagnostic Failed',
          description: 'HTTP 502',
          variant: 'destructive',
        })
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Run reconcile'));
    });
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Reconcile Failed',
          description: 'Invalid reconcile response',
          variant: 'destructive',
        })
      );
    });
  });

  it('retries transient 503 responses for node status GET requests', async () => {
    let nodeCalls = 0;
    const fetchMock = vi.fn(async () => {
      nodeCalls += 1;
      if (nodeCalls === 1) {
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: 'Temporarily unavailable' }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(
      () => {
        expect(screen.getByText('online')).toBeDefined();
      },
      { timeout: 3000 }
    );
    expect(nodeCalls).toBe(2);
  });

  it('shows server errors on update failure', async () => {
    mockToast.mockClear();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/fleet/nodes/n1/updates' && init?.method === 'POST') {
        return {
          ok: false,
          status: 409,
          json: async () => ({ error: 'Update already queued' }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('Update Agent')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Update Agent'));
    });

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Update Failed',
          description: 'Update already queued',
          variant: 'destructive',
        })
      );
    });
  });

  it('surfaces an error message when update logs response has invalid shape', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/fleet/nodes/n1/updates' && init?.method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, commandId: 'cmd-1' }),
        };
      }
      if (url.startsWith('/api/fleet/logs?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ events: 'not-an-array' }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ node: baseNode, computedStatus: 'online' }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<NodeStatusPanel nodeId="n1" />);
    });

    await waitFor(() => {
      expect(screen.getByText('Update Agent')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Update Agent'));
    });

    await waitFor(() => {
      expect(screen.getByText('Invalid update logs response')).toBeDefined();
    });
  });
});
