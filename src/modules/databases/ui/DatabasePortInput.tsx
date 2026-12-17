import { CircleCheck, CircleAlert, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { useDatabasePort } from './useDatabasePort';

export function DatabasePortInput({
  id,
  port,
  value,
  onChange,
  hostLabel,
  disabled,
  gateway = false,
}: {
  id: string;
  port: ReturnType<typeof useDatabasePort>;
  value: string;
  onChange: (value: string) => void;
  hostLabel: string;
  disabled?: boolean;
  gateway?: boolean;
}) {
  return (
    <>
      <div className="flex gap-2">
        <input
          id={id}
          className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/20"
          type="number"
          min={gateway ? 1024 : 1}
          placeholder={gateway ? 'Automatic' : undefined}
          max={65535}
          value={value}
          disabled={disabled}
          aria-describedby={id + '-status'}
          aria-invalid={port.state === 'busy' || port.state === 'invalid'}
          onChange={(event) => onChange(event.target.value)}
          required={!gateway}
        />
        <Button
          type="button"
          variant="outline"
          className="h-11 shrink-0"
          disabled={port.state === 'offline' || disabled}
          loading={port.state === 'suggesting'}
          onClick={port.suggest}
        >
          Get a port
        </Button>
      </div>
      <div
        id={id + '-status'}
        role="status"
        aria-live="polite"
        className="flex min-h-5 items-center gap-1.5 text-xs text-muted-foreground"
      >
        {port.state === 'automatic' ? (
          'The hub will choose a port when you publish.'
        ) : port.state === 'available' ? (
          <span className="flex items-center gap-1.5 wrap-anywhere text-success">
            <CircleCheck aria-hidden className="size-4 shrink-0" />
            Port {value} is available on {hostLabel}.
          </span>
        ) : port.state === 'checking' || port.state === 'suggesting' ? (
          <>
            <LoaderCircle aria-hidden className="size-4 animate-spin" />
            {port.state === 'checking' ? 'Checking port…' : 'Finding an available port…'}
          </>
        ) : (
          <span className="flex items-center gap-1.5 text-destructive">
            <CircleAlert aria-hidden className="size-4 shrink-0" />
            {port.state === 'busy' ? (
              'Port is in use or reserved. Choose another port.'
            ) : port.state === 'offline' ? (
              'Machine offline. Choose another machine.'
            ) : port.state === 'invalid' ? (
              gateway ? (
                'Enter a port from 1024 to 65535.'
              ) : (
                'Enter a port from 1 to 65535.'
              )
            ) : (
              <>
                Could not check this port.
                <button type="button" className="font-medium underline" onClick={port.retry}>
                  Retry
                </button>
              </>
            )}
          </span>
        )}
      </div>
    </>
  );
}
