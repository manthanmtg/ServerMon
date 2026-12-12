'use client';

import { useSyncExternalStore } from 'react';

const mobileQuery = '(width < 64rem)';

function subscribe(onChange: () => void) {
  const media = window.matchMedia?.(mobileQuery);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

function getSnapshot() {
  return window.matchMedia?.(mobileQuery).matches ?? false;
}

export function useRunnerMobile() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
