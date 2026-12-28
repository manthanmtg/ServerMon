'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, Package, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/lib/utils';
import RunnerDialog from '@/modules/script-runner/ui/RunnerDialog';
import type { PythonBuildStage, PythonEnvironmentDetail, PythonRevision } from '../types';

export interface EnvironmentDetailsProps {
  environment: PythonEnvironmentDetail;
  online: boolean;
  onChanged: () => void;
  onBack: () => void;
  request: <T>(path?: string, init?: RequestInit) => Promise<T>;
  message: (error: unknown) => string;
  stages: Record<PythonBuildStage, string>;
  label: (environment: {
    deleting?: boolean;
    deleteError?: string;
    active?: PythonRevision;
    latest?: PythonRevision;
  }) => string;
}

function building(revision?: PythonRevision) {
  return !!revision && ['queued', 'creating', 'installing', 'checking'].includes(revision.stage);
}

function date(value?: string) {
  return value ? new Date(value).toLocaleString() : '—';
}

export default function EnvironmentDetails({
  environment,
  online,
  onChanged,
  onBack,
  request,
  message,
  stages,
  label,
}: EnvironmentDetailsProps) {
  const [tab, setTab] = useState<'Overview' | 'Dependencies' | 'Activity'>('Overview');
  const [draft, setDraft] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = environment.revisions.find(({ id }) => id === environment.active?.id);
  const inProgress = building(environment.latest) || !!environment.deleting;
  const requirements = draft ?? environment.requirements;

  async function action(path: string, method: string, success: string, body?: object) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`/${environment.id}${path}`, {
        method,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (method === 'PATCH') setDraft(undefined);
      setDeleting(false);
      setNotice(success);
      onChanged();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sr-panel" aria-label="Environment detail">
      <header className="sr-panel-header flex-wrap">
        <div className="min-w-0">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Back to environments"
            onClick={onBack}
          >
            <ChevronLeft size={18} />
          </Button>
          <h2 className="break-words">{environment.name}</h2>
        </div>
        <span className="sr-muted">{label(environment)}</span>
      </header>
      <div className="grid gap-4 p-3 sm:p-4">
        <nav aria-label="Environment views" className="sr-segment flex-wrap">
          {(['Overview', 'Dependencies', 'Activity'] as const).map((view) => (
            <button
              key={view}
              type="button"
              aria-pressed={tab === view}
              onClick={() => setTab(view)}
            >
              {view}
            </button>
          ))}
        </nav>
        {notice && (
          <p className="sr-notice" role="status">
            {notice}
          </p>
        )}
        {error && !deleting && (
          <p className="sr-error" role="alert">
            {error}
          </p>
        )}
        {environment.deleteError && (
          <p className="sr-error" role="alert">
            {environment.deleteError}
          </p>
        )}
        {tab === 'Overview' && (
          <>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ['Python', active?.pythonVersion ?? environment.interpreterId],
                ['Active revision', active?.id.slice(0, 8) ?? '—'],
                [
                  'Last successful build',
                  date(
                    environment.revisions.find(({ pythonVersion }) => !!pythonVersion)?.finishedAt
                  ),
                ],
                ['Stored revisions', formatBytes(environment.diskBytes)],
              ].map(([heading, value]) => (
                <div key={heading} className="rounded-md border border-[var(--sr-edge)] p-3">
                  <dt className="sr-muted">{heading}</dt>
                  <dd className="mt-1 font-medium tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="grid gap-2">
              <h3 className="text-sm font-semibold">Linked scripts</h3>
              {environment.consumers.length ? (
                <ul className="divide-y divide-[var(--sr-edge)] rounded-md border border-[var(--sr-edge)]">
                  {environment.consumers.map((consumer) => (
                    <li
                      key={consumer.id}
                      className="flex flex-wrap justify-between gap-2 p-3 text-sm"
                    >
                      <span className="break-words">{consumer.title}</span>
                      {consumer.scheduled && <span className="sr-muted">Schedule enabled</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="sr-muted">No saved scripts use this environment.</p>
              )}
              <Link
                href="/scripts"
                className="w-fit text-sm text-primary underline underline-offset-4"
              >
                Open Script Runner
              </Link>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  !online ||
                  busy ||
                  building(environment.latest) ||
                  (!!environment.deleting && !environment.deleteError) ||
                  environment.scriptsCount > 0
                }
                onClick={() => {
                  setError('');
                  setDeleting(true);
                }}
              >
                <Trash2 size={15} />{' '}
                {environment.deleteError ? 'Retry deletion' : 'Delete environment'}
              </Button>
              {environment.scriptsCount > 0 && (
                <p className="sr-muted">
                  Unlink the saved scripts before deleting this environment.
                </p>
              )}
            </div>
          </>
        )}
        {tab === 'Dependencies' && (
          <>
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy && !inProgress && online)
                  void action('', 'PATCH', 'Build queued.', { requirements });
              }}
            >
              <label className="sr-field">
                <span>Requirements</span>
                <textarea
                  className="sr-input sr-mono py-2!"
                  rows={7}
                  maxLength={32768}
                  value={requirements}
                  disabled={busy || inProgress}
                  onChange={(event) => setDraft(event.target.value)}
                />
              </label>
              <p className="sr-muted">
                Build an update to apply these dependencies. Successful builds become active for new
                runs.
              </p>
              <Button
                type="submit"
                className="w-fit"
                loading={busy}
                disabled={!online || inProgress}
              >
                Build update
              </Button>
            </form>
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <Package size={16} /> Installed packages
            </h3>
            {active?.packages?.length ? (
              <ul className="grid gap-1 rounded-md border border-[var(--sr-edge)] p-3 sm:grid-cols-2 lg:grid-cols-3">
                {active.packages.map((pkg, index) => (
                  <li
                    key={`${pkg.name}-${index}`}
                    className="flex min-w-0 flex-wrap justify-between gap-x-3 border-b border-[var(--sr-edge)] p-2 text-sm"
                  >
                    <code className="wrap-anywhere">{pkg.name}</code>
                    <span className="sr-muted">{pkg.version}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sr-muted">Package details appear after the first successful build.</p>
            )}
          </>
        )}
        {tab === 'Activity' && (
          <ul className="divide-y divide-[var(--sr-edge)] rounded-md border border-[var(--sr-edge)]">
            {environment.revisions.map((revision) => (
              <li key={revision.id} className="grid gap-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="text-sm">
                      Revision <code>{revision.id.slice(0, 8)}</code>
                    </strong>
                    <p className="sr-muted">
                      {stages[revision.stage]}
                      {revision.id === active?.id && ' · Active'} · {date(revision.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {revision.diskBytes ? (
                      <span className="sr-muted">{formatBytes(revision.diskBytes)}</span>
                    ) : null}
                    {revision.stage === 'ready' && revision.id !== active?.id && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy || inProgress}
                        onClick={() =>
                          void action('/restore', 'POST', 'Revision restored.', {
                            revisionId: revision.id,
                          })
                        }
                      >
                        Restore revision {revision.id.slice(0, 8)}
                      </Button>
                    )}
                  </div>
                </div>
                {revision.error && <p className="sr-error">{revision.error}</p>}
                {revision.log && (
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">Build log</summary>
                    <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-[var(--sr-inset)] p-3 text-xs whitespace-pre-wrap wrap-anywhere">
                      {revision.log}
                    </pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {deleting && (
        <RunnerDialog
          title="Delete Python environment?"
          busy={busy}
          onClose={() => setDeleting(false)}
        >
          <div className="sr-dialog-form">
            <p className="sr-muted">Delete {environment.name} and its stored revisions.</p>
            {error && (
              <p className="sr-error" role="alert">
                {error}
              </p>
            )}
            <footer className="sr-dialog-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleting(false)}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                loading={busy}
                onClick={() => void action('', 'DELETE', 'Deletion queued.')}
              >
                Delete environment
              </Button>
            </footer>
          </div>
        </RunnerDialog>
      )}
    </section>
  );
}
