import { afterEach, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DatabaseHostingPanel } from './DatabaseHostingPanel';
afterEach(() => {
  vi.unstubAllGlobals();
});
const node = 'a'.repeat(24);
const base = {
  enabled: false,
  connected: false,
  available: true,
  phase: 'disabled',
  generation: null,
  interfaces: ['192.0.2.4'],
  endpointCount: 0,
};
it('asks before setup and opens the correct host, configures a hub address, then disables', async () => {
  const calls: unknown[] = [];
  let data: Record<string, unknown> = { ...base };
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  vi.stubGlobal('confirm', confirm);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, opts: RequestInit) => {
      expect(url).toContain(node);
      if (opts.method === 'POST') {
        const body = JSON.parse(String(opts.body));
        calls.push(body);
        if (body.action === 'enable')
          data = {
            ...base,
            enabled: true,
            connected: true,
            phase: 'ready',
            generation: 'one',
            localBackup: true,
          };
        if (body.action === 'gateway') data = { ...data, bind: body.bind };
        if (body.action === 'disable') data = { ...base };
      }
      return { ok: true, json: async () => data };
    })
  );
  render(<DatabaseHostingPanel nodeId={node} />);
  const enable = await screen.findByRole('button', { name: 'Enable database hosting' });
  fireEvent.click(enable);
  expect(calls).toHaveLength(0);
  fireEvent.click(enable);
  expect((await screen.findByRole('link', { name: 'Manage databases' })).getAttribute('href')).toBe(
    '/databases?nodeId=' + node
  );
  expect(screen.getByText(/independent off-host/)).toBeDefined();
  fireEvent.change(screen.getByLabelText('Hub interface'), { target: { value: '192.0.2.4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Configure gateway' }));
  await screen.findByText(/Hub interface ·/);
  fireEvent.click(screen.getByRole('button', { name: 'Disable hosting' }));
  await waitFor(() =>
    expect(calls).toEqual([
      { action: 'enable', generation: null },
      { action: 'gateway', generation: 'one', bind: '192.0.2.4' },
      { action: 'disable', generation: 'one' },
    ])
  );
});
it('explains missing agent capability and disables setup', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ ...base, phase: 'agent', available: false }),
    }))
  );
  render(<DatabaseHostingPanel nodeId={node} />);
  expect(await screen.findByText(/Update the Fleet agent/)).toBeDefined();
  expect(
    (screen.getByRole('button', { name: 'Enable database hosting' }) as HTMLButtonElement).disabled
  ).toBe(true);
});
