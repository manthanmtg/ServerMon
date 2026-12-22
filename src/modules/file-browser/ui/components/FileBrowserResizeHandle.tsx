'use client';

import type { MouseEvent as ReactMouseEvent } from 'react';

interface FileBrowserResizeHandleProps {
  onResize: (delta: number) => void;
  side: 'left' | 'right';
}

export function FileBrowserResizeHandle({ onResize, side }: FileBrowserResizeHandleProps) {
  const handleMouseDown = (e: ReactMouseEvent) => {
    e.preventDefault();
    let lastX = e.clientX;

    const onMouseMove = (ev: MouseEvent) => {
      const delta = side === 'left' ? ev.clientX - lastX : lastX - ev.clientX;
      lastX = ev.clientX;
      onResize(delta);
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  };

  return (
    <div
      className="hidden md:flex w-1.5 shrink-0 cursor-col-resize items-center justify-center hover:bg-primary/10 active:bg-primary/20 transition-colors group z-10"
      onMouseDown={handleMouseDown}
    >
      <div className="w-0.5 h-8 rounded-full bg-border group-hover:bg-primary/40 group-active:bg-primary/60 transition-colors" />
    </div>
  );
}
