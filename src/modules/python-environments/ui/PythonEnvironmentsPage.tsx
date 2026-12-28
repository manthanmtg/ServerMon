'use client';

import { useEffect, useMemo, useState } from 'react';
import { Activity, Boxes, ChevronLeft, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/lib/utils';
import { isAbortError, resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { PythonEnvironmentDetail, PythonEnvironmentOverview, PythonRevision } from '../types';
import PythonInterpretersPanel from './PythonInterpretersPanel';
import CreateEnvironment from './CreateEnvironment';
import EnvironmentDetails from './EnvironmentDetails';
import '@/modules/script-runner/ui/script-runner.css';

const api = '/api/modules/python-environments';
const REQUEST_TIMEOUT_MS = 10_000;
const TRANSIENT_RETRY_STATUSES = [502, 503, 504];
const stages = {
  queued: 'Queued',
  creating: 'Creating',
  installing: 'Installing packages',
  checking: 'Checking dependencies',
  ready: 'Ready',
  failed: 'Build failed',
  removing: 'Cleaning up',
  pruned: 'Pruned',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractApiError(value: unknown): string | null {
  if (!isRecord(value)) return null;
  return typeof value.error === 'string' && value.error.trim().length > 0 ? value.error : null;
}

function isPythonEnvironmentOverview(value: unknown): value is PythonEnvironmentOverview {
  return (
    isRecord(value) &&
    typeof value.online === 'boolean' &&
    typeof value.supported === 'boolean' &&
    Array.isArray(value.interpreters) &&
    Array.isArray(value.interpreterInstalls) &&
    Array.isArray(value.environments)
  );
}

function isPythonEnvironmentDetail(value: unknown): value is PythonEnvironmentDetail {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.interpreterId === 'string' &&
    typeof value.requirements === 'string' &&
    typeof value.scriptsCount === 'number' &&
    typeof value.diskBytes === 'number' &&
    Array.isArray(value.revisions) &&
    Array.isArray(value.consumers)
  );
}

async function request<T>(path = '', init?: RequestInit): Promise<T> {
  const response = await resilientFetch(api + path, {
    ...init,
    cache: 'no-store',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    timeout: REQUEST_TIMEOUT_MS,
    retries: 1,
    retryDelay: 500,
    retryOnStatuses: TRANSIENT_RETRY_STATUSES,
  });
  const data = await safeJson<unknown>(response);
  if (!response.ok) {
    throw new Error(extractApiError(data) ?? 'Python Environments is unavailable.');
  }
  if (!isRecord(data)) {
    throw new Error('Received an invalid response from Python Environments.');
  }
  return data as T;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'The operation could not be completed.';
}

function label(environment: {
  deleting?: boolean;
  deleteError?: string;
  active?: PythonRevision;
  latest?: PythonRevision;
}) {
  if (environment.deleteError) return 'Deletion failed';
  if (environment.deleting) return 'Deleting';
  const { active, latest } = environment;
  if (active && latest && active.id !== latest.id) {
    if (latest.stage === 'ready' || latest.stage === 'pruned') return 'Ready';
    return `Ready · ${stages[latest.stage]}`;
  }
  return latest ? stages[latest.stage] : 'Unavailable';
}

export default function PythonEnvironmentsPage() {
  const [overview, setOverview] = useState<PythonEnvironmentOverview>();
  const [detail, setDetail] = useState<PythonEnvironmentDetail>();
  const [selectedId, setSelectedId] = useState<string>();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      try {
        const result = await request<unknown>('', { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!isPythonEnvironmentOverview(result)) {
          throw new Error('Received an invalid Python Environments overview.');
        }
        setOverview(result);
        if (selectedId && result.environments.some(({ id }) => id === selectedId)) {
          const selected = await request<unknown>(`/${selectedId}`, {
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          if (!isPythonEnvironmentDetail(selected)) {
            throw new Error('Received an invalid Python environment response.');
          }
          setDetail(selected);
        } else if (selectedId) {
          setSelectedId(undefined);
          setDetail(undefined);
        }
        setError('');
      } catch (error) {
        if (!controller.signal.aborted && !isAbortError(error)) setError(message(error));
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void update(), 3000);
      }
    };
    void update();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [selectedId, refresh]);

  const results = useMemo(() => {
    const query = search.trim().toLowerCase();
    return overview?.environments.filter(({ name }) => name.toLowerCase().includes(query));
  }, [overview?.environments, search]);
  const reload = () => setRefresh((value) => value + 1);

  return (
    <div className="script-runner grid gap-4">
      <header className="sr-hero flex-wrap">
        <div className="sr-hero-main">
          <div className="sr-hero-icon">
            <Boxes size={26} />
          </div>
          <div>
            <h1>Python Environments</h1>
            <p>Build reusable Python dependencies for saved and scheduled scripts.</p>
          </div>
        </div>
        <Button
          type="button"
          disabled={!overview?.online || !overview.interpreters.length}
          onClick={() => setCreating(true)}
        >
          <Plus size={17} /> New environment
        </Button>
      </header>
      {error && (
        <p className="sr-error" role="alert">
          {error}
        </p>
      )}
      {overview && (!overview.online || !overview.interpreters.length) && (
        <p className="sr-notice" role="status">
          {!overview.supported
            ? 'Managed environments require the Linux Script Runner worker.'
            : (overview.workerError ??
              (overview.online
                ? 'Install a Python version to create an environment.'
                : 'The Python build worker is offline.'))}
        </p>
      )}
      {overview?.supported && !selectedId && (
        <PythonInterpretersPanel
          interpreters={overview.interpreters}
          installs={overview.interpreterInstalls}
          online={overview.online}
          onInstall={async (version) => {
            await request('/interpreters', { method: 'POST', body: JSON.stringify({ version }) });
            reload();
          }}
        />
      )}
      {selectedId ? (
        detail?.id === selectedId ? (
          <EnvironmentDetails
            key={selectedId}
            environment={detail}
            online={!!overview?.online}
            onChanged={reload}
            onBack={() => setSelectedId(undefined)}
            request={request}
            message={message}
            stages={stages}
            label={label}
          />
        ) : error ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelectedId(undefined)}
            >
              <ChevronLeft size={16} /> Back to environments
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={reload}>
              Retry
            </Button>
          </div>
        ) : (
          <p className="sr-muted" role="status">
            Loading environment…
          </p>
        )
      ) : (
        <section className="sr-panel" aria-label="Environment inventory">
          <header className="sr-panel-header">
            <div>
              <Activity size={17} />
              <h2>Environments</h2>
            </div>
          </header>
          <div className="grid gap-3 p-3 sm:p-4">
            <label className="sr-search m-0! w-full sm:max-w-xs">
              <Search size={16} />
              <span className="sr-only">Search environments</span>
              <input
                type="search"
                placeholder="Search environments…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {!overview ? (
              <p className="sr-muted" role="status">
                Loading environments…
              </p>
            ) : results?.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--sr-edge)] text-muted-foreground">
                    <tr>
                      {['Environment', 'Python', 'Status', 'Packages', 'Disk usage', 'Used by'].map(
                        (heading) => (
                          <th
                            key={heading}
                            scope="col"
                            className="px-3 py-2 font-medium whitespace-nowrap"
                          >
                            {heading}
                          </th>
                        )
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sr-edge)]">
                    {results.map((environment) => (
                      <tr key={environment.id} className="hover:bg-accent/35">
                        <th scope="row" className="px-2 py-1 text-left font-medium">
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => setSelectedId(environment.id)}
                          >
                            {environment.name}
                          </Button>
                        </th>
                        <td className="px-3 py-2">
                          {environment.active?.pythonVersion ?? environment.interpreterId}
                        </td>
                        <td className="px-3 py-2">{label(environment)}</td>
                        <td className="px-3 py-2">{environment.active?.packageCount ?? '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {formatBytes(environment.diskBytes)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {environment.scriptsCount}{' '}
                          {environment.scriptsCount === 1 ? 'script' : 'scripts'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="sr-muted">
                {search.trim()
                  ? 'No environments match your search.'
                  : 'No Python environments yet.'}
              </p>
            )}
          </div>
        </section>
      )}
      {creating && overview && (
        <CreateEnvironment
          request={request}
          message={message}
          interpreters={overview.interpreters}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setSelectedId(id);
            reload();
          }}
        />
      )}
    </div>
  );
}
