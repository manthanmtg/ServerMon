'use client';
import { useIsMobile } from '@/lib/useIsMobile';
import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Activity,
  ArrowUpRight,
  Boxes,
  ChartNoAxesCombined,
  LayoutGrid,
  MessagesSquare,
  Network,
  Plus,
  RefreshCw,
  Server,
  Settings2,
  Orbit,
  Ellipsis,
} from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Button,
  Modal,
  Context,
  api,
  send,
  type Tab,
  type Destination,
  type Workspace,
} from './shared';
import type { Dashboard } from '@/lib/llm/contract';
import { Overview, ActivityPage, Preferences } from './Overview';
import { Instances, Models, Registration } from './Inventory';
import { Endpoints } from './Endpoints';
import { Playground } from './Playground';
import { Benchmarks } from './Benchmarks';
import './llm.css';
const tabs = {
  Overview: LayoutGrid,
  Instances: Server,
  Models: Boxes,
  Endpoints: Network,
  Playground: MessagesSquare,
  Benchmarks: ChartNoAxesCombined,
  Activity,
  Settings: Settings2,
};
const views = {
  Overview,
  Instances,
  Models,
  Endpoints,
  Playground,
  Benchmarks,
  Activity: ActivityPage,
  Settings: Preferences,
};
const primaryTabs: Tab[] = ['Overview', 'Instances', 'Models', 'Playground'];
const secondaryTabs = (Object.keys(tabs) as Tab[]).filter((name) => !primaryTabs.includes(name));
export default function LLMPage() {
  const [tab, setTab] = useState<Tab>('Overview'),
    [target, setTarget] = useState<Destination>({}),
    [page, setPage] = useState(0);
  const [d, set] = useState<Dashboard>(),
    [error, fail] = useState(''),
    [offline, warn] = useState(''),
    [busy, working] = useState(false),
    [add, register] = useState(false),
    [loading, spin] = useState(false);
  const mobile = useIsMobile();
  const seq = useRef(0);
  const [more, setMore] = useState(false);
  const go = useCallback((next: Tab, t: Destination = {}) => {
    const url = new URL(location.href);
    url.searchParams.set('view', next);
    for (const field of ['instanceId', 'model', 'endpoint', 'kind'] as const) {
      const name = field === 'instanceId' ? 'instance' : field;
      const value = t[field];
      if (value) url.searchParams.set(name, value);
      else url.searchParams.delete(name);
    }
    if (url.href !== location.href) history.pushState(null, '', url);
    setTab(next);
    setTarget(t);
    setPage(0);
    fail('');
    setMore(false);
    document
      .getElementById('llm-' + next)
      ?.closest('main')
      ?.scrollTo({ top: 0 });
    if (window.scrollY) window.scrollTo(0, 0);
  }, []);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await fetch(api + '?page=' + page + '&view=' + tab, { cache: 'no-store' });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      if (n === seq.current) {
        set(data);
        warn('');
      }
    } catch (e) {
      if (n === seq.current)
        warn(
          e instanceof TypeError
            ? 'Dashboard connection interrupted. Retrying…'
            : e instanceof Error
              ? e.message
              : 'Connection lost'
        );
    }
  }, [page, tab]);
  useEffect(() => {
    function restore() {
      const q = new URLSearchParams(location.search),
        view = q.get('view');
      setTab(view && Object.hasOwn(tabs, view) ? (view as Tab) : 'Overview');
      setTarget({
        instanceId: q.get('instance') ?? undefined,
        model: q.get('model') ?? undefined,
        endpoint: q.get('endpoint') ?? undefined,
        kind: ['Explain logs', 'Summarize alerts', 'Health report', 'Troubleshoot'].find(
          (k) => k === q.get('kind')
        ),
      });
      setMore(false);
      setPage(0);
      fail('');
    }
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [refresh]);
  const run = useCallback<Workspace['run']>(
    async (action, data, id) => {
      working(true);
      fail('');
      const node = document.getElementById('ll-dialog-error');
      if (node) node.textContent = '';
      try {
        const r = await send(action, data, id);
        const result = await r.json();
        if (!r.ok) throw new Error(result.error);
        await refresh();
        return result;
      } catch (e) {
        const text = e instanceof Error ? e.message : 'Operation failed';
        if (node?.isConnected) node.textContent = text;
        else fail(text);
      } finally {
        working(false);
      }
    },
    [refresh]
  );
  const admin = d?.role === 'admin';
  const operator = admin || d?.role === 'operator';
  const workspace = useMemo<Workspace | null>(
    () =>
      d
        ? {
            d,
            admin,
            operator,
            go,
            target,
            run,
            page,
            setPage,
            busy,
          }
        : null,
    [admin, busy, d, go, operator, page, run, target]
  );
  const targetKey = useMemo(() => JSON.stringify(target), [target]);
  if (!d || !workspace)
    return offline ? (
      <div role="alert">
        {offline} <Button onClick={refresh}>Retry</Button>
      </div>
    ) : (
      <div className="space-y-4">
        <Skeleton className="h-16" />
        <Skeleton className="h-64" />
      </div>
    );
  const View = views[tab];
  return (
    <Context.Provider value={workspace}>
      <div className="ll ll-stack" data-view={tab}>
        {mobile ? (
          <>
            <nav className="ll-dock" aria-label="LLM sections">
              {primaryTabs.map((name) => {
                const Icon = tabs[name];
                return (
                  <button
                    key={name}
                    aria-current={tab === name ? 'page' : undefined}
                    onClick={() => go(name)}
                  >
                    <Icon size={19} />
                    {name === 'Playground' ? 'Chat' : name}
                  </button>
                );
              })}
              <button
                aria-haspopup="dialog"
                aria-expanded={more}
                aria-current={!primaryTabs.includes(tab) ? 'page' : undefined}
                onClick={() => setMore(true)}
              >
                <Ellipsis size={19} />
                More
              </button>
            </nav>
            {more && (
              <Modal title="More sections" close={() => setMore(false)}>
                {secondaryTabs.map((name) => {
                  const Icon = tabs[name];
                  return (
                    <Button
                      key={name}
                      variant={tab === name ? 'default' : 'outline'}
                      aria-current={tab === name ? 'page' : undefined}
                      onClick={() => go(name)}
                    >
                      <Icon size={18} />
                      {name}
                    </Button>
                  );
                })}
              </Modal>
            )}
          </>
        ) : (
          <nav aria-label="LLM sections" className="ll-nav">
            {Object.entries(tabs).map(([title, Icon]) => (
              <button
                key={title}
                id={'llm-' + title}
                aria-current={tab === title ? 'page' : undefined}
                onClick={() => go(title as Tab)}
              >
                <Icon size={16} />
                {title}
              </button>
            ))}
          </nav>
        )}
        <div className="ll-row">
          <div className="ll-actions">
            <h2>{tab}</h2>
            <small>· {d.role}</small>
          </div>
          <div className="ll-actions">
            <Button
              size="icon"
              variant="outline"
              aria-label="Refresh dashboard"
              loading={loading}
              onClick={async () => {
                spin(true);
                await refresh();
                spin(false);
              }}
            >
              <RefreshCw size={16} />
            </Button>
            {admin && ['Instances', 'Overview'].includes(tab) && (
              <Button onClick={() => register(true)}>
                <Plus size={16} />
                Add instance
              </Button>
            )}
          </div>
        </div>
        {(error || offline) && <div role="alert">{error || 'Data may be stale. ' + offline}</div>}
        {tab === 'Overview' && !d.instances.length ? (
          <Welcome add={() => (admin ? register(true) : go('Settings'))} admin={admin} />
        ) : (
          <View key={targetKey} />
        )}
        {add && <Registration close={() => register(false)} />}
      </div>
    </Context.Provider>
  );
}
function Welcome({ add, admin }: { add: () => void; admin: boolean }) {
  return (
    <>
      <div className="ll-hero">
        <div>
          <span className="ll-kicker">
            <Orbit size={17} /> Local inference
          </span>
          <h2>
            Connect your first
            <br />
            Ollama instance
          </h2>
          <p>
            Run models on this server or a paired Fleet node. Give each application a private key
            and a stable model name.
          </p>
          <Button className="mt-6" onClick={add}>
            {admin ? 'Choose a server' : 'View access settings'}
            <ArrowUpRight size={16} />
          </Button>
        </div>
        <svg viewBox="0 0 430 310" fill="none" aria-hidden="true">
          <defs>
            <pattern id="ll-dots" width="15" height="15" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="currentColor" opacity=".28" />
            </pattern>
            <linearGradient id="ll-surface" x1="0" y1="0" x2="1" y2="1">
              <stop stopColor="var(--primary)" stopOpacity=".42" />
              <stop offset="1" stopColor="var(--card)" />
            </linearGradient>
          </defs>
          <rect width="430" height="310" fill="url(#ll-dots)" />
          {[0, 1, 2].map((n) => (
            <g key={n} transform={'translate(0 ' + (76 - n * 38) + ')'} stroke="currentColor">
              <path d="M4 162L84 122H316L420 70" opacity=".5" />
              <path d="M88 116L200 58L312 116V129L200 187L88 129Z" fill="var(--card)" />
              <path d="M88 116L200 58L312 116L200 174Z" fill="url(#ll-surface)" />
              <path d="M200 174V187M228 166L269 145" strokeWidth="2" />
              <circle cx="84" cy="122" r="4" fill="var(--card)" />
              <circle cx="394" cy="83" r="4" fill="currentColor" />
            </g>
          ))}
          <g transform="translate(200 116) scale(1 .53)" stroke="currentColor" strokeWidth="2">
            {[0, 60, 120].map((a) => (
              <ellipse key={a} rx="51" ry="21" transform={'rotate(' + a + ')'} />
            ))}
          </g>
        </svg>
      </div>
      <div
        className="ll-grid"
        style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(15rem,100%),1fr))' }}
      >
        {[
          [
            Server,
            '01',
            'Choose a host',
            'Check a local listener or discover Ollama over the private Fleet tunnel.',
          ],
          [
            Boxes,
            '02',
            'Prepare a model',
            'Review memory estimates, pull a model and try a prompt.',
          ],
          [
            Network,
            '03',
            'Publish an endpoint',
            'Set limits, issue a key and copy a client example.',
          ],
        ].map(([Icon, n, title, description]) => (
          <div key={String(n)} className="ll-panel">
            <div className="ll-row ll-ink">
              <Icon size={22} />
              <small>{String(n)}</small>
            </div>
            <h3>{String(title)}</h3>
            <p>{String(description)}</p>
          </div>
        ))}
      </div>
    </>
  );
}
