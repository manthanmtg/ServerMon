'use client';

import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import type { DockerContainerSummary } from '../../types';

const filters = [
  { name: 'All', dot: '' },
  { name: 'Running', dot: 'bg-success' },
  { name: 'Stopped', dot: 'bg-muted-foreground' },
  { name: 'Paused', dot: 'bg-warning' },
] as const;
export type ContainerFilter = (typeof filters)[number]['name'];

export function matchesState(state: string, filter: ContainerFilter) {
  if (filter === 'All') return true;
  if (filter === 'Stopped') return ['exited', 'dead', 'created', 'stopped'].includes(state);
  return state === filter.toLowerCase();
}

export function DockerStats({
  containers,
  active,
  onChange,
}: {
  containers: DockerContainerSummary[];
  active: ContainerFilter;
  onChange: (value: ContainerFilter) => void;
}) {
  const counts = useMemo(
    () => filters.map(({ name }) => containers.filter((c) => matchesState(c.state, name)).length),
    [containers]
  );

  return (
    <div
      role="group"
      aria-label="Container status"
      className="grid w-full grid-cols-4 items-center gap-1 @min-[26rem]:flex @min-[26rem]:w-auto"
    >
      {filters.map(({ name, dot }, index) => (
        <button
          key={name}
          type="button"
          aria-pressed={active === name}
          onClick={() => onChange(name)}
          className={cn(
            'inline-flex min-h-11 items-center justify-center rounded-md text-xs @max-[26rem]:flex-col-reverse @min-[26rem]:gap-1.5 @min-[26rem]:px-2.5 @min-[26rem]:text-sm focus-visible:outline-primary',
            active === name
              ? 'bg-primary/10 font-medium text-primary'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          {dot && <span className={cn('hidden size-2 rounded-full @min-[26rem]:block', dot)} />}
          {name}{' '}
          <span className="tabular-nums text-base font-semibold @min-[26rem]:text-xs">
            {counts[index]}
          </span>
        </button>
      ))}
    </div>
  );
}
