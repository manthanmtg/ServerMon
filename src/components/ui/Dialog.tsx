'use client';

import { useId, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, X } from 'lucide-react';
import { Button } from './button';
import { cn } from '@/lib/utils';
import { useOverlayAccessibility } from './overlay/useOverlayAccessibility';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'fullscreen' | 'viewport';
  dismissible?: boolean;
  mobileBack?: boolean;
  closeLabel?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  contentClassName?: string;
  bodyClassName?: string;
  headerClassName?: string;
  role?: 'dialog' | 'alertdialog';
}

const sizeClasses = {
  sm: 'max-w-md',
  md: 'max-w-2xl',
  lg: 'max-w-4xl',
  xl: 'max-w-6xl',
  fullscreen: 'h-[min(94dvh,64rem)] max-w-[min(96vw,96rem)]',
  viewport: 'h-dvh',
};

const subscribeToClient = () => () => undefined;

function textLabel(value: ReactNode) {
  return typeof value === 'string' ? value : 'dialog';
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
  dismissible = true,
  mobileBack,
  closeLabel,
  initialFocusRef,
  className,
  contentClassName,
  bodyClassName,
  headerClassName,
  role = 'dialog',
}: DialogProps) {
  const mounted = useSyncExternalStore(
    subscribeToClient,
    () => true,
    () => false
  );
  const contentRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useOverlayAccessibility({
    open: open && mounted,
    containerRef: contentRef,
    initialFocusRef: initialFocusRef ?? closeButtonRef,
    dismissible,
    onEscape: () => onOpenChange(false),
  });

  if (!mounted || !open) return null;

  const resolvedCloseLabel = closeLabel ?? `Close ${textLabel(title)}`;
  const hasBody = Boolean(children);

  return createPortal(
    <div
      data-overlay-root
      className={cn(
        'fixed inset-0 z-[100] flex items-center justify-center',
        size !== 'viewport' &&
          'p-2 sm:p-4 [padding-top:max(0.5rem,env(safe-area-inset-top))] [padding-bottom:max(0.5rem,env(safe-area-inset-bottom))]',
        className
      )}
    >
      <div
        data-testid="dialog-backdrop"
        className="absolute inset-0 bg-background/80 backdrop-blur-sm"
        onMouseDown={() => dismissible && onOpenChange(false)}
      />
      <div
        ref={contentRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          'relative flex w-full flex-col overflow-hidden bg-card',
          size !== 'viewport' && 'max-h-[92dvh] rounded-2xl border border-border shadow-2xl',
          sizeClasses[size],
          contentClassName
        )}
      >
        <header
          className={cn(
            'flex shrink-0 items-start justify-between gap-4 px-4 py-4 sm:px-5',
            hasBody && 'border-b border-border',
            headerClassName
          )}
        >
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold tracking-tight text-foreground">
              {title}
            </h2>
            {description && (
              <div id={descriptionId} className="mt-1 text-sm text-muted-foreground">
                {description}
              </div>
            )}
          </div>
          {dismissible && (
            <Button
              ref={closeButtonRef}
              type="button"
              variant="ghost"
              size="icon"
              className={cn('h-11 w-11 shrink-0', mobileBack && 'max-lg:order-first')}
              aria-label={resolvedCloseLabel}
              onClick={() => onOpenChange(false)}
            >
              {mobileBack && <ArrowLeft aria-hidden="true" className="size-5 lg:hidden" />}
              <X aria-hidden="true" className={cn('h-5 w-5', mobileBack && 'max-lg:hidden')} />
            </Button>
          )}
        </header>
        {hasBody && (
          <div className={cn('min-h-0 flex-1 overflow-auto p-4 sm:p-5', bodyClassName)}>
            {children}
          </div>
        )}
        {footer && (
          <footer
            className={cn(
              'flex shrink-0 flex-col-reverse gap-3 p-4 sm:flex-row sm:justify-end sm:p-5',
              hasBody && 'border-t border-border bg-muted/20'
            )}
          >
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body
  );
}
