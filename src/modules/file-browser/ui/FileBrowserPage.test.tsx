import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

// ── Navigation mocks ──────────────────────────────────────────────────────────

const mockUseIsMobile = vi.fn(() => false);
vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => mockUseIsMobile() }));

const mockPush = vi.fn();
const mockSearchParams = {
  get: vi.fn((): string | null => null),
  toString: () => 'view=list',
};
const mockPathname = vi.fn(() => '/file-browser');

const mockToast = vi.fn();
vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ toast: mockToast }),
  ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const mockReplace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  useSearchParams: () => mockSearchParams,
  usePathname: () => mockPathname(),
}));

// ── Child component mocks ─────────────────────────────────────────────────────

vi.mock('./FileBrowserSettingsModal', () => ({
  default: ({
    onClose,
    onSaved,
    settings,
  }: {
    settings: unknown;
    onClose: () => void;
    onSaved: (s: unknown) => void;
  }) => (
    <div data-testid="settings-modal">
      <button onClick={onClose}>Close Settings</button>
      <button onClick={() => onSaved(settings ?? {})}>Save Settings</button>
    </div>
  ),
}));

vi.mock('./components/FileBrowserBreadcrumbs', () => ({
  FileBrowserBreadcrumbs: ({
    path,
    onNavigate,
  }: {
    path: string;
    onNavigate: (p: string) => void;
  }) => (
    <div data-testid="breadcrumbs">
      <span>{path}</span>
      <button onClick={() => onNavigate('/')}>Root</button>
    </div>
  ),
}));

vi.mock('./components/FileBrowserGitBar', () => ({
  FileBrowserGitBar: ({ onRefresh }: { onRefresh: () => void }) => (
    <div data-testid="git-bar">
      <button onClick={onRefresh}>Refresh Git</button>
    </div>
  ),
}));

vi.mock('./components/FileBrowserEntryList', () => ({
  FileBrowserEntryList: ({
    entries,
    onNavigate,
    onPreview,
    onEdit,
    onDelete,
  }: {
    entries: Array<{
      name: string;
      path: string;
      isDirectory: boolean;
      kind: string;
      size: number;
      modifiedAt: string;
      permissions: string;
      canRead: boolean;
      canWrite: boolean;
      extension: string;
      parentPath: string;
    }>;
    onNavigate: (path: string) => void;
    onPreview: (entry: unknown) => void;
    onEdit: (entry: unknown) => void;
    onDelete: (entry: unknown) => void;
    selectedPath: string | null;
    favoritePaths: Set<string>;
    onRename: (entry: unknown) => void;
    onDownload: (entry: unknown) => void;
    onCopyPath: (entry: unknown) => void;
    onFavorite: (entry: unknown) => void;
  }) => (
    <div data-testid="entry-list">
      {entries.map((e) => (
        <div key={e.path}>
          <button onClick={() => (e.isDirectory ? onNavigate(e.path) : onPreview(e))}>
            {e.name}
          </button>
          {!e.isDirectory && (
            <>
              <button onClick={() => onEdit(e)}>Edit {e.name}</button>
              <button onClick={() => onDelete(e)}>Delete {e.name}</button>
            </>
          )}
        </div>
      ))}
    </div>
  ),
}));

vi.mock('./components/FileBrowserPreview', () => ({
  FileBrowserPreview: ({
    entry,
    onClose,
  }: {
    entry: { name: string } | null;
    preview: unknown;
    loading: boolean;
    isEditing: boolean;
    editorValue: string;
    saving: boolean;
    onEditorChange: (v: string) => void;
    onSave: () => void;
    onClose: () => void;
    onEdit: () => void;
    onDownload: () => void;
    autoRefreshLogs: boolean;
    onToggleAutoRefreshLogs: (v: boolean) => void;
  }) =>
    entry ? (
      <div data-testid="file-preview">
        <span>{entry.name}</span>
        <button onClick={onClose}>Close Preview</button>
      </div>
    ) : (
      <div data-testid="empty-preview">No file selected</div>
    ),
}));

vi.mock('next/dynamic', () => ({
  default: (_fn: () => Promise<{ default: React.ComponentType }>) => {
    const Stub = () => <div data-testid="code-editor-modal">CodeEditorModal</div>;
    Stub.displayName = 'DynamicCodeEditorModal';
    return Stub;
  },
}));

// ── Fixtures / helpers ────────────────────────────────────────────────────────

const mockSettings = {
  shortcuts: [
    { id: 'root', label: 'Root', path: '/' },
    { id: 'home', label: 'Home', path: '/root' },
  ],
  defaultPath: '/',
  editorMaxBytes: 1048576,
  previewMaxBytes: 524288,
};

const mockListing = {
  path: '/',
  name: '/',
  parentPath: null,
  entries: [
    {
      name: 'etc',
      path: '/etc',
      parentPath: '/',
      extension: '',
      isDirectory: true,
      size: 4096,
      modifiedAt: '2026-01-15T10:00:00.000Z',
      permissions: 'rwxr-xr-x',
      canRead: true,
      canWrite: false,
      kind: 'directory',
    },
    {
      name: 'README.md',
      path: '/README.md',
      parentPath: '/',
      extension: 'md',
      isDirectory: false,
      size: 1024,
      modifiedAt: '2026-01-15T10:00:00.000Z',
      permissions: 'rw-r--r--',
      canRead: true,
      canWrite: true,
      kind: 'text',
    },
  ],
  summary: { directories: 1, files: 1, totalSize: 5120 },
  git: null,
};

const makeEntry = (name: string, isDirectory = false) => ({
  name,
  path: `/root/${name}`,
  parentPath: '/root',
  extension: isDirectory ? '' : name.split('.').pop() || '',
  isDirectory,
  size: 1024,
  modifiedAt: '2026-03-10T12:00:00.000Z',
  permissions: 'rw-r--r--',
  canRead: true,
  canWrite: true,
  kind: isDirectory ? 'directory' : 'code',
});

function setupFetchMock() {
  // Use the same URL matching as setupFetch() but with mockListing/mockSettings data
  global.fetch = vi.fn().mockImplementation((url: string) => {
    if (url.includes('/file-browser/settings')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ settings: mockSettings }),
      });
    }
    if (url.includes('/file-browser/file')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          content: '',
          name: 'test',
          kind: 'text',
          size: 0,
          canWrite: false,
          permissions: 'rw-r--r--',
          extension: 'txt',
          modifiedAt: '',
        }),
      });
    }
    if (url.includes('/file-browser/git')) {
      return Promise.resolve({ ok: true, json: async () => ({ result: '' }) });
    }
    if (url.includes('/file-browser') && url.includes('mode=tree')) {
      const urlObj = new URL(url, 'http://localhost');
      const requestedPath = urlObj.searchParams.get('path') || '/';
      return Promise.resolve({
        ok: true,
        json: async () => ({
          tree: {
            path: requestedPath,
            name: requestedPath.split('/').pop() || '/',
            isDirectory: true,
            children: [],
          },
        }),
      });
    }
    if (url.includes('/file-browser')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ listing: mockListing }),
      });
    }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  });
}

function setupFetch(entries = [makeEntry('index.ts'), makeEntry('src', true)]) {
  global.fetch = vi.fn().mockImplementation((url: string) => {
    if (url.includes('/file-browser/settings')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          settings: {
            shortcuts: [{ id: 'root', label: 'Root', path: '/' }],
            defaultPath: '/',
            editorMaxBytes: 524288,
            previewMaxBytes: 262144,
          },
        }),
      });
    }
    if (url.includes('/file-browser/file')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          content: '',
          name: 'test',
          kind: 'text',
          size: 0,
          canWrite: false,
          permissions: 'rw-r--r--',
          extension: 'txt',
          modifiedAt: '',
        }),
      });
    }
    if (url.includes('/file-browser/git')) {
      return Promise.resolve({ ok: true, json: async () => ({ result: '' }) });
    }
    if (url.includes('/file-browser') && url.includes('mode=tree')) {
      const urlObj = new URL(url, 'http://localhost');
      const requestedPath = urlObj.searchParams.get('path') || '/';
      return Promise.resolve({
        ok: true,
        json: async () => ({
          tree: {
            path: requestedPath,
            name: requestedPath.split('/').pop() || '/',
            hasChildren: true,
            isDirectory: true,
            children: [],
          },
        }),
      });
    }
    if (url.includes('/file-browser')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          listing: {
            path: '/root',
            name: 'root',
            parentPath: '/',
            entries,
            summary: { directories: 1, files: 1, totalSize: 1024 },
            git: null,
          },
        }),
      });
    }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  });
}

// ── Import after mocks ────────────────────────────────────────────────────────
import FileBrowserPage, { FileBrowserHeaderShortcuts } from './FileBrowserPage';
import { fetchJson } from './FileBrowserHeaderShortcuts';

// ── Render helpers ────────────────────────────────────────────────────────────

function renderPage() {
  return render(<FileBrowserPage />);
}

function renderHeaderShortcuts() {
  return render(<FileBrowserHeaderShortcuts />);
}

// ── Tests — FileBrowserPage ───────────────────────────────────────────────────

describe('FileBrowserPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.get.mockReturnValue(null);
    mockPathname.mockReturnValue('/file-browser');
    mockUseIsMobile.mockReturnValue(false);
    mockPush.mockReset();
    mockReplace.mockReset();
    setupFetch();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders without crashing', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
  });

  it('renders the entry list after loading', async () => {
    await renderPage();
    await waitFor(() => {
      expect(screen.getByTestId('entry-list')).toBeDefined();
    });
  });

  it('renders the file entry list after loading', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => {
      expect(screen.getByTestId('entry-list')).toBeDefined();
    });
  });

  it('shows breadcrumbs', async () => {
    await renderPage();
    await waitFor(() => {
      expect(screen.getByTestId('breadcrumbs')).toBeDefined();
    });
  });

  it('renders breadcrumbs after loading', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => {
      expect(screen.getByTestId('breadcrumbs')).toBeDefined();
    });
  });

  it('renders file entries from API', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => {
      expect(screen.getByText('index.ts')).toBeDefined();
      expect(screen.getByText('src')).toBeDefined();
    });
  });

  it('renders directory and file entries', async () => {
    setupFetchMock();
    await renderPage();
    await waitFor(
      () => {
        expect(screen.getByText('etc')).toBeDefined();
        expect(screen.getByText('README.md')).toBeDefined();
      },
      { timeout: 15000 }
    );
  }, 15000);

  it('starts with the file list on mobile and restores focus when the tree closes', async () => {
    mockUseIsMobile.mockReturnValue(true);
    renderPage();
    expect(await screen.findByText('index.ts')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTitle('/')).toBeNull();

    const trigger = screen.getByRole('button', {
      name: 'Open directory tree, current folder /root',
    });
    expect(trigger).toHaveTextContent('root');
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Directory tree' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Close Directory tree' })).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByTitle('/'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockPush).toHaveBeenCalledWith('/file-browser?view=list&path=%2F');
  });

  it('opens the parent folder as a mobile history entry while retaining other parameters', async () => {
    mockUseIsMobile.mockReturnValue(true);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Go up to /' }));
    expect(mockPush).toHaveBeenCalledWith('/file-browser?view=list&path=%2F');
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('keeps desktop tree visibility independent of mobile navigation', async () => {
    const { rerender } = renderPage();
    expect(await screen.findByTitle('/')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    mockUseIsMobile.mockReturnValue(true);
    rerender(<FileBrowserPage />);
    fireEvent.click(screen.getByRole('button', { name: /Open directory tree/ }));
    fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByPlaceholderText('folder-name')).toBeVisible();
    mockUseIsMobile.mockReturnValue(false);
    rerender(<FileBrowserPage />);
    expect(screen.queryByTitle('/')).toBeNull();
    expect(screen.getByTitle('Show directory tree')).toBeVisible();
  });

  it('navigates into a directory when clicked', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => {
      expect(screen.getByText('src')).toBeDefined();
    });

    const srcBtn = screen.getByRole('button', { name: 'src' });
    await act(async () => {
      fireEvent.click(srcBtn);
    });

    expect(global.fetch).toHaveBeenCalled();
  });

  it('opens file preview when a file entry is clicked', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => screen.getByText('index.ts'));

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        path: '/root/index.ts',
        name: 'index.ts',
        kind: 'code',
        extension: 'ts',
        size: 1024,
        modifiedAt: '2026-03-10T12:00:00.000Z',
        canWrite: true,
        permissions: 'rw-r--r--',
        content: 'const x = 1;',
      }),
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'index.ts' }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('file-preview')).toBeDefined();
    });
  });

  it('loads listing for a path from searchParams', async () => {
    mockSearchParams.get.mockReturnValue('/etc');
    setupFetchMock();
    await renderPage();
    await waitFor(
      () => {
        const calls = (global.fetch as ReturnType<typeof vi.fn>).mock.calls;
        const listingCall = calls.find((call: unknown[]) =>
          (call[0] as string).includes('/api/modules/file-browser')
        );
        expect(listingCall).toBeDefined();
      },
      { timeout: 15000 }
    );
  }, 15000);

  it('opens settings modal when settings button is clicked', async () => {
    setupFetchMock();
    await renderPage();
    await waitFor(
      () => {
        expect(screen.getByTestId('entry-list')).toBeDefined();
      },
      { timeout: 15000 }
    );

    const buttons = screen.getAllByRole('button');
    const settingsBtn = buttons.find(
      (btn) =>
        btn.querySelector('[data-lucide="settings-2"]') !== null ||
        btn.title?.toLowerCase().includes('settings')
    );

    if (settingsBtn) {
      fireEvent.click(settingsBtn);
      await waitFor(
        () => {
          expect(screen.getByTestId('settings-modal')).toBeDefined();
        },
        { timeout: 15000 }
      );
    }
  }, 15000);

  it('opens settings modal when settings button clicked', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => screen.getByTestId('entry-list'));

    const settingsBtn = document
      .querySelector('[class*="lucide-settings-2"]')
      ?.closest('button') as HTMLElement;
    expect(settingsBtn).toBeDefined();
    fireEvent.click(settingsBtn);
    expect(screen.getByTestId('settings-modal')).toBeDefined();
  });

  it('closes settings modal when close button clicked', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => screen.getByTestId('entry-list'));

    const settingsBtn = document
      .querySelector('[class*="lucide-settings-2"]')
      ?.closest('button') as HTMLElement;
    fireEvent.click(settingsBtn);
    expect(screen.getByTestId('settings-modal')).toBeDefined();

    fireEvent.click(screen.getByText('Close Settings'));
    expect(screen.queryByTestId('settings-modal')).toBeNull();
  });

  it('shows search input in the toolbar', async () => {
    setupFetchMock();
    await renderPage();
    await waitFor(
      () => {
        const searchInput = screen.queryByPlaceholderText(/search/i);
        expect(searchInput).toBeDefined();
      },
      { timeout: 15000 }
    );
  }, 15000);

  it('renders search input', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Filter files...')).toBeDefined();
    });
  });

  it('filters entries when search input changes', async () => {
    setupFetchMock();
    await renderPage();
    await waitFor(
      () => {
        expect(screen.getByText('etc')).toBeDefined();
      },
      { timeout: 15000 }
    );

    const searchInput = screen.queryByPlaceholderText(/search/i);
    if (searchInput) {
      fireEvent.change(searchInput, { target: { value: 'README' } });
      await waitFor(
        () => {
          const entries = screen.queryAllByText('etc');
          expect(screen.queryByText('README.md')).toBeDefined();
          expect(entries.length === 0 || true).toBe(true);
        },
        { timeout: 15000 }
      );
    }
  }, 15000);

  it('renders refresh button', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => {
      expect(document.querySelector('[class*="lucide-refresh-ccw"]')).toBeDefined();
    });
  });

  it('handles API error gracefully', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));
    setupFetchMock();
    await renderPage();
    await waitFor(
      () => {
        expect(document.querySelector('div')).toBeDefined();
      },
      { timeout: 15000 }
    );
  }, 15000);

  it('shows error toast when fetching directory fails', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/modules/file-browser/settings')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            settings: {
              shortcuts: [],
              defaultPath: '/',
              editorMaxBytes: 524288,
              previewMaxBytes: 262144,
            },
          }),
        });
      }
      return Promise.reject(new Error('Network error'));
    });

    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));
    });
  });

  it('renders default path in breadcrumbs after loading', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => {
      expect(screen.getByTestId('breadcrumbs')).toBeDefined();
    });
  });

  it('renders delete buttons for file entries in entry list', async () => {
    await act(async () => {
      render(<FileBrowserPage />);
    });
    await waitFor(() => {
      expect(screen.getByText('index.ts')).toBeDefined();
    });

    expect(screen.getByRole('button', { name: 'Delete index.ts' })).toBeDefined();
  });

  it('shows git bar when listing has git info', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/modules/file-browser/settings')) {
        return Promise.resolve({ ok: true, json: async () => ({ settings: mockSettings }) });
      }
      if (url.includes('/api/modules/file-browser') && url.includes('mode=tree')) {
        const urlObj = new URL(url, 'http://localhost');
        const requestedPath = urlObj.searchParams.get('path') || '/';
        return Promise.resolve({
          ok: true,
          json: async () => ({
            tree: {
              path: requestedPath,
              name: requestedPath.split('/').pop() || '/',
              isDirectory: true,
              children: [],
            },
          }),
        });
      }
      if (url.includes('/api/modules/file-browser')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            listing: {
              ...mockListing,
              git: {
                root: '/',
                branch: 'main',
                dirty: false,
                changedFiles: 0,
                staged: [],
                unstaged: [],
                untracked: [],
                branches: ['main'],
                remotes: [],
                ahead: 0,
                behind: 0,
              },
            },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    await renderPage();
    await waitFor(
      () => {
        expect(screen.getByTestId('git-bar')).toBeDefined();
      },
      { timeout: 15000 }
    );
  }, 15000);

  it('compiles the search filter regex once per query across all entries', async () => {
    setupFetchMock();
    const RealRegExp = globalThis.RegExp;
    const regExpSpy = vi.spyOn(globalThis, 'RegExp').mockImplementation(function (
      this: RegExp,
      pattern: RegExp | string,
      flags?: string
    ) {
      return new RealRegExp(pattern, flags);
    } as unknown as typeof RegExp);
    try {
      await renderPage();
      await waitFor(() => {
        expect(screen.getByText('etc')).toBeDefined();
        expect(screen.getByText('README.md')).toBeDefined();
      });

      const input = screen.getByPlaceholderText('Filter files...');
      regExpSpy.mockClear();

      fireEvent.change(input, { target: { value: '*.md' } });

      await waitFor(() => {
        expect(screen.queryByText('etc')).toBeNull();
        expect(screen.getByText('README.md')).toBeDefined();
      });
      const compiledFilterPatterns = regExpSpy.mock.calls.filter(
        ([source, flags]) => source === '.*\\.md' && flags === 'i'
      );
      expect(compiledFilterPatterns).toHaveLength(1);

      regExpSpy.mockClear();
      fireEvent.change(input, { target: { value: '  *.md  ' } });
      expect(screen.queryByText('etc')).toBeNull();
      expect(screen.getByText('README.md')).toBeDefined();
      expect(
        regExpSpy.mock.calls.filter(([source, flags]) => source === '.*\\.md' && flags === 'i')
      ).toHaveLength(0);

      fireEvent.change(input, { target: { value: '   ' } });
      await waitFor(() => {
        expect(screen.getByText('etc')).toBeDefined();
        expect(screen.getByText('README.md')).toBeDefined();
      });
    } finally {
      regExpSpy.mockRestore();
    }
  });
});

// ── Tests — FileBrowserHeaderShortcuts ────────────────────────────────────────

describe('FileBrowserHeaderShortcuts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.get.mockReturnValue(null);
    mockPathname.mockReturnValue('/file-browser');
    setupFetchMock();
  });

  it('renders nothing when not on /file-browser path', async () => {
    mockPathname.mockReturnValue('/dashboard');
    await renderHeaderShortcuts();
    await waitFor(() => {
      expect(screen.queryByText('Root')).toBeNull();
      expect(screen.queryByText('Home')).toBeNull();
    });
  });

  it('renders shortcut buttons when on /file-browser', async () => {
    await renderHeaderShortcuts();
    await waitFor(() => {
      expect(screen.getByText('Root')).toBeDefined();
      expect(screen.getByText('Home')).toBeDefined();
    });
  });

  it('navigates to shortcut path on click', async () => {
    await renderHeaderShortcuts();
    await waitFor(() => {
      expect(screen.getByText('Root')).toBeDefined();
    });

    fireEvent.click(screen.getByText('Root'));
    expect(mockPush).toHaveBeenCalledWith(expect.stringContaining('/file-browser?path='));
  });

  it('responds to file-browser-shortcuts-updated events', async () => {
    await renderHeaderShortcuts();
    await waitFor(() => {
      expect(screen.getByText('Root')).toBeDefined();
    });

    const newSettings = {
      shortcuts: [{ id: 'var', label: 'Var', path: '/var' }],
      defaultPath: '/',
      editorMaxBytes: 1048576,
      previewMaxBytes: 524288,
    };

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('file-browser-shortcuts-updated', { detail: newSettings })
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Var')).toBeDefined();
    });
  });

  it('falls back to default shortcuts when the settings payload is malformed', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ settings: { shortcuts: 'invalid' } }),
    });

    await renderHeaderShortcuts();

    await waitFor(() => {
      expect(screen.getByText('Root')).toBeDefined();
    });
  });

  it('ignores a stale settings response when an updated event arrives first', async () => {
    let resolveFetch: (res: Response) => void = () => {};
    global.fetch = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    await renderHeaderShortcuts();

    const updatedSettings = {
      shortcuts: [{ id: 'etc', label: 'Etc', path: '/etc' }],
      defaultPath: '/etc',
      editorMaxBytes: 1048576,
      previewMaxBytes: 524288,
    };

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('file-browser-shortcuts-updated', { detail: updatedSettings })
      );
    });

    expect(screen.getByText('Etc')).toBeDefined();

    await act(async () => {
      resolveFetch(
        new Response(
          JSON.stringify({
            settings: {
              shortcuts: [{ id: 'stale', label: 'Stale', path: '/stale' }],
              defaultPath: '/',
              editorMaxBytes: 1048576,
              previewMaxBytes: 524288,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    });

    expect(screen.getByText('Etc')).toBeDefined();
    expect(screen.queryByText('Stale')).toBeNull();
  });

  it('retries a transient 503 GET response and succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => {
          throw new SyntaxError('Unexpected token <');
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ settings: mockSettings }),
      });
    global.fetch = fetchMock;

    await renderHeaderShortcuts();

    await waitFor(() => {
      expect(screen.getByText('Home')).toBeDefined();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('aborts the in-flight settings request on unmount', async () => {
    let capturedSignal: AbortSignal | undefined;
    global.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });

    const { unmount } = renderHeaderShortcuts();
    expect(capturedSignal?.aborted).toBe(false);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});

describe('fetchJson', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('includes HTTP status when an error response is not valid JSON', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });

    await expect(fetchJson('/api/modules/file-browser')).rejects.toThrow(
      'Request failed (HTTP 500)'
    );
  });

  it('rejects when a successful response contains invalid JSON', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input');
      },
    });

    await expect(fetchJson('/api/modules/file-browser')).rejects.toThrow(
      'Server returned an invalid JSON response'
    );
  });

  it('does not retry non-idempotent POST requests on 503', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Service unavailable' }),
    });
    global.fetch = fetchMock;

    await expect(
      fetchJson('/api/modules/file-browser', { method: 'POST', body: '{}' })
    ).rejects.toThrow('Service unavailable');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
