'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, RefreshCcw, Terminal, X, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getAgentToolAction, type AgentToolCardModel } from '@/lib/ai-agents/tool-catalog';
import type { AgentSession, AgentToolAction, AgentToolJob, AgentToolStatus } from '../../types';
import { agentIcons } from '../constants';

const JOBS_ENDPOINT = '/api/modules/ai-agents/tools/jobs';

function primaryActionFor(tool: AgentToolCardModel): AgentToolAction | null {
  if (!tool.command) return null;
  return tool.installed ? 'update' : 'install';
}

function commandText(command?: string[]): string {
  return command?.join(' ') ?? 'No command configured';
}

async function fetchToolJobs(): Promise<AgentToolJob[]> {
  const res = await fetch(JOBS_ENDPOINT, { cache: 'no-store' });
  if (!res.ok) return [];
  const data = (await res.json()) as { jobs?: AgentToolJob[] };
  return data.jobs ?? [];
}

export interface ToolModalProps {
  tool: AgentToolCardModel;
  sessions: AgentSession[];
  status: AgentToolStatus | undefined;
  statusLabel: string;
  onClose: () => void;
}

export function ToolModal({ tool, sessions, status, statusLabel, onClose }: ToolModalProps) {
  const [jobs, setJobs] = useState<AgentToolJob[]>([]);
  const [startingAction, setStartingAction] = useState<AgentToolAction | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const action = primaryActionFor(tool);
  const configuredAction = action ? getAgentToolAction(tool.type, action) : undefined;
  const activeJob = jobs.find((job) => job.toolType === tool.type);
  const hasRunningJob = activeJob?.status === 'running' || activeJob?.status === 'queued';

  const refreshJobs = useCallback(async () => {
    const nextJobs = await fetchToolJobs();
    setJobs(nextJobs.filter((job) => job.toolType === tool.type));
  }, [tool.type]);

  useEffect(() => {
    void refreshJobs();
  }, [refreshJobs]);

  useEffect(() => {
    if (!hasRunningJob) return;
    const interval = window.setInterval(() => {
      void refreshJobs();
    }, 1_000);
    return () => window.clearInterval(interval);
  }, [hasRunningJob, refreshJobs]);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  }, [onClose]);

  const startAction = useCallback(
    async (nextAction: AgentToolAction) => {
      setStartingAction(nextAction);
      try {
        const res = await fetch(JOBS_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ toolType: tool.type, action: nextAction }),
        });
        if (res.ok) {
          const data = (await res.json()) as { job: AgentToolJob };
          setJobs((current) => [data.job, ...current.filter((job) => job.id !== data.job.id)]);
          await refreshJobs();
        }
      } finally {
        setStartingAction(null);
      }
    },
    [refreshJobs, tool.type]
  );

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-background/80 backdrop-blur-sm"
        onClick={onClose}
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="tool-modal-title"
        className="relative max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border p-5">
          <div className="flex items-start gap-3 min-w-0">
            <div
              aria-hidden="true"
              className="h-11 w-11 shrink-0 rounded-lg bg-secondary flex items-center justify-center font-bold"
            >
              {agentIcons[tool.type]}
            </div>
            <div className="min-w-0">
              <h3 id="tool-modal-title" className="text-lg font-semibold">
                {tool.name}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">{tool.description}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge variant={tool.cardStatus === 'update-available' ? 'default' : 'secondary'}>
                  {statusLabel}
                </Badge>
                {status?.latestVersion ? (
                  <Badge variant="outline">latest {status.latestVersion}</Badge>
                ) : null}
              </div>
            </div>
          </div>
          <Button
            ref={closeButtonRef}
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={`Close ${tool.name} details`}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </Button>
        </div>

        <div className="max-h-[calc(90vh-88px)] overflow-y-auto p-5 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)] gap-4">
            <section className="space-y-4">
              <InfoGrid tool={tool} status={status} />
              <ActionPanel
                tool={tool}
                action={action}
                command={configuredAction?.command}
                disabled={startingAction !== null || hasRunningJob || !configuredAction}
                loading={startingAction !== null}
                onRun={startAction}
              />
              <ConsolePanel job={activeJob} />
            </section>
            <section className="space-y-4">
              <SettingsPanel tool={tool} />
              <SessionsPanel tool={tool} sessions={sessions} />
            </section>
          </div>
        </div>
      </section>
    </div>
  );
}

function InfoGrid({
  tool,
  status,
}: {
  tool: AgentToolCardModel;
  status: AgentToolStatus | undefined;
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <InfoTile
        label={tool.installed ? 'Command path' : 'Missing command'}
        value={status?.path ?? status?.error ?? 'Not detected'}
      />
      <InfoTile label="Current version" value={status?.version ?? 'Unknown'} />
      <InfoTile label="Default launch mode" value={tool.defaultMode} />
      <InfoTile label="Launch command" value={tool.launchCommand} />
    </div>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium break-words">{value}</p>
    </div>
  );
}

function ActionPanel({
  tool,
  action,
  command,
  disabled,
  loading,
  onRun,
}: {
  tool: AgentToolCardModel;
  action: AgentToolAction | null;
  command?: string[];
  disabled: boolean;
  loading: boolean;
  onRun: (action: AgentToolAction) => void;
}) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold">Install / Update</h4>
          <p className="text-xs text-muted-foreground">
            The command runs in the background and output stays available here.
          </p>
        </div>
        {action ? (
          <Button
            type="button"
            onClick={() => onRun(action)}
            disabled={disabled}
            loading={loading}
            variant={tool.installed ? 'default' : 'secondary'}
          >
            {tool.installed ? (
              <RefreshCcw aria-hidden="true" className="h-4 w-4" />
            ) : (
              <Download aria-hidden="true" className="h-4 w-4" />
            )}
            {tool.installed ? 'Update' : 'Install'}
          </Button>
        ) : null}
      </div>
      <div className="rounded-lg border border-border bg-background p-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Terminal aria-hidden="true" className="h-3.5 w-3.5" />
          Command preview
        </div>
        <p className="mt-2 break-all font-mono text-xs">{commandText(command)}</p>
      </div>
    </div>
  );
}

function ConsolePanel({ job }: { job?: AgentToolJob }) {
  return (
    <div className="rounded-lg border border-border bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">Console</h4>
        <Badge
          role="status"
          aria-live="polite"
          variant={
            job?.status === 'succeeded'
              ? 'default'
              : job?.status === 'failed'
                ? 'destructive'
                : 'secondary'
          }
        >
          {job?.status ?? 'no jobs yet'}
        </Badge>
      </div>
      <pre
        role="region"
        aria-label="Console output"
        tabIndex={0}
        className="mt-3 min-h-[220px] max-h-[360px] overflow-auto rounded-lg border border-border bg-muted/30 p-3 text-xs whitespace-pre-wrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {job?.output ?? 'Start an install or update to stream output here.'}
      </pre>
      {job?.exitCode !== undefined ? (
        <p className="mt-2 text-xs text-muted-foreground">Exit code {job.exitCode}</p>
      ) : null}
    </div>
  );
}

function SettingsPanel({ tool }: { tool: AgentToolCardModel }) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 p-4">
      <h4 className="text-sm font-semibold">{tool.name} Settings</h4>
      <div className="mt-3 grid grid-cols-1 gap-2">
        {tool.settings.map((setting) => (
          <InfoTile key={setting.label} label={setting.label} value={setting.value} />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {tool.capabilities.map((capability) => (
          <Badge key={capability} variant="secondary">
            {capability}
          </Badge>
        ))}
      </div>
    </div>
  );
}

function SessionsPanel({ tool, sessions }: { tool: AgentToolCardModel; sessions: AgentSession[] }) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 p-4">
      <h4 className="text-sm font-semibold">Recent {tool.name} Sessions</h4>
      <div className="mt-3 space-y-2">
        {sessions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            No sessions detected for this tool yet.
          </div>
        ) : (
          sessions.slice(0, 4).map((session) => (
            <div
              key={session.id}
              className="rounded-lg border border-border bg-background p-3 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{session.agent.displayName}</p>
                <p className="text-xs text-muted-foreground truncate">
                  {session.environment.repository ?? session.environment.workingDirectory}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {session.status === 'error' ? (
                  <XCircle aria-hidden="true" className="h-4 w-4 text-destructive" />
                ) : (
                  <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-success" />
                )}
                <Badge variant={session.status === 'running' ? 'default' : 'secondary'}>
                  {session.status}
                </Badge>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
