'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { TAB_META } from './constants';
import type { HistoryDetailSection, RunnerSettingsSection, ViewTab } from './types';

function readLocation(params: URLSearchParams): {
  tab: ViewTab;
  run: string | null;
  section: HistoryDetailSection;
  settings: RunnerSettingsSection | null;
} {
  const tab = TAB_META.find(({ id }) => id === params.get('tab'))?.id ?? 'autoflows';
  const run = params.get('run');
  const section = params.get('section');
  const settings = params.get('settings');
  return {
    tab,
    run,
    settings:
      settings === 'profiles' ||
      settings === 'workspaces' ||
      settings === 'templates' ||
      settings === 'runtime' ||
      settings === 'bundle'
        ? settings
        : null,
    section:
      section === 'summary' ||
      section === 'command' ||
      section === 'metadata' ||
      section === 'resources'
        ? section
        : 'output',
  };
}

export function useRunnerNavigation() {
  const query = useSearchParams().toString();
  const [location, setLocation] = useState(() => readLocation(new URLSearchParams(query)));

  const [observedQuery, setObservedQuery] = useState(query);
  if (observedQuery !== query) {
    setObservedQuery(query);
    setLocation(readLocation(new URLSearchParams(query)));
  }

  useEffect(() => {
    const sync = () => setLocation(readLocation(new URLSearchParams(window.location.search)));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  const navigate = useCallback((tab: ViewTab) => {
    const url = new URL(window.location.href);
    if (readLocation(url.searchParams).tab === tab && !url.searchParams.has('run')) {
      setLocation(readLocation(url.searchParams));
      return;
    }
    url.searchParams.set('tab', tab);
    url.searchParams.delete('run');
    url.searchParams.delete('section');
    url.searchParams.delete('settings');
    window.history.pushState(null, '', url);
    setLocation(readLocation(url.searchParams));
    if (window.scrollY) window.scrollTo(0, 0);
  }, []);

  const openRun = useCallback((id: string, section: HistoryDetailSection) => {
    const url = new URL(window.location.href);
    const replacingRun = url.searchParams.has('run');
    url.searchParams.set('run', id);
    url.searchParams.set('section', section);
    if (replacingRun) {
      window.history.replaceState(
        { aiRunnerDetail: window.history.state?.aiRunnerDetail },
        '',
        url
      );
    } else {
      window.history.pushState({ aiRunnerDetail: true }, '', url);
    }
    setLocation(readLocation(url.searchParams));
  }, []);

  const changeSection = useCallback((section: HistoryDetailSection) => {
    const url = new URL(window.location.href);
    url.searchParams.set('section', section);
    window.history.replaceState({ aiRunnerDetail: window.history.state?.aiRunnerDetail }, '', url);
    setLocation(readLocation(url.searchParams));
  }, []);

  const closeRun = useCallback(() => {
    if (window.history.state?.aiRunnerDetail) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('run');
    url.searchParams.delete('section');
    window.history.replaceState(null, '', url);
    setLocation(readLocation(url.searchParams));
  }, []);

  const openSettingsSection = useCallback((section: RunnerSettingsSection | null) => {
    const url = new URL(window.location.href);
    if (section) {
      url.searchParams.set('settings', section);
      window.history.pushState({ aiRunnerSettings: true }, '', url);
    } else if (window.history.state?.aiRunnerSettings) {
      window.history.back();
      return;
    } else {
      url.searchParams.delete('settings');
      window.history.replaceState(null, '', url);
    }
    setLocation(readLocation(url.searchParams));
    if (window.scrollY) window.scrollTo(0, 0);
  }, []);

  return { ...location, navigate, openRun, changeSection, closeRun, openSettingsSection };
}
