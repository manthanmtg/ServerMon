import { createRef } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ManagedDatabaseDTO } from '../types';
import { DatabaseControls } from './DatabaseControls';

function makeDb(overrides: Partial<ManagedDatabaseDTO> = {}): ManagedDatabaseDTO {
  return {
    id: 'db-1',
    name: 'Orders',
    slug: 'orders',
    templateId: 'postgres',
    version: '16',
    image: 'postgres:16',
    host: 'localhost',
    port: 5432,
    internalPort: 5432,
    username: 'app',
    databaseName: 'orders',
    dataPath: '/var/lib/servermon/databases/orders',
    publicRoute: false,
    bindAddress: '127.0.0.1',
    sslMode: 'require',
    restartPolicy: 'unless-stopped',
    cpus: 1,
    memoryMb: 512,
    revision: 1,
    status: 'running',
    restoring: false,
    reader: false,
    backupHours: 24,
    lastBackupAt: '2026-01-01T00:00:00.000Z',
    connection: {
      maskedUri: 'postgresql://localhost:5432/orders',
      cli: 'psql',
      host: 'localhost',
      port: 5432,
      databaseName: 'orders',
    },
    explorer: {
      status: 'stopped',
      kind: 'pgweb',
      logs: [],
      idleTimeoutMinutes: 15,
    },
    securityNotes: [],
    logs: [],
    ...overrides,
  };
}

describe('DatabaseControls', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const baseProps = {
    section: 'Recovery' as const,
    setSection: vi.fn(),
    networkRef: createRef<HTMLButtonElement>(),
    previousEndpoint: undefined,
    rememberEndpoint: vi.fn(),
    machine: 'hub',
    gateway: false,
    canTransfer: false,
    busy: false,
    run: vi.fn().mockResolvedValue(undefined),
  };

  it('hides stale recovery points when switching databases and updates once the new details load', async () => {
    let resolveSecond: (res: Response) => void = () => {};

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/db-1?')) {
        return Promise.resolve(
          Response.json({
            ca: 'CA-ONE',
            backups: [
              {
                id: 'b-1',
                completedAt: '2026-01-01T00:00:00.000Z',
                bytes: 2 * 1024 * 1024,
              },
            ],
          })
        );
      }
      return new Promise<Response>((resolve) => {
        resolveSecond = resolve;
      });
    });

    const { rerender } = render(
      <DatabaseControls {...baseProps} database={makeDb()} target="hub" />
    );

    expect(await screen.findByLabelText('Recovery point')).toBeInTheDocument();
    expect(screen.getByText(/2\.0 MiB/)).toBeInTheDocument();

    rerender(
      <DatabaseControls
        {...baseProps}
        database={makeDb({ id: 'db-2', name: 'Billing' })}
        target="hub"
      />
    );

    expect(screen.queryByLabelText('Recovery point')).not.toBeInTheDocument();

    await act(async () => {
      resolveSecond(
        Response.json({
          ca: 'CA-TWO',
          backups: [
            {
              id: 'b-2',
              completedAt: '2026-01-02T00:00:00.000Z',
              bytes: 5 * 1024 * 1024,
            },
          ],
        })
      );
    });

    expect(await screen.findByText(/5\.0 MiB/)).toBeInTheDocument();
    expect(screen.queryByText(/2\.0 MiB/)).not.toBeInTheDocument();
  });

  it('aborts an in-flight details request when switching databases', async () => {
    const signals: AbortSignal[] = [];
    let resolveFirst: (res: Response) => void = () => {};

    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      if (url.includes('/db-1?')) {
        return new Promise<Response>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(
        Response.json({
          ca: 'CA-TWO',
          backups: [
            {
              id: 'b-2',
              completedAt: '2026-01-02T00:00:00.000Z',
              bytes: 5 * 1024 * 1024,
            },
          ],
        })
      );
    });

    const { rerender } = render(
      <DatabaseControls {...baseProps} database={makeDb()} target="hub" />
    );

    rerender(
      <DatabaseControls
        {...baseProps}
        database={makeDb({ id: 'db-2', name: 'Billing' })}
        target="hub"
      />
    );

    expect(signals[0]?.aborted).toBe(true);

    await act(async () => {
      resolveFirst(
        Response.json({
          ca: 'CA-ONE',
          backups: [
            {
              id: 'b-1',
              completedAt: '2026-01-01T00:00:00.000Z',
              bytes: 2 * 1024 * 1024,
            },
          ],
        })
      );
    });

    expect(await screen.findByText(/5\.0 MiB/)).toBeInTheDocument();
    expect(screen.queryByText(/2\.0 MiB/)).not.toBeInTheDocument();
  });

  it('clears stale details and shows an alert when a refresh fails or returns non-JSON', async () => {
    let call = 0;
    global.fetch = vi.fn().mockImplementation(() => {
      call += 1;
      if (call === 1) {
        return Promise.resolve(
          Response.json({
            ca: 'CA-ONE',
            backups: [
              {
                id: 'b-1',
                completedAt: '2026-01-01T00:00:00.000Z',
                bytes: 1024 * 1024,
              },
            ],
          })
        );
      }
      return Promise.resolve(new Response('<html>502 Bad Gateway</html>', { status: 502 }));
    });

    const { rerender } = render(
      <DatabaseControls {...baseProps} database={makeDb()} target="hub" />
    );
    expect(await screen.findByLabelText('Recovery point')).toBeInTheDocument();

    rerender(<DatabaseControls {...baseProps} database={makeDb({ revision: 2 })} target="hub" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load recovery and certificate details'
    );
    expect(screen.queryByLabelText('Recovery point')).not.toBeInTheDocument();
  });

  it('times out a stalled details request and surfaces an error alert', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn().mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })
    );

    render(<DatabaseControls {...baseProps} database={makeDb()} target="hub" />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not load recovery and certificate details'
    );
  });

  it('encodes database id and target nodeId in the details request URL', async () => {
    global.fetch = vi.fn().mockResolvedValue(Response.json({ ca: null, backups: [] }));

    render(
      <DatabaseControls {...baseProps} database={makeDb({ id: 'db/with space' })} target="node&1" />
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/modules/databases/db%2Fwith%20space?nodeId=node%261',
        expect.objectContaining({ cache: 'no-store' })
      );
    });
  });
});
