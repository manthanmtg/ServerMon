import { render, screen, fireEvent, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CliTokenSettings from './CliTokenSettings';

const metadata = {
  id: 'ci',
  name: 'CI',
  createdAt: '2026-12-07T00:00:00.000Z',
  expiresAt: '2027-01-06T00:00:00.000Z',
  revision: '17a99de1-3140-4178-8ab7-3f29ea30a631',
  lifetimeDays: 30,
  status: 'active',
};

afterEach(() => vi.unstubAllGlobals());

describe('CLI token settings card', () => {
  it('shows a new token once and supports confirming revocation', async () => {
    const token = 'servermon_pat_' + 'a'.repeat(43);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ tokens: [], environmentToken: null }))
      .mockResolvedValueOnce(
        Response.json(
          {
            metadata: {
              ...metadata,
              permissions: ['read', 'write', 'execute'],
              scriptRunnerRead: true,
            },
            token,
          },
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(Response.json({ metadata: { ...metadata, status: 'revoked' } }));
    vi.stubGlobal('fetch', fetch);

    render(<CliTokenSettings />);
    fireEvent.change(await screen.findByLabelText('Token name'), { target: { value: 'CI' } });
    expect(screen.getByRole('checkbox', { name: 'Read' })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Write' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Execute' }));
    fireEvent.click(screen.getByLabelText('Include Script Runner read access'));
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByDisplayValue(token)).toBeInTheDocument();
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
      permissions: ['read', 'write', 'execute'],
      scriptRunnerRead: true,
    });
    expect(screen.getByText('Script Runner')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide token' }));
    expect(screen.queryByDisplayValue(token)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke CI' }));
    const confirmation = screen.getByRole('alertdialog');
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Revoke token' }));
    expect(await screen.findByText('Revoked')).toBeInTheDocument();
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
      action: 'revoke',
      id: metadata.id,
      revision: metadata.revision,
    });
  });
});
