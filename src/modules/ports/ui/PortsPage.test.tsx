import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import PortsPage, { getFilteredListeningPorts } from './PortsPage';
import type { PortsSnapshot } from '../types';

const mockSnapshot: PortsSnapshot = {
  timestamp: new Date().toISOString(),
  source: 'live',
  listening: [
    {
      protocol: 'tcp',
      port: 80,
      address: '0.0.0.0',
      pid: 1234,
      process: 'nginx',
      user: 'root',
      state: 'LISTEN',
      family: 'IPv4',
    },
    {
      protocol: 'udp',
      port: 53,
      address: '127.0.0.1',
      pid: 567,
      process: 'systemd-resolved',
      user: 'systemd-resolve',
      state: '-',
      family: 'IPv4',
    },
  ],
  summary: {
    totalListening: 2,
    tcpCount: 1,
    udpCount: 1,
    uniqueProcesses: 2,
  },
  firewall: {
    available: true,
    backend: 'ufw',
    enabled: true,
    rules: [
      {
        chain: 'ALLOW',
        action: 'ALLOW',
        protocol: 'tcp',
        port: '22',
        source: 'Any',
        destination: 'Any',
        raw: '22/tcp ALLOW Any',
      },
    ],
  },
};

describe('PortsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/modules/ports') {
        return Promise.resolve({
          ok: true,
          json: async () => mockSnapshot,
        } as Response);
      }
      if (url.includes('/api/modules/ports/check')) {
        const urlObj = new URL(url, 'http://localhost');
        const port = urlObj.searchParams.get('port');
        return Promise.resolve({
          ok: true,
          json: async () => ({
            port: parseInt(port || '0'),
            available: port !== '80',
            process: port === '80' ? 'nginx' : undefined,
          }),
        } as Response);
      }
      return Promise.reject(new Error('URL not mocked'));
    });
  });

  const renderPage = async () => {
    let result: ReturnType<typeof render>;
    await act(async () => {
      result = render(<PortsPage />);
    });
    return result!;
  };

  it('renders loading state initially', async () => {
    let resolveFetch: (value: Response | PromiseLike<Response>) => void;
    global.fetch = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    const { container } = render(<PortsPage />);
    expect(container.querySelector('.animate-spin')).toBeTruthy();

    await act(async () => {
      resolveFetch({
        ok: true,
        json: async () => mockSnapshot,
      } as Response);
    });

    await waitFor(() => expect(container.querySelector('.animate-spin')).toBeNull());
  });

  it('renders summary cards correctly', async () => {
    await renderPage();
    await waitFor(() => {
      expect(screen.getAllByText('Listening Ports').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('TCP Ports')).toBeTruthy();
      expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText('2').length).toBeGreaterThanOrEqual(2);
    });
  });

  it('filters listening ports by search', async () => {
    await renderPage();
    const searchInput = screen.getByPlaceholderText('Search ports...');

    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'nginx' } });
    });

    await waitFor(() => {
      expect(screen.getByText('80')).toBeTruthy();
      expect(screen.queryByText('53')).toBeNull();
    });
  });

  it('filters listening ports by protocol', async () => {
    await renderPage();
    const udpButton = screen.getByRole('button', { name: 'UDP' });

    await act(async () => {
      fireEvent.click(udpButton);
    });

    await waitFor(() => {
      expect(screen.getByText('53')).toBeTruthy();
      expect(screen.queryByText('80')).toBeNull();
    });
  });

  it('marks the active protocol filter as pressed', async () => {
    await renderPage();
    const allButton = screen.getByRole('button', { name: 'ALL' });
    const tcpButton = screen.getByRole('button', { name: 'TCP' });

    expect(allButton).toHaveAttribute('aria-pressed', 'true');
    expect(tcpButton).toHaveAttribute('aria-pressed', 'false');

    await act(async () => {
      fireEvent.click(tcpButton);
    });

    expect(allButton).toHaveAttribute('aria-pressed', 'false');
    expect(tcpButton).toHaveAttribute('aria-pressed', 'true');
  });

  it('checks port availability', async () => {
    await renderPage();
    const checkInput = screen.getByPlaceholderText(/Enter port number/i);
    const checkButton = screen.getByRole('button', { name: 'Check' });

    await act(async () => {
      fireEvent.change(checkInput, { target: { value: '80' } });
      fireEvent.click(checkButton);
    });

    await waitFor(() => {
      expect(screen.getByText(/Port 80 is in use by nginx/i)).toBeTruthy();
    });

    await act(async () => {
      fireEvent.change(checkInput, { target: { value: '8080' } });
      fireEvent.click(checkButton);
    });

    await waitFor(() => {
      expect(screen.getByText(/Port 8080 is available/i)).toBeTruthy();
    });
  });

  it('provides accessible names for port filter inputs', async () => {
    await renderPage();

    expect(screen.getByRole('spinbutton', { name: /port number/i })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /search listening ports/i })).toBeTruthy();
  });

  it('renders firewall rules', async () => {
    await renderPage();
    await waitFor(() => {
      const heading = screen.getByText('Firewall Rules');
      expect(heading).toBeTruthy();
      expect(heading.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
      const table = screen.getByRole('table', { name: 'Firewall rules' });
      expect(table).toBeTruthy();
      for (const name of ['Rule', 'Action', 'Source']) {
        expect(screen.getByRole('columnheader', { name })).toHaveAttribute('scope', 'col');
      }
      expect(screen.getByText('22')).toBeTruthy();
      expect(screen.getAllByText('ALLOW').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('filters and sorts listening ports without mutating the snapshot', () => {
    const listening: PortsSnapshot['listening'] = [
      { ...mockSnapshot.listening[0], port: 443, process: 'nginx' },
      { ...mockSnapshot.listening[1], port: 53, process: 'systemd-resolved' },
      { ...mockSnapshot.listening[0], port: 80, process: 'caddy' },
    ];

    const filtered = getFilteredListeningPorts(listening, 'tcp', 'http');

    expect(filtered.map((port) => port.port)).toEqual([80, 443]);
    expect(listening.map((port) => port.port)).toEqual([443, 53, 80]);
  });

  it('filters listening ports by visible user and state columns', () => {
    const listening: PortsSnapshot['listening'] = [
      { ...mockSnapshot.listening[0], port: 443, user: 'www-data', state: 'LISTEN' },
      { ...mockSnapshot.listening[1], port: 53, user: 'systemd-resolve', state: 'OPEN' },
    ];

    expect(
      getFilteredListeningPorts(listening, 'all', 'www-data').map((port) => port.port)
    ).toEqual([443]);
    expect(getFilteredListeningPorts(listening, 'all', 'open').map((port) => port.port)).toEqual([
      53,
    ]);
  });

  it('renders listening ports as compact stacked cards below md', async () => {
    global.fetch = vi.fn().mockImplementation((url) => {
      if (url === '/api/modules/ports') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ...mockSnapshot,
            listening: [
              mockSnapshot.listening[0],
              { ...mockSnapshot.listening[1], port: 12345, process: 'custom-daemon' },
            ],
          }),
        } as Response);
      }
      return Promise.reject(new Error('URL not mocked'));
    });

    await renderPage();

    const table = screen.getByRole('table', { name: 'Listening ports' });
    expect(table).toHaveClass('max-md:block');

    const header = table.querySelector('thead');
    expect(header).toHaveClass('max-md:sr-only');

    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveClass('max-md:grid');
    expect(rows[1]).toHaveClass('max-md:grid');

    // Sorted by port: rows[0] is port 80 (well-known HTTP), rows[1] is port 12345 (no well-known service)
    expect(rows[0].querySelectorAll('td')[1]).not.toHaveClass('max-md:hidden');
    expect(rows[0].querySelectorAll('td')[4]).not.toHaveClass('max-md:col-span-full');
    expect(rows[1].querySelectorAll('td')[1]).toHaveClass('max-md:hidden');
    expect(rows[1].querySelectorAll('td')[4]).toHaveClass('max-md:col-span-full');
  });

  it('renders firewall rules as compact stacked cards below md', async () => {
    await renderPage();

    const table = screen.getByRole('table', { name: 'Firewall rules' });
    expect(table).toHaveClass('max-md:block');

    const header = table.querySelector('thead');
    expect(header).toHaveClass('max-md:sr-only');

    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveClass('max-md:grid');

    const cells = rows[0].querySelectorAll('td');
    expect(cells[0]).toHaveClass('max-md:break-words');
    expect(cells[1]).toHaveClass('max-md:justify-self-end');
    expect(cells[2]).toHaveClass('max-md:col-span-full', 'max-md:break-all');
  });
});
