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
  it('confirms linking a legacy token before showing owner approval, without revealing a credential', async () => {
    const row = { ...metadata, permissions: ['read', 'execute'] };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ tokens: [{ ...row, unlinked: true }], environmentToken: null })
      )
      .mockResolvedValueOnce(Response.json({ metadata: row }));
    vi.stubGlobal('fetch', fetch);
    render(<CliTokenSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Link to my account' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Anyone with this token');
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Link to my account' }));
    expect(
      await screen.findByRole('button', { name: 'Approve database operations' })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('New CLI token')).not.toBeInTheDocument();
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      action: 'link-account',
      id: row.id,
      revision: row.revision,
    });
  });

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
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByDisplayValue(token)).toBeInTheDocument();
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
      permissions: ['read', 'write', 'execute'],
    });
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

  it('opens the CLI help modal with install, usage, and update commands', async () => {
    const installCommand =
      'curl -fsSL https://servermon.example/cli/install.sh | sh -s -- https://servermon.example';
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ tokens: [], environmentToken: null }))
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          data: { version: '0.1.0', installCommand, bundleSha256: 'ab'.repeat(32) },
        })
      );
    vi.stubGlobal('fetch', fetch);
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<CliTokenSettings />);
    fireEvent.click(
      await screen.findByRole('button', { name: /how to install, update, and use the cli/i })
    );
    expect(
      await screen.findByRole('dialog', { name: /install and use the cli/i })
    ).toBeInTheDocument();
    expect(await screen.findByText(installCommand)).toBeInTheDocument();
    expect(screen.getByText('servermon update-self')).toBeInTheDocument();
    expect(screen.getByText('servermon run apps deploy <slug> -y')).toBeInTheDocument();
    expect(screen.getByText(/sha256 abababababababab…/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Copy command: servermon update-self'));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('servermon update-self'));
  });
});
