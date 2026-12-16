import Image from 'next/image';
import { useCallback, useEffect, useRef } from 'react';
import type { BrowserAction } from './browser-api';

const keys = [
  'Enter',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
];
type Point = { clientX: number; clientY: number };
type Props = {
  image: string;
  viewport: { width: number; height: number };
  zoom: boolean;
  disabled: boolean;
  send: (payload: BrowserAction) => void;
  onEscape: () => void;
};

export function RemoteView({
  image,
  viewport: { width, height },
  zoom,
  disabled,
  send,
  onEscape,
}: Props) {
  const imageRef = useRef<HTMLImageElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: Point; from: { x: number; y: number } } | null>(null);
  const dragged = useRef(false);
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const coordinates = useCallback(
    (point: Point) => {
      const rect = imageRef.current?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return null;
      return {
        x: Math.max(
          0,
          Math.min(width - 1, Math.floor(((point.clientX - rect.left) * width) / rect.width))
        ),
        y: Math.max(
          0,
          Math.min(height - 1, Math.floor(((point.clientY - rect.top) * height) / rect.height))
        ),
      };
    },
    [height, width]
  );

  useEffect(() => {
    const node = view.current;
    if (!node || disabled) return;
    let touch: Point | undefined;
    let pending: Extract<BrowserAction, { action: 'scroll' }> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function scroll(point: Point, dx: number, dy: number) {
      const position = coordinates(point);
      if (!position) return;
      const clamp = (value: number) => Math.max(-1000, Math.min(1000, value));
      pending = {
        action: 'scroll',
        ...position,
        deltaX: clamp(dx + (pending?.deltaX ?? 0)),
        deltaY: clamp(dy + (pending?.deltaY ?? 0)),
      };
      if (!timer)
        timer = setTimeout(() => {
          if (pending) send(pending);
          pending = undefined;
          timer = undefined;
        }, 50);
    }
    function wheel(e: WheelEvent) {
      if (e.target !== imageRef.current || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
      scroll(e, e.deltaX * scale, e.deltaY * scale);
    }
    function start(e: TouchEvent) {
      touch = e.touches.length === 1 ? e.touches[0] : undefined;
    }
    function move(e: TouchEvent) {
      if (zoom || !touch || e.touches.length !== 1) return;
      e.preventDefault();
      const next = e.touches[0];
      const scale = width / (imageRef.current?.clientWidth || width);
      scroll(next, (touch.clientX - next.clientX) * scale, (touch.clientY - next.clientY) * scale);
      touch = next;
    }
    node.addEventListener('wheel', wheel, { passive: false });
    node.addEventListener('touchstart', start, { passive: true });
    node.addEventListener('touchmove', move, { passive: false });
    return () => {
      clearTimeout(timer);
      clearTimeout(hover.current);
      drag.current = null;
      node.removeEventListener('wheel', wheel);
      node.removeEventListener('touchstart', start);
      node.removeEventListener('touchmove', move);
    };
  }, [coordinates, disabled, send, zoom, width, height]);

  return (
    <div
      ref={view}
      tabIndex={0}
      role="application"
      aria-label="Remote browser. Click to focus, then type to interact. Escape releases focus."
      aria-disabled={disabled}
      className="max-h-[70dvh] overflow-auto bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (!disabled) send({ action: 'key', key: 'Escape' });
          onEscape();
          return;
        }
        if (
          !disabled &&
          (e.ctrlKey || e.metaKey) &&
          ['a', 'z', 'y'].includes(e.key.toLowerCase())
        ) {
          e.preventDefault();
          send({
            action: 'key',
            key: 'ControlOrMeta+' + (e.shiftKey ? 'Shift+' : '') + e.key.toLowerCase(),
          });
          return;
        }
        if (disabled || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'Tab' || keys.includes(e.key)) {
          e.preventDefault();
          send({ action: 'key', key: e.shiftKey ? 'Shift+' + e.key : e.key });
        } else if (Array.from(e.key).length === 1) {
          e.preventDefault();
          send({ action: 'text', text: e.key });
        }
      }}
      onPaste={(e) => {
        if (disabled) return;
        const text = e.clipboardData.getData('text/plain');
        if (!text) return;
        e.preventDefault();
        for (let i = 0; i < text.length; i += 4096)
          send({ action: 'text', text: text.slice(i, i + 4096) });
      }}
    >
      <Image
        ref={imageRef}
        width={width}
        height={height}
        unoptimized
        src={image}
        alt="Remote Chromium page"
        draggable={false}
        className="mx-auto block h-auto select-none"
        style={{
          width: zoom ? width : '100%',
          maxWidth: zoom ? 'none' : `min(${width}px, ${(70 * width) / height}dvh)`,
        }}
        onPointerDown={(e) => {
          clearTimeout(hover.current);
          dragged.current = false;
          if (disabled || e.button !== 0 || e.pointerType === 'touch') return;
          const from = coordinates(e);
          if (from) {
            drag.current = { start: { clientX: e.clientX, clientY: e.clientY }, from };
            e.currentTarget.setPointerCapture(e.pointerId);
            view.current?.focus({ preventScroll: true });
          }
        }}
        onPointerMove={(e) => {
          if (disabled || e.pointerType === 'touch' || e.buttons) return;
          clearTimeout(hover.current);
          const point = coordinates(e);
          if (point) hover.current = setTimeout(() => send({ action: 'move', ...point }), 100);
        }}
        onPointerLeave={() => clearTimeout(hover.current)}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerUp={(e) => {
          const down = drag.current;
          drag.current = null;
          if (
            disabled ||
            !down ||
            Math.hypot(e.clientX - down.start.clientX, e.clientY - down.start.clientY) < 4
          )
            return;
          const point = coordinates(e);
          if (point) {
            dragged.current = true;
            send({ action: 'drag', from: down.from, ...point });
          }
        }}
        onClick={(e) => {
          if (disabled || dragged.current) return;
          view.current?.focus({ preventScroll: true });
          const point = coordinates(e);
          if (point)
            send({ action: 'click', ...point, clickCount: Math.max(1, Math.min(3, e.detail)) });
        }}
      />
    </div>
  );
}
