import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { AccessPolicyEditor } from './AccessPolicyEditor';

describe('AccessPolicyEditor', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders existing policies', async () => {
    const policies = [
      {
        _id: 'p1',
        name: 'Admins only',
        mode: 'ip_allowlist',
        ipAllowlist: ['10.0.0.0/8'],
        allowedUserRoles: ['admin'],
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ policies }),
      })
    );

    await act(async () => {
      render(<AccessPolicyEditor />);
    });

    await waitFor(() => {
      expect(screen.getByText('Admins only')).toBeDefined();
    });
    expect(screen.getByText('ip_allowlist')).toBeDefined();
  });

  it('New policy form submits to POST', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({ policy: { _id: 'new', name: 'X' } }),
        };
      }
      return { ok: true, json: async () => ({ policies: [] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      render(<AccessPolicyEditor />);
    });

    await waitFor(() => {
      expect(screen.getByText('New policy')).toBeDefined();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('New policy'));
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Name'), {
        target: { value: 'Ops' },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Create policy'));
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            url === '/api/fleet/access-policies' &&
            (init as { method?: string } | undefined)?.method === 'POST'
        )
      ).toBe(true);
    });
  });

  it('renders access policies as compact semantic cards on mobile', async () => {
    const policyName = 'Production-operators-with-a-very-long-policy-name';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          policies: [
            {
              _id: 'p-mobile-1',
              name: policyName,
              mode: 'servermon_auth',
              ipAllowlist: ['10.0.0.0/8', '192.168.1.0/24'],
              allowedUserRoles: ['admin'],
            },
          ],
        }),
      })
    );

    await act(async () => {
      render(<AccessPolicyEditor />);
    });

    const table = await screen.findByRole('table', { name: 'Access policies' });
    expect(table.className).toContain('max-md:block');

    const headerButton = screen.getByRole('button', { name: 'New policy' });
    expect(headerButton.className).toContain('max-md:min-h-[44px]');
    expect(headerButton.parentElement?.className).toContain('flex-wrap');

    const nameCell = screen.getByRole('rowheader', { name: policyName });
    expect(nameCell.className).toContain('max-md:col-span-full');
    expect(nameCell.className).toContain('max-md:break-words');

    const row = nameCell.closest('tr');
    expect(row).not.toBeNull();
    expect(row?.className).toContain('max-md:grid');
    expect(row?.className).toContain('max-md:grid-cols-2');

    const modeCell = screen.getByText('servermon_auth').closest('td');
    expect(modeCell?.className).toContain('max-md:col-span-full');
    expect(modeCell?.className).toContain('max-md:break-all');
    expect(modeCell?.querySelector('span[aria-hidden="true"]')?.textContent).toBe('Mode');

    const ipsCell = screen.getByText('2').closest('td');
    expect(ipsCell?.className).toContain('max-md:col-start-1');
    expect(ipsCell?.querySelector('span[aria-hidden="true"]')?.textContent).toBe('IPs');

    const rolesCell = screen.getByText('1').closest('td');
    expect(rolesCell?.className).toContain('max-md:col-start-2');
    expect(rolesCell?.querySelector('span[aria-hidden="true"]')?.textContent).toBe('Roles');

    const editButton = screen.getByRole('button', { name: 'Edit' });
    expect(editButton.className).toContain('max-md:min-h-[44px]');
    expect(editButton.className).toContain('max-md:min-w-[44px]');

    const deleteButton = screen.getByRole('button', { name: `Delete policy ${policyName}` });
    expect(deleteButton.className).toContain('max-md:min-h-[44px]');
    expect(deleteButton.className).toContain('max-md:min-w-[44px]');
  });
});
