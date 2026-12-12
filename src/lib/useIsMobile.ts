'use client';

import { useSyncExternalStore } from 'react';

const MOBILE_QUERY = '(width < 64rem)';

function subscribe(onChange: () => void) {
  const media = window.matchMedia?.(MOBILE_QUERY);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

function getSnapshot() {
  return window.matchMedia?.(MOBILE_QUERY).matches ?? false;
}

export function useIsMobile() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
