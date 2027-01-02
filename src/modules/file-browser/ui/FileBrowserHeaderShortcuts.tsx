'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { FileBrowserSettings } from './FileBrowserSettingsModal';

const REQUEST_TIMEOUT_MS = 15_000;
const REQUEST_RETRY_DELAY_MS = 200;
const RETRY_STATUSES = [502, 503, 504];

export const DEFAULT_SETTINGS: FileBrowserSettings = {
  shortcuts: [{ id: 'root', label: 'Root', path: '/' }],
  defaultPath: '/',
  editorMaxBytes: 1024 * 1024,
  previewMaxBytes: 512 * 1024,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFileBrowserSettings(value: unknown): value is FileBrowserSettings {
  return (
    isRecord(value) &&
    Array.isArray(value.shortcuts) &&
    value.shortcuts.every(
      (shortcut) =>
        isRecord(shortcut) &&
        typeof shortcut.id === 'string' &&
        typeof shortcut.label === 'string' &&
        typeof shortcut.path === 'string'
    ) &&
    typeof value.defaultPath === 'string' &&
    typeof value.editorMaxBytes === 'number' &&
    typeof value.previewMaxBytes === 'number'
  );
}

export async function fetchJson<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const res = await resilientFetch(input, {
    ...init,
    timeout: REQUEST_TIMEOUT_MS,
    retries: 1,
    retryDelay: REQUEST_RETRY_DELAY_MS,
    retryOnStatuses: RETRY_STATUSES,
  });
  const data = await safeJson<unknown>(res);
  if (!res.ok) {
    const serverError =
      isRecord(data) && typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error
        : null;
    const fallback =
      typeof res.status === 'number' && res.status > 0
        ? `Request failed (HTTP ${res.status})`
        : 'Request failed';
    throw new Error(serverError ?? fallback);
  }
  if (data === null) {
    throw new Error('Server returned an invalid JSON response');
  }
  return data as T;
}

export function FileBrowserHeaderShortcuts() {
  const router = useRouter();
  const pathname = usePathname();
  const [settings, setSettings] = useState<FileBrowserSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    let active = true;
    let updatedByEvent = false;
    const controller = new AbortController();

    const load = async () => {
      try {
        const data = await fetchJson<{ settings?: unknown }>('/api/modules/file-browser/settings', {
          signal: controller.signal,
        });
        if (!active || controller.signal.aborted || updatedByEvent) return;
        setSettings(isFileBrowserSettings(data.settings) ? data.settings : DEFAULT_SETTINGS);
      } catch (err: unknown) {
        if (!active || controller.signal.aborted || updatedByEvent || isAbortError(err)) return;
        setSettings(DEFAULT_SETTINGS);
      }
    };

    const handleUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<unknown>;
      if (isFileBrowserSettings(customEvent.detail)) {
        updatedByEvent = true;
        setSettings(customEvent.detail);
      }
    };

    void load();
    window.addEventListener('file-browser-shortcuts-updated', handleUpdated);
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener('file-browser-shortcuts-updated', handleUpdated);
    };
  }, []);

  if (pathname !== '/file-browser') {
    return null;
  }

  return (
    <div className="flex items-center gap-1.5 ml-4">
      {settings.shortcuts.slice(0, 6).map((shortcut) => (
        <button
          key={shortcut.id}
          onClick={() => router.push(`/file-browser?path=${encodeURIComponent(shortcut.path)}`)}
          className="h-8 max-w-[9rem] rounded-lg border border-border bg-secondary/30 px-3 text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:bg-accent hover:text-foreground transition-colors truncate"
          title={shortcut.path}
        >
          {shortcut.label}
        </button>
      ))}
    </div>
  );
}
