import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { OrcaSetup, verifyGateway } from './OrcaSetup';

const client = 'https://legion-orca.hub.example.org';
const hub = 'https://hub.example.org/orca/fleet?server=legion-servermon.hub.example.org';
afterEach(() => vi.unstubAllGlobals());

it('requires account selection, explains the empty home and carries the boot preference', () => {
  const install = vi.fn();
  render(
    <OrcaSetup
      setup={{ users: ['developer', 'servermon-orca'], client, hub }}
      busy={false}
      error=""
      install={install}
      retry={vi.fn()}
    />
  );
  const button = screen.getByRole('button', { name: 'Install & start Orca' });
  expect(button).toBeDisabled();
  const account = screen.getByLabelText('Linux account');
  fireEvent.change(account, { target: { value: 'servermon-orca' } });
  expect(screen.getByText(/separate home/)).toBeInTheDocument();
  fireEvent.change(account, { target: { value: 'developer' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button);
  expect(install).toHaveBeenCalledWith('developer', false);
});

it('offers a fresh check when the helper is unavailable', () => {
  const retry = vi.fn();
  render(
    <OrcaSetup
      setup={{ users: [], client, issue: 'Helper unavailable' }}
      busy={false}
      error=""
      install={vi.fn()}
      retry={retry}
    />
  );
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  expect(retry).toHaveBeenCalledOnce();
});

it('rejects a different gateway and never sends credentials in the probe', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, text: async () => 'other' })
    .mockResolvedValueOnce({ ok: true, text: async () => 'proof' });
  vi.stubGlobal('fetch', fetcher);
  const state = { guided: true, client, gateway: { nonce: 'challenge', expected: 'proof' } };
  expect(await verifyGateway({ ...state, gateway: null })).toBe(false);
  expect(await verifyGateway(state)).toBe(false);
  expect(await verifyGateway(state)).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenCalledWith(
    client + '/verify/challenge',
    expect.objectContaining({ credentials: 'omit', redirect: 'error', cache: 'no-store' })
  );
});
