'use client';

import { useLayoutEffect, useRef, useState } from 'react';

export function useTailViewport(content: unknown, enabled = true, startFollowing = true) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(startFollowing);
  const followRef = useRef(startFollowing);

  function jumpToLatest() {
    followRef.current = true;
    setFollowing(true);
    const viewport = viewportRef.current;
    if (viewport) viewport.scrollTop = viewport.scrollHeight;
  }

  function pause() {
    followRef.current = false;
    setFollowing(false);
  }

  function onScroll() {
    const viewport = viewportRef.current;
    if (
      enabled &&
      viewport &&
      viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > 24
    ) {
      pause();
    }
  }

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (enabled && followRef.current && viewport) viewport.scrollTop = viewport.scrollHeight;
  }, [enabled, content]);

  return { viewportRef, following, onScroll, pause, jumpToLatest };
}
