'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export interface TooltipProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'content'> {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  disabled?: boolean;
  contentClassName?: string;
}

const SIDE_CLASSES: Record<NonNullable<TooltipProps['side']>, string> = {
  top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
  bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
  left: 'right-full top-1/2 -translate-y-1/2 mr-2',
  right: 'left-full top-1/2 -translate-y-1/2 ml-2',
};

const Tooltip = React.forwardRef<HTMLDivElement, TooltipProps>(
  (
    {
      content,
      children,
      side = 'top',
      disabled = false,
      className,
      contentClassName,
      onMouseEnter,
      onMouseLeave,
      onFocus,
      onBlur,
      ...props
    },
    ref
  ) => {
    const [open, setOpen] = React.useState(false);
    const tooltipId = React.useId();

    const show = !disabled && Boolean(content);

    return (
      <div
        ref={ref}
        className={cn('relative inline-flex', className)}
        aria-describedby={show && open ? tooltipId : undefined}
        onMouseEnter={(e) => {
          if (show) setOpen(true);
          onMouseEnter?.(e);
        }}
        onMouseLeave={(e) => {
          setOpen(false);
          onMouseLeave?.(e);
        }}
        onFocus={(e) => {
          if (show) setOpen(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setOpen(false);
          onBlur?.(e);
        }}
        {...props}
      >
        {children}
        {show && open && (
          <div
            id={tooltipId}
            role="tooltip"
            className={cn(
              'pointer-events-none absolute z-50 w-max max-w-[240px] rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs font-medium text-popover-foreground shadow-md',
              SIDE_CLASSES[side],
              contentClassName
            )}
          >
            {content}
          </div>
        )}
      </div>
    );
  }
);

Tooltip.displayName = 'Tooltip';

export { Tooltip };
