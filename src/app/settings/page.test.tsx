import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import SettingsPage from './page';

// ---- Mocks ----

vi.mock('@/components/layout/ProShell', () => ({
  default: ({ children, title }: { children: React.ReactNode; title: string }) => (
    <div data-testid="pro-shell">
      <span data-testid="title">{title}</span>
      {children}
    </div>
  ),
}));

const mockUseIsMobile = vi.fn(() => false);
vi.mock('@/lib/useIsMobile', () => ({
  useIsMobile: () => mockUseIsMobile(),
}));

const mockSetTheme = vi.fn();
vi.mock('@/lib/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      id: 'dark',
      name: 'Dark',
      type: 'dark',
      colors: {
        primary: '#6366f1',
        secondary: '#4f46e5',
        accent: '#818cf8',
        background: '#0f172a',
        border: '#1e293b',
      },
    },
    setTheme: mockSetTheme,
    availableThemes: [
      {
        id: 'dark',
        name: 'Dark',
        type: 'dark',
        colors: {
          primary: '#6366f1',
          secondary: '#4f46e5',
          accent: '#818cf8',
          background: '#0f172a',
          border: '#1e293b',
        },
      },
      {
        id: 'light',
        name: 'Light',
        type: 'light',
        colors: {
          primary: '#4f46e5',
          secondary: '#6366f1',
          accent: '#818cf8',
          background: '#ffffff',
          border: '#e2e8f0',
        },
      },
    ],
  }),
}));

const mockUpdateSettings = vi.fn();
vi.mock('@/lib/BrandContext', () => ({
  useBrand: () => ({
    settings: { pageTitle: 'ServerMon', logoBase64: '' },
    updateSettings: mockUpdateSettings,
  }),
}));

const mockToast = vi.fn();
vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ toast: mockToast }),
  ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/modules/security/ui/PasskeySettings', () => ({
  default: () => <div data-testid="passkey-settings">PasskeySettings</div>,
}));

vi.mock('@/components/settings/UpdateHistoryModal', () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="update-history-modal">
      <button onClick={onClose}>Close History</button>
    </div>
  ),
}));

vi.mock('@/components/settings/QuickAccessSettings', () => ({
  default: () => <div data-testid="quick-access-settings">QuickAccessSettings</div>,
}));

vi.mock('@/components/settings/CliTokenSettings', () => ({
  default: () => <div>CLI access</div>,
}));

vi.mock('@/components/ui/ConfirmationModal', () => ({
  default: ({
    isOpen,
    onConfirm,
    onCancel,
    title,
  }: {
    isOpen: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    title: string;
  }) =>
    isOpen ? (
      <div data-testid="confirmation-modal">
        <span>{title}</span>
        <button onClick={onConfirm}>Confirm</button>
        <button onClick={onCancel}>Cancel</button>
      </div>
    ) : null,
}));

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ modules: [] }),
    });
  });

  it('includes the CLI access settings card', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByText('CLI access')).toBeInTheDocument();
  });

  it('renders within ProShell with correct title', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByTestId('title').textContent).toBe('Settings');
  });

  it('renders the Appearance section', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByText('Appearance')).toBeDefined();
    expect(screen.getByText('Choose a theme for the interface')).toBeDefined();
  });

  it('renders available themes', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByText('Dark')).toBeDefined();
    expect(screen.getByText('Light')).toBeDefined();
  });

  it('calls setTheme when a theme is clicked', async () => {
    await act(async () => render(<SettingsPage />));

    const lightThemeButton = screen.getByText('Light').closest('button');
    expect(lightThemeButton).not.toBeNull();
    fireEvent.click(lightThemeButton!);

    expect(mockSetTheme).toHaveBeenCalledWith('light');
  });

  it('renders the Modules section', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByText('Modules')).toBeDefined();
  });

  it('shows "No modules installed" when modules list is empty', async () => {
    await act(async () => render(<SettingsPage />));
    await waitFor(() => {
      expect(screen.getByText('No modules installed')).toBeDefined();
    });
  });

  it('renders modules fetched from API', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({
        modules: [
          { id: 'metrics', name: 'Metrics', description: 'System metrics' },
          { id: 'terminal', name: 'Terminal' },
        ],
      }),
    });

    await act(async () => render(<SettingsPage />));

    await waitFor(() => {
      expect(screen.getByText('Metrics')).toBeDefined();
      expect(screen.getByText('Terminal')).toBeDefined();
    });
  });

  it('uses module id as fallback description when description is absent', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({
        modules: [{ id: 'terminal', name: 'Terminal' }],
      }),
    });

    await act(async () => render(<SettingsPage />));

    await waitFor(() => {
      expect(screen.getByText('terminal module')).toBeDefined();
    });
  });

  it('renders the Security section with expected values', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByText('Argon2id')).toBeDefined();
    expect(screen.getByText('2 hours')).toBeDefined();
  });

  it('renders PasskeySettings component', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByTestId('passkey-settings')).toBeDefined();
  });

  it('renders QuickAccessSettings component', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByTestId('quick-access-settings')).toBeDefined();
  });

  it('renders Branding section with page title input', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByText('Branding')).toBeDefined();
    const titleInput = screen.getByPlaceholderText('e.g. MyServer') as HTMLInputElement;
    expect(titleInput.value).toBe('ServerMon');
  });

  it('saves branding changes on button click', async () => {
    mockUpdateSettings.mockResolvedValue(undefined);

    await act(async () => render(<SettingsPage />));

    // Click Save with the existing title (no change needed to verify the call path)
    await act(async () => {
      fireEvent.click(screen.getByText('Save Branding Changes'));
    });

    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalledWith(expect.objectContaining({ logoBase64: '' }));
    });

    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Branding Updated', variant: 'success' })
    );
  });

  it('shows error toast when saving branding fails', async () => {
    mockUpdateSettings.mockRejectedValue(new Error('Network error'));

    await act(async () => render(<SettingsPage />));

    await act(async () => {
      fireEvent.click(screen.getByText('Save Branding Changes'));
    });

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Error', variant: 'destructive' })
      );
    });
  });

  it('opens update history modal when history button is clicked', async () => {
    await act(async () => render(<SettingsPage />));

    const historyButton = screen.getByTitle('View update history');
    await act(async () => {
      fireEvent.click(historyButton);
    });

    expect(screen.getByTestId('update-history-modal')).toBeDefined();
  });

  it('closes update history modal', async () => {
    await act(async () => render(<SettingsPage />));

    fireEvent.click(screen.getByTitle('View update history'));
    await waitFor(() => expect(screen.getByTestId('update-history-modal')).toBeDefined());

    fireEvent.click(screen.getByText('Close History'));
    await waitFor(() => expect(screen.queryByTestId('update-history-modal')).toBeNull());
  });

  it('shows confirmation modal when ServerMon update button is clicked', async () => {
    await act(async () => render(<SettingsPage />));

    const updateButton = screen.getByText('Update ServerMon');
    await act(async () => {
      fireEvent.click(updateButton);
    });

    expect(screen.getByTestId('confirmation-modal')).toBeDefined();
    expect(screen.getByText('Update ServerMon App')).toBeDefined();
  });

  it('cancels ServerMon update from confirmation modal', async () => {
    await act(async () => render(<SettingsPage />));

    fireEvent.click(screen.getByText('Update ServerMon'));
    await waitFor(() => expect(screen.getByTestId('confirmation-modal')).toBeDefined());

    fireEvent.click(screen.getByText('Cancel'));
    await waitFor(() => expect(screen.queryByTestId('confirmation-modal')).toBeNull());
  });

  it('triggers ServerMon update when confirmed', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(
      (url: string, opts?: RequestInit) => {
        if (url === '/api/modules/updates/run' && opts?.method === 'POST') {
          return Promise.resolve({
            ok: true,
            json: async () => ({ success: true, pid: 12345, runId: 'servermon-run' }),
          });
        }

        if (url === '/api/modules/updates/agent') {
          return Promise.resolve({
            ok: true,
            json: async () => ({ agent: null }),
          });
        }

        return Promise.resolve({
          ok: true,
          json: async () => ({ modules: [] }),
        });
      }
    );

    await act(async () => render(<SettingsPage />));

    fireEvent.click(screen.getByText('Update ServerMon'));
    await waitFor(() => expect(screen.getByTestId('confirmation-modal')).toBeDefined());

    await act(async () => {
      fireEvent.click(screen.getByText('Confirm'));
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/modules/updates/run',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ type: 'servermon' }),
      })
    );
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'ServerMon update started', variant: 'success' })
      );
    });
  });

  it('shows error toast when ServerMon update fails', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(
      (url: string, opts?: RequestInit) => {
        if (url === '/api/modules/updates/run' && opts?.method === 'POST') {
          return Promise.resolve({
            ok: false,
            json: async () => ({ error: 'Permission denied' }),
          });
        }

        if (url === '/api/modules/updates/agent') {
          return Promise.resolve({
            ok: true,
            json: async () => ({ agent: null }),
          });
        }

        return Promise.resolve({
          ok: false,
          json: async () => ({ modules: [] }),
        });
      }
    );

    await act(async () => render(<SettingsPage />));

    fireEvent.click(screen.getByText('Update ServerMon'));
    await waitFor(() => expect(screen.getByTestId('confirmation-modal')).toBeDefined());

    await act(async () => {
      fireEvent.click(screen.getByText('Confirm'));
    });

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Update failed', variant: 'destructive' })
      );
    });
  });

  it('renders About section with version info', async () => {
    await act(async () => render(<SettingsPage />));
    expect(screen.getByText('Version')).toBeDefined();
    expect(screen.getByText('1.0.0')).toBeDefined();
    expect(screen.getByText('Next.js')).toBeDefined();
    expect(screen.getByText('MongoDB')).toBeDefined();
  });

  it('renders ServerMon service controls in settings', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url === '/api/system/update/auto?type=servermon') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            settings: { enabled: true, time: '03:00', timezone: 'Asia/Kolkata' },
            schedule: {
              enabled: true,
              nextRunAt: '2026-04-26T21:30:00.000Z',
              localDate: '2026-04-27',
              localTime: '03:00',
              timezone: 'Asia/Kolkata',
            },
            readiness: {
              target: 'servermon',
              ready: true,
              installed: true,
              state: 'ready',
              installMode: 'release',
              versionTarget: 'latest',
              managedAvailable: true,
            },
          }),
        });
      }
      if (url === '/api/system/update/auto?type=agent') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            settings: { enabled: true, time: '03:00', timezone: 'Asia/Kolkata' },
            schedule: {
              enabled: true,
              nextRunAt: '2026-04-26T21:30:00.000Z',
              localDate: '2026-04-27',
              localTime: '03:00',
              timezone: 'Asia/Kolkata',
            },
            readiness: {
              target: 'agent',
              ready: true,
              installed: true,
              state: 'ready',
              installMode: 'source',
              managedAvailable: true,
            },
          }),
        });
      }
      if (url === '/api/modules/updates/agent') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            agent: {
              serviceName: 'servermon-agent.service',
              installed: true,
              active: true,
              enabled: true,
              installMode: 'source',
              repoDir: '/opt/servermon-agent/source',
              updateSupported: true,
            },
          }),
        });
      }

      return Promise.resolve({
        ok: true,
        json: async () => ({ modules: [] }),
      });
    });

    await act(async () => render(<SettingsPage />));

    expect(screen.getByText('ServerMon Updates')).toBeDefined();
    await waitFor(() => expect(screen.getByText('ServerMon App')).toBeDefined());
    expect(screen.getByText('Agent Updates')).toBeDefined();
    expect(screen.getAllByText('Enabled at 03:00 AM').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('IST').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('App History')).toBeDefined();
    expect(screen.getByText('Agent History')).toBeDefined();
    await waitFor(() => expect(screen.getByText('Agent Installed')).toBeDefined());
    expect(screen.getByText('Release Mode')).toBeDefined();
    expect(screen.getByText('latest')).toBeDefined();
    expect(screen.getByText('Source Mode')).toBeDefined();
    expect(screen.getByText('/opt/servermon-agent/source')).toBeDefined();
  });

  it('keeps the agent updates card compact when the agent is not installed', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url === '/api/system/update/auto?type=servermon') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            settings: { enabled: true, time: '03:00', timezone: 'Asia/Kolkata' },
            schedule: { nextRunAt: '2026-04-26T21:30:00.000Z' },
            readiness: {
              target: 'servermon',
              ready: true,
              installed: true,
              state: 'ready',
              installMode: 'release',
              versionTarget: 'latest',
              managedAvailable: true,
            },
          }),
        });
      }
      if (url === '/api/system/update/auto?type=agent') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            settings: { enabled: false, time: '03:00', timezone: 'UTC' },
            schedule: { nextRunAt: null },
          }),
        });
      }
      if (url === '/api/modules/updates/agent') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ agent: null }),
        });
      }

      return Promise.resolve({
        ok: true,
        json: async () => ({ modules: [] }),
      });
    });

    await act(async () => render(<SettingsPage />));

    await waitFor(() => expect(screen.getByText('Agent Not Installed')).toBeDefined());
    expect(screen.queryByText('ServerMon Agent')).toBeNull();
    expect(screen.queryByText('Configure Agent Schedule')).toBeNull();
    expect(screen.queryByText('Agent History')).toBeNull();
    expect(screen.queryByText('Update Agent')).toBeNull();
    expect(screen.queryByText('Service:')).toBeNull();
    expect(screen.getByText('Refresh Agent')).toBeDefined();
  });

  it('anchors the disabled auto-update switch thumb on the left', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url === '/api/system/update/auto?type=servermon') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            settings: { enabled: false, time: '03:00', timezone: 'UTC' },
            schedule: { nextRunAt: null },
          }),
        });
      }
      if (url === '/api/system/update/auto?type=agent') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            settings: { enabled: false, time: '03:00', timezone: 'UTC' },
            schedule: { nextRunAt: null },
          }),
        });
      }
      if (url === '/api/modules/updates/agent') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ agent: null }),
        });
      }

      return Promise.resolve({
        ok: true,
        json: async () => ({ modules: [] }),
      });
    });

    await act(async () => render(<SettingsPage />));

    const switchButton = await screen.findByRole('switch', {
      name: 'Toggle ServerMon app auto-update',
    });
    expect(switchButton).toHaveAttribute('aria-checked', 'false');
    expect(switchButton.firstElementChild).toHaveClass('left-0', 'translate-x-1');
  });

  it('opens and saves the local auto-update schedule modal with time and timezone dropdowns', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockImplementation(
      (url: string, opts?: RequestInit) => {
        if (url === '/api/system/update/auto?type=servermon' && opts?.method === 'PATCH') {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              settings: { enabled: false, time: '04:30', timezone: 'Asia/Kolkata' },
              schedule: {
                enabled: false,
                nextRunAt: null,
                localDate: '',
                localTime: '',
                timezone: 'Asia/Kolkata',
              },
            }),
          });
        }
        if (url === '/api/system/update/auto?type=servermon') {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              settings: { enabled: true, time: '03:00', timezone: 'Asia/Kolkata' },
              schedule: {
                enabled: true,
                nextRunAt: '2026-04-26T21:30:00.000Z',
                localDate: '2026-04-27',
                localTime: '03:00',
                timezone: 'Asia/Kolkata',
              },
            }),
          });
        }
        if (url === '/api/system/update/auto?type=agent') {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              settings: { enabled: false, time: '03:00', timezone: 'Asia/Kolkata' },
              schedule: {
                enabled: false,
                nextRunAt: null,
                localDate: '',
                localTime: '',
                timezone: 'Asia/Kolkata',
              },
            }),
          });
        }
        if (url === '/api/modules/updates/agent') {
          return Promise.resolve({
            ok: true,
            json: async () => ({ agent: null }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ modules: [] }),
        });
      }
    );

    await act(async () => render(<SettingsPage />));

    await waitFor(() => expect(screen.getByText('Configure App Schedule')).toBeDefined());
    fireEvent.click(screen.getByText('Configure App Schedule'));

    await waitFor(() =>
      expect(screen.getByText('ServerMon App Auto-Update Schedule')).toBeDefined()
    );
    fireEvent.click(screen.getByLabelText('Enable ServerMon app auto-update'));
    const hourSelect = screen.getByRole('combobox', { name: 'Daily hour' });
    const minuteSelect = screen.getByRole('combobox', { name: 'Daily minute' });
    const periodSelect = screen.getByRole('combobox', { name: 'Daily period' });
    expect(hourSelect.parentElement).toHaveClass(
      'grid-cols-1',
      'sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_96px]'
    );
    expect(hourSelect).toHaveValue('03');
    expect(minuteSelect).toHaveValue('00');
    expect(periodSelect).toHaveValue('AM');
    fireEvent.change(hourSelect, { target: { value: '04' } });
    fireEvent.change(minuteSelect, { target: { value: '30' } });
    fireEvent.change(periodSelect, { target: { value: 'AM' } });
    const timezoneSelect = screen.getByRole('combobox', { name: 'Timezone' });
    expect(timezoneSelect).toBeDefined();
    expect(screen.getByRole('option', { name: /IST/ })).toBeDefined();
    expect(screen.getByRole('option', { name: /PST/ })).toBeDefined();
    fireEvent.change(timezoneSelect, { target: { value: 'Asia/Kolkata' } });

    await act(async () => {
      fireEvent.click(screen.getByText('Save Schedule'));
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/system/update/auto?type=servermon',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ enabled: false, time: '04:30', timezone: 'Asia/Kolkata' }),
      })
    );
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Auto-update schedule saved', variant: 'success' })
      );
    });
  });

  it('opens update history from the ServerMon Services card', async () => {
    await act(async () => render(<SettingsPage />));

    await act(async () => {
      fireEvent.click(screen.getByText('App History'));
    });

    expect(screen.getByTestId('update-history-modal')).toBeDefined();
  });

  it('shows a compact settings index on mobile and navigates into sections with URL sync', async () => {
    mockUseIsMobile.mockReturnValue(true);
    window.history.replaceState(null, '', '/settings');

    await act(async () => render(<SettingsPage />));

    expect(screen.getByRole('button', { name: /Appearance/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /Updates & Services/i })).toBeDefined();
    expect(screen.queryByLabelText('Select Dark theme')).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Appearance/i }));
    });

    expect(window.location.search).toContain('section=appearance');
    expect(screen.getByLabelText('Select Dark theme')).toBeDefined();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /All settings/i }));
    });

    expect(window.location.search).toBe('');
    expect(screen.getByRole('button', { name: /Branding/i })).toBeDefined();
    mockUseIsMobile.mockReturnValue(false);
  });
});
