'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { FileBrowserSettings } from './FileBrowserSettingsModal';

export const DEFAULT_SETTINGS: FileBrowserSettings = {
  shortcuts: [{ id: 'root', label: 'Root', path: '/' }],
  defaultPath: '/',
  editorMaxBytes: 1024 * 1024,
  previewMaxBytes: 512 * 1024,
};

export async function fetchJson<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const res = await fetch(input, init);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Request failed');
  }
  return data as T;
}

export function FileBrowserHeaderShortcuts() {
  const router = useRouter();
  const pathname = usePathname();
  const [settings, setSettings] = useState<FileBrowserSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    const load = async () => {
      try {
        const data = await fetchJson<{ settings: FileBrowserSettings }>(
          '/api/modules/file-browser/settings'
        );
        setSettings(data.settings);
      } catch {
        setSettings(DEFAULT_SETTINGS);
      }
    };

    const handleUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<FileBrowserSettings>;
      if (customEvent.detail) setSettings(customEvent.detail);
    };

    load();
    window.addEventListener('file-browser-shortcuts-updated', handleUpdated);
    return () => window.removeEventListener('file-browser-shortcuts-updated', handleUpdated);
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
