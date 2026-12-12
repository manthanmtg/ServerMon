'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Pencil, Play, Plus, Square } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { useRunnerMobile } from '../useRunnerMobile';
import type { AIRunnerAutoflowDTO } from '../types';
import { getAutoflowCompletionCounts } from './AutoFlowView';

type AutoflowStatusFilter = 'all' | AIRunnerAutoflowDTO['status'];

interface AutoFlowRunsViewProps {
  autoflows: AIRunnerAutoflowDTO[];
  startAutoflow: (id: string) => Promise<void>;
  cancelAutoflow: (id: string) => Promise<void>;
  editAutoflow: (id: string) => void;
  revealHistoryRun: (runId: string) => Promise<void>;
  isActionPending: (key: string) => boolean;
  runExclusiveAction: (key: string, action: () => Promise<void>) => Promise<void>;
  onCreateNew: () => void;
}

const STATUS_FILTERS: Array<{ id: AutoflowStatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'running', label: 'Running' },
  { id: 'completed', label: 'Completed' },
  { id: 'failed', label: 'Failed' },
  { id: 'draft', label: 'Draft' },
  { id: 'canceled', label: 'Canceled' },
];

function getAutoflowStatusVariant(status: AIRunnerAutoflowDTO['status']) {
  if (status === 'completed') return 'success' as const;
  if (status === 'failed') return 'destructive' as const;
  if (status === 'running') return 'default' as const;
  return 'outline' as const;
}

export function AutoFlowRunsView({
  autoflows,
  startAutoflow,
  cancelAutoflow,
  editAutoflow,
  revealHistoryRun,
  isActionPending,
  runExclusiveAction,
  onCreateNew,
}: AutoFlowRunsViewProps) {
  const [statusFilter, setStatusFilter] = useState<AutoflowStatusFilter>('all');
  const [flowToCancel, setFlowToCancel] = useState<AIRunnerAutoflowDTO | null>(null);
  const mobile = useRunnerMobile();
  const autoflowCompletionCounts = useMemo(
    () => getAutoflowCompletionCounts(autoflows),
    [autoflows]
  );

  const statusCounts = useMemo(() => {
    const counts: Record<AutoflowStatusFilter, number> = {
      all: autoflows.length,
      running: 0,
      completed: 0,
      failed: 0,
      draft: 0,
      canceled: 0,
    };
    for (const autoflow of autoflows) {
      counts[autoflow.status] = (counts[autoflow.status] ?? 0) + 1;
    }
    return counts;
  }, [autoflows]);

  const filteredAutoflows = useMemo(
    () =>
      statusFilter === 'all'
        ? autoflows
        : autoflows.filter((autoflow) => autoflow.status === statusFilter),
    [autoflows, statusFilter]
  );

  if (mobile) {
    return (
      <section aria-label="AutoFlow runs" className="min-w-0 space-y-2">
        <div className="flex items-center justify-between gap-2 pb-1">
          <select
            aria-label="AutoFlow status"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as AutoflowStatusFilter)}
            className="min-h-11 min-w-0 rounded-xl border border-border bg-card px-2 text-sm"
          >
            {STATUS_FILTERS.map(({ id, label }) => (
              <option key={id} value={id}>
                {id === 'all' ? 'All statuses' : label} ({statusCounts[id]})
              </option>
            ))}
          </select>
          <Button variant="outline" className="min-h-11" onClick={onCreateNew}>
            <Plus className="size-4" aria-hidden="true" /> New flow
          </Button>
        </div>
        {filteredAutoflows.map((flow) => {
          const completed = autoflowCompletionCounts[flow._id] ?? 0;
          const failed = flow.items
            .slice()
            .reverse()
            .find((item) => item.status === 'failed');
          const current = flow.items.find((item) => item.status === 'running');
          const active = flow.status === 'running';
          return (
            <article
              key={flow._id}
              className="min-w-0 rounded-2xl border border-border/70 bg-card shadow-sm"
            >
              <details className="group">
                <summary className="flex min-h-20 cursor-pointer list-none items-start gap-2 px-3.5 py-3 focus-visible:outline-2 focus-visible:outline-ring">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold wrap-anywhere">{flow.name}</h3>
                      <Badge variant={getAutoflowStatusVariant(flow.status)}>{flow.status}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {completed}/{flow.items.length} completed · {flow.mode}
                    </p>
                    {flow.items.length > 0 && (
                      <progress
                        value={completed}
                        max={flow.items.length}
                        aria-label="Completed steps"
                        className="block h-1.5 w-full accent-primary"
                      />
                    )}
                    {(current || failed) && (
                      <p className="truncate text-xs text-muted-foreground">
                        {current ? 'Running' : 'Failed'} · {(current ?? failed)?.name}
                      </p>
                    )}
                  </div>
                  <ChevronDown
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                  />
                </summary>
                <ol className="space-y-1 border-t border-border/50 px-2 py-2">
                  {flow.items.map((item, index) => {
                    const row = (
                      <>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {index + 1}
                        </span>
                        <span className="min-w-0 flex-1 text-sm wrap-anywhere">
                          {item.name}
                          {item.lastError && (
                            <span className="mt-1 block text-xs text-destructive">
                              {item.lastError}
                            </span>
                          )}
                        </span>
                        <Badge
                          variant={
                            item.status === 'failed'
                              ? 'destructive'
                              : item.status === 'completed'
                                ? 'success'
                                : 'outline'
                          }
                        >
                          {item.status}
                        </Badge>
                        {item.runId && (
                          <ChevronRight
                            aria-hidden="true"
                            className="size-4 text-muted-foreground"
                          />
                        )}
                      </>
                    );
                    const classes =
                      'flex min-h-11 w-full items-center gap-2 rounded-xl bg-muted/35 px-2 py-1.5 text-left';
                    return (
                      <li key={item._id ?? index}>
                        {item.runId ? (
                          <button
                            type="button"
                            aria-label={`Open output for ${item.name}`}
                            className={cn(
                              classes,
                              'hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring'
                            )}
                            onClick={(event) => {
                              event.currentTarget.focus({ preventScroll: true });
                              if (item.runId) void revealHistoryRun(item.runId);
                            }}
                          >
                            {row}
                          </button>
                        ) : (
                          <div className={classes}>{row}</div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </details>
              <div className="flex flex-wrap gap-2 border-t border-border/50 px-2 py-1.5">
                {active ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="min-h-11 text-destructive"
                    onClick={() => setFlowToCancel(flow)}
                    loading={isActionPending(`autoflow:cancel:${flow._id}`)}
                  >
                    <Square className="size-4" aria-hidden="true" /> Cancel flow
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="min-h-11"
                      onClick={() =>
                        void runExclusiveAction(`autoflow:start:${flow._id}`, () =>
                          startAutoflow(flow._id)
                        )
                      }
                      loading={isActionPending(`autoflow:start:${flow._id}`)}
                    >
                      <Play className="size-4" aria-hidden="true" />{' '}
                      {flow.status === 'draft' ? 'Start' : 'Restart'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-11"
                      onClick={() => editAutoflow(flow._id)}
                    >
                      <Pencil className="size-4" aria-hidden="true" /> Edit
                    </Button>
                  </>
                )}
              </div>
            </article>
          );
        })}
        {!filteredAutoflows.length && (
          <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            {autoflows.length ? `No ${statusFilter} AutoFlows.` : 'No AutoFlows yet.'}
          </p>
        )}
        <ConfirmationModal
          isOpen={flowToCancel !== null}
          onConfirm={() => {
            if (!flowToCancel) return;
            const { _id } = flowToCancel;
            setFlowToCancel(null);
            void runExclusiveAction(`autoflow:cancel:${_id}`, () => cancelAutoflow(_id));
          }}
          onCancel={() => setFlowToCancel(null)}
          title="Cancel this AutoFlow?"
          message={flowToCancel?.name ?? ''}
          confirmLabel="Cancel flow"
          cancelLabel="Keep running"
          variant="danger"
        />
      </section>
    );
  }

  return (
    <div
      id="runner-tab-autoflow-runs"
      role="tabpanel"
      aria-labelledby="tab-autoflow-runs"
      className="space-y-4"
    >
      {autoflows.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter AutoFlow runs">
            {STATUS_FILTERS.filter(
              (filter) => filter.id === 'all' || statusCounts[filter.id] > 0
            ).map((filter) => (
              <Button
                key={filter.id}
                size="sm"
                variant={statusFilter === filter.id ? 'default' : 'outline'}
                onClick={() => setStatusFilter(filter.id)}
                className="h-8 gap-1.5 px-3 text-xs"
              >
                <span>{filter.label}</span>
                <span className="opacity-70">{statusCounts[filter.id]}</span>
              </Button>
            ))}
          </div>
          <Button size="sm" variant="outline" onClick={onCreateNew} className="h-8 text-xs">
            <Plus className="h-3.5 w-3.5" />
            New AutoFlow
          </Button>
        </div>
      ) : null}

      <div className="space-y-4">
        {filteredAutoflows.map((autoflow) => {
          const completedCount = autoflowCompletionCounts[autoflow._id] ?? 0;
          const totalCount = autoflow.items.length;
          const progressPercent =
            totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

          return (
            <Card key={autoflow._id} className="overflow-hidden border-border/60">
              <CardContent className="space-y-4 p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold tracking-tight">{autoflow.name}</h3>
                      <Badge variant={getAutoflowStatusVariant(autoflow.status)}>
                        {autoflow.status}
                      </Badge>
                      <Badge variant="outline">{autoflow.mode}</Badge>
                      <span className="text-xs text-muted-foreground">
                        {completedCount}/{totalCount} complete
                      </span>
                    </div>
                    {totalCount > 0 ? (
                      <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            'h-full rounded-full transition-all',
                            autoflow.status === 'failed' ? 'bg-destructive' : 'bg-primary'
                          )}
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {autoflow.status !== 'running' ? (
                      <Button
                        size="sm"
                        onClick={() =>
                          void runExclusiveAction(`autoflow:start:${autoflow._id}`, () =>
                            startAutoflow(autoflow._id)
                          )
                        }
                        loading={isActionPending(`autoflow:start:${autoflow._id}`)}
                      >
                        <Play className="h-4 w-4" />
                        Restart
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() =>
                          void runExclusiveAction(`autoflow:cancel:${autoflow._id}`, () =>
                            cancelAutoflow(autoflow._id)
                          )
                        }
                        loading={isActionPending(`autoflow:cancel:${autoflow._id}`)}
                      >
                        <Square className="h-4 w-4" />
                        Cancel
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={autoflow.status === 'running'}
                      onClick={() => editAutoflow(autoflow._id)}
                      title={
                        autoflow.status === 'running'
                          ? 'Stop this flow before editing'
                          : 'Edit this AutoFlow'
                      }
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                  </div>
                </div>

                {autoflow.items.length > 0 ? (
                  <div className="grid gap-2 md:grid-cols-2">
                    {autoflow.items.map((item, index) => (
                      <button
                        type="button"
                        key={item._id ?? `${autoflow._id}-${index}`}
                        disabled={!item.runId}
                        onClick={() => {
                          if (item.runId) void revealHistoryRun(item.runId);
                        }}
                        className={cn(
                          'grid min-h-10 w-full items-center gap-2 rounded-lg border border-border/50 bg-background/70 px-3 py-2 text-left text-xs transition-colors sm:grid-cols-[32px_1fr_auto]',
                          item.runId
                            ? 'cursor-pointer hover:border-primary/40 hover:bg-accent/30 focus:outline-none focus:ring-2 focus:ring-ring/40'
                            : 'cursor-default'
                        )}
                        title={item.runId ? 'Open this step in history' : 'No history run yet'}
                      >
                        <span className="font-mono text-muted-foreground">#{index + 1}</span>
                        <span className="min-w-0 truncate font-medium">{item.name}</span>
                        <Badge
                          variant={
                            item.status === 'completed'
                              ? 'success'
                              : item.status === 'failed'
                                ? 'destructive'
                                : item.status === 'running'
                                  ? 'default'
                                  : 'outline'
                          }
                          className="justify-self-start sm:justify-self-end"
                        >
                          {item.status}
                        </Badge>
                      </button>
                    ))}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          );
        })}

        {autoflows.length === 0 ? (
          <Card className="border-border/60">
            <CardContent className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              <p className="text-sm text-muted-foreground">No AutoFlows yet.</p>
              <Button size="sm" variant="outline" onClick={onCreateNew}>
                <Plus className="h-4 w-4" />
                Create AutoFlow
              </Button>
            </CardContent>
          </Card>
        ) : filteredAutoflows.length === 0 ? (
          <Card className="border-border/60">
            <CardContent className="px-6 py-12 text-center text-sm text-muted-foreground">
              No {statusFilter} AutoFlows.
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
