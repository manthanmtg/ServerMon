import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { GatewayStep, OrcaSetup, verifyGateway } from './OrcaSetup';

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

it('never preselects root and clears its confirmation when changing accounts', () => {
  const install = vi.fn();
  const props = { busy: false, error: '', install, retry: vi.fn() };
  const { rerender } = render(<OrcaSetup setup={{ users: ['root'], client }} {...props} />);
  const account = screen.getByLabelText('Linux account');
  const button = screen.getByRole('button', { name: 'Install & start Orca' });
  expect(account).toHaveValue('');
  expect(button).toBeDisabled();
  rerender(<OrcaSetup setup={{ users: ['developer', 'root'], client }} {...props} />);
  fireEvent.change(account, { target: { value: 'root' } });
  expect(screen.getByText(/read secrets/)).toBeInTheDocument();
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/run Orca as root/));
  fireEvent.change(account, { target: { value: 'developer' } });
  fireEvent.change(account, { target: { value: 'root' } });
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/run Orca as root/));
  fireEvent.click(button);
  expect(install).toHaveBeenCalledWith('root', true, true);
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

it('opens the Fleet approval link with noopener and noreferrer', () => {
  render(
    <GatewayStep
      state={{ guided: true, client, hub, gateway: { nonce: 'challenge', expected: 'proof' } }}
      checking={false}
    />
  );
  const link = screen.getByRole('link', { name: /Approve in Fleet/ });
  expect(link).toHaveAttribute('href', hub);
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
});
