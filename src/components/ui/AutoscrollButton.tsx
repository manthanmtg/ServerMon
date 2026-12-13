'use client';

import * as React from 'react';
import { ToggleButton } from '@/components/ui/button';

interface AutoscrollButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'onToggle'
> {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
}

const AutoscrollButton = React.forwardRef<HTMLButtonElement, AutoscrollButtonProps>(
  ({ enabled, onToggle, ...props }, ref) => (
    <ToggleButton {...props} ref={ref} aria-pressed={enabled} onClick={() => onToggle(!enabled)}>
      Autoscroll
    </ToggleButton>
  )
);

AutoscrollButton.displayName = 'AutoscrollButton';

export { AutoscrollButton };
