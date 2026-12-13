import { forwardRef } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

type ButtonVariant = 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive';
type ButtonSize = 'sm' | 'default' | 'lg' | 'icon';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const variantStyles: Record<ButtonVariant, string> = {
  default: 'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90',
  secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
  outline: 'border border-border bg-transparent hover:bg-accent hover:text-accent-foreground',
  ghost: 'hover:bg-accent hover:text-accent-foreground',
  destructive: 'bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90',
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'h-8 min-h-11 min-w-11 px-3 text-xs gap-1.5 rounded-md sm:min-h-0 sm:min-w-0',
  default: 'h-9 min-h-11 min-w-11 px-4 text-sm gap-2 rounded-lg sm:min-h-0 sm:min-w-0',
  lg: 'h-11 px-6 text-sm gap-2 rounded-lg',
  icon: 'h-9 w-9 min-h-11 min-w-11 rounded-lg sm:min-h-0 sm:min-w-0',
};

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant = 'default', size = 'default', loading, disabled, children, ...props },
    ref
  ) => {
    const pressed = props['aria-pressed'] === true || props['aria-pressed'] === 'true';
    const appearance =
      variant === 'ghost' && pressed
        ? 'bg-primary/15 text-foreground inset-ring-2 inset-ring-primary/70 hover:bg-primary/25'
        : variantStyles[variant];
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          'inline-flex items-center justify-center font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
          appearance,
          sizeStyles[size],
          className
        )}
        {...props}
        aria-busy={loading || undefined}
      >
        {loading && (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';

interface ToggleButtonProps extends Omit<ButtonProps, 'variant'> {
  'aria-pressed': boolean;
}

const ToggleButton = forwardRef<HTMLButtonElement, ToggleButtonProps>(
  ({ 'aria-pressed': pressed, size = 'sm', className, children, ...props }, ref) => (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      size={size}
      aria-pressed={pressed}
      className={cn(
        'relative shrink-0 whitespace-nowrap',
        size !== 'icon' && 'h-11',
        !pressed && 'bg-muted/30 text-muted-foreground inset-ring inset-ring-border',
        className
      )}
      {...props}
    >
      {children}
      {size === 'icon' ? (
        pressed && (
          <Check
            aria-hidden="true"
            className="absolute right-0 bottom-0 size-3.5 rounded-full bg-primary p-0.5 text-primary-foreground"
            strokeWidth={4}
          />
        )
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            'w-8 rounded py-0.5 text-center text-[10px] font-bold leading-3',
            pressed ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'
          )}
        >
          {pressed ? 'ON' : 'OFF'}
        </span>
      )}
    </Button>
  )
);
ToggleButton.displayName = 'ToggleButton';

export { Button, ToggleButton };
export type { ButtonProps, ToggleButtonProps };
