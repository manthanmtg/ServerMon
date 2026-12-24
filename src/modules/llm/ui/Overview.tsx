'use client';
import { useIsMobile } from '@/lib/useIsMobile';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Server, Boxes, Network, Activity, Sparkles, ArrowUpRight } from 'lucide-react';
import { type Event, type Instance, percentile } from '@/lib/llm/contract';
import {
  Badge,
  Button,
  Code,
  Empty,
  MobileOptions,
  Panel,
  Select,
  bytes,
  health,
  num,
  time,
  useLLM,
  type Tab,
} from './shared';
export function Trend({ events, samples = [] }: { events: Event[]; samples?: Event[] }) {
  const [metric, set] = useState('duration');
  const hosts = ['gpu', 'temp', 'cpu', 'ram'].includes(metric);
  const points = (hosts ? samples : events)
    .slice(0, 120)
    .reverse()
    .map((e) => {
      const h = e.hardware;
      const values: Record<string, number | undefined | null> = {
        duration: e.duration,
        speed: e.speed,
        ttft: e.ttft,
        ram: h?.ram && h.available != null ? ((h.ram - h.available) * 100) / h.ram : null,
        gpu: h?.gpu,
        cpu: h?.cpu,
        temp: h?.temp,
      };
      return { time: time(e.at), value: values[metric] };
    });
  return (
    <>
      <div className="ll-row">
        <small>Last {points.length} observations · chronological</small>
        <div className="ll-actions">
          <Select
            label="Chart metric"
            value={metric}
            onChange={set}
            items={[
              ['duration', 'Duration · ms'],
              ['ttft', 'First token · ms'],
              ['speed', 'Tokens / s'],
              ...(samples.length
                ? ([
                    ['cpu', 'CPU · %'],
                    ['ram', 'RAM · %'],
                    ['gpu', 'GPU · %'],
                    ['temp', 'GPU · °C'],
                  ] as [string, string][])
                : []),
            ]}
          />
        </div>
      </div>
      {points.some((x) => x.value != null) ? (
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ left: 0, right: 8, top: 12 }}>
              <XAxis dataKey="time" hide />
              <YAxis
                width={45}
                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  background: 'var(--card)',
                  borderColor: 'var(--border)',
                  borderRadius: 12,
                }}
              />
              <Area
                dataKey="value"
                name={metric}
                type="linear"
                stroke="var(--primary)"
                fill="var(--primary)"
                fillOpacity={0.12}
                strokeWidth={2}
                dot={points.length < 10}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="py-8 text-center">
          <p>No measurements in this range</p>
        </div>
      )}
    </>
  );
}
export function Host({ i }: { i: Instance }) {
  const { d } = useLLM();
  const status = health(i, d.now);
  const h = i.hardware;
  return (
    <>
      <div className="ll-row">
        <div className="ll-actions">
          <Server size={19} className="ll-ink" />
          <h3>{i.name}</h3>
          <Badge good={status === 'Healthy'} bad={['Offline', 'Degraded'].includes(status)}>
            {status}
          </Badge>
        </div>
        <small>Last success · {time(i.seen)}</small>
      </div>
      <p>
        {d.servers.find((s) => s.id === i.serverId)?.name} · 127.0.0.1:{i.port} · Ollama{' '}
        {i.version || '—'} · Service {h?.service ?? 'unknown'}
      </p>
      {i.error && <p>{i.error}</p>}
      <dl className="ll-data">
        {Object.entries({
          'In flight': d.active[i._id] ?? 0,
          Loaded: i.models.filter((m) => m.loaded).length,
          'RAM available': bytes(h?.available),
          'Free disk': bytes(h?.disk),
          CPU: num(h?.cpu, '%'),
          GPU: num(h?.gpu, '%'),
          'VRAM used': bytes(h?.used),
          'GPU heat': num(h?.temp, ' °C'),
          Power: num(h?.power, ' W'),
        }).map(([name, val]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{val}</dd>
          </div>
        ))}
      </dl>
      {h?.device && (
        <small>
          {h.device} · {bytes(h.vram)} VRAM
        </small>
      )}
    </>
  );
}
function Events({ events }: { events: Event[] }) {
  const { d } = useLLM();
  return (
    <div>
      {!events.length && <p>No events in this range.</p>}
      {events.map((e) => (
        <details key={e._id} className="ll-line">
          <summary>
            <Badge good={e.status < 400} bad={e.status >= 400 && e.status !== 499}>
              {e.status}
            </Badge>{' '}
            {e.action} · {e.model ?? e.actor}{' '}
            <small>
              {time(e.at)} {num(e.duration, ' ms')}
            </small>
          </summary>
          <div className="ll-stack">
            <p>
              {d.instances.find((i) => i._id === e.instanceId)?.name} ·{' '}
              {d.endpoints.find((i) => i._id === e.endpointId)?.slug} · {e.actor} {e.detail}{' '}
              {e.error}
            </p>
            <p>
              Queue {num(e.wait, ' ms')} · TTFT {num(e.ttft, ' ms')} · Load {num(e.load, ' ms')} ·
              Tokens {num(e.prompt)} in / {num(e.tokens)} out · {num(e.speed, ' tok/s')}
            </p>
            <small>{e._id}</small>
          </div>
        </details>
      ))}
    </div>
  );
}
export function Overview() {
  const { d, go, admin } = useLLM();
  const [host, setHost] = useState(''),
    [id, setId] = useState(''),
    [model, setModel] = useState(''),
    [hours, setHours] = useState('24');
  const hosts = d.instances.filter((i) => !host || i.serverId === host);
  const rows = hosts.filter((i) => !id || i._id === id);
  const models = rows.flatMap((i) => i.models);
  const selected = models.filter((m) => !model || m.name === model);
  const matches = (e: { instanceId?: string; model?: string }) =>
    ((!host && !id) || rows.some((i) => i._id === e.instanceId)) && (!model || model === e.model);
  const within = (e: Event) => d.now - e.at < Number(hours) * 3600000;
  const events = d.events.filter((e) => within(e) && matches(e));
  const traffic = events.filter((e) => ['gateway', 'playground'].includes(e.action));
  const jobs = d.jobs.filter((j) => matches(j) && !j.finished);
  const tiles: [Tab, typeof Server, string, string | number, string][] = [
    [
      'Instances',
      Server,
      'Instances',
      rows.length,
      ['Healthy', 'Degraded', 'Offline', 'Stale', 'Maintenance', 'Disabled']
        .map((s) => [s, rows.filter((i) => health(i, d.now) === s).length])
        .filter((x) => x[1])
        .map((x) => x.reverse().join(' '))
        .join(' · '),
    ],
    [
      'Models',
      Boxes,
      'Models',
      selected.length,
      selected.filter((m) => m.loaded).length +
        ' loaded · ' +
        bytes(selected.reduce((a, m) => a + m.size, 0)) +
        ' logical',
    ],
    [
      'Endpoints',
      Network,
      'Endpoints',
      d.endpoints.filter(matches).length,
      traffic.filter((e) => e.status >= 400 && e.status !== 499).length +
        ' failed' +
        ' · ' +
        traffic.filter((e) => e.status === 499).length +
        ' stopped',
    ],
    ['Activity', Activity, 'Requests', traffic.length, jobs.length + ' active jobs'],
  ];
  return (
    <>
      <MobileOptions
        title={`Filters · ${[host, id, model, hours !== '24'].filter(Boolean).length}`}
      >
        <div className="ll-actions ll-filters">
          <Select
            label="Server"
            value={host}
            onChange={(v) => {
              setHost(v);
              setId('');
              setModel('');
            }}
            items={[
              ['', 'All servers'],
              ...d.servers.map((s) => [s.id, s.name] as [string, string]),
            ]}
          />
          <Select
            label="Instance"
            value={id}
            onChange={(v) => {
              setId(v);
              setModel('');
            }}
            items={[
              ['', 'All instances'],
              ...hosts.map((s) => [s._id, s.name] as [string, string]),
            ]}
          />
          <Select
            label="Model"
            value={model}
            onChange={setModel}
            items={[
              ['', 'All models'],
              ...[...new Set(models.map((m) => m.name))].map((m) => [m, m] as [string, string]),
            ]}
          />
          <Select
            label="Time window"
            value={hours}
            onChange={setHours}
            items={[
              ['1', 'Last hour'],
              ['24', 'Last 24 hours'],
              ['168', 'Last 7 days'],
            ]}
          />
        </div>
        <Button
          className="lg:hidden"
          variant="ghost"
          onClick={() => {
            setHost('');
            setId('');
            setModel('');
            setHours('24');
          }}
        >
          Clear filters
        </Button>
      </MobileOptions>
      <div className="ll-tiles">
        {tiles.map(([t, Icon, label, value, sub]) => (
          <button className="ll-tile" key={label} onClick={() => go(t, { instanceId: id, model })}>
            <span className="ll-row">
              <span className="ll-actions">
                <Icon size={17} />
                {label}
              </span>
              <ArrowUpRight size={15} />
            </span>
            <strong>{value}</strong>
            <small>{sub || 'No matches'}</small>
          </button>
        ))}
      </div>
      <div className="ll-grid">
        <Panel
          title="Inference performance"
          aside={
            <Button size="sm" variant="outline" onClick={() => go('Playground')}>
              Open playground
            </Button>
          }
        >
          <dl className="ll-data">
            {Object.entries({
              'Median latency': num(
                percentile(
                  traffic.filter((e) => e.status === 200).map((e) => e.duration),
                  0.5
                ),
                ' ms'
              ),
              'Median speed': num(
                percentile(
                  traffic.map((e) => e.speed),
                  0.5
                ),
                ' tok/s'
              ),
            }).map(([k, val]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{val}</dd>
              </div>
            ))}
          </dl>
          <Trend
            events={traffic}
            samples={d.samples.filter((e) => within(e) && rows.some((i) => i._id === e.instanceId))}
          />
          <small>
            Gateway and playground only · latest 500 events and 300 host samples. Loaded models may
            be idle.
          </small>
        </Panel>
        <Panel
          title="Recent activity"
          aside={
            <Button size="sm" variant="ghost" onClick={() => go('Activity')}>
              View all <ArrowUpRight size={15} />
            </Button>
          }
        >
          <Events events={events.slice(0, 4)} />
        </Panel>
      </div>
      <div className="ll-grid">
        {rows.map((i) => (
          <article key={i._id} className="ll-panel">
            <Host i={i} />
            <Button variant="outline" onClick={() => go('Instances', { instanceId: i._id })}>
              View instance
            </Button>
          </article>
        ))}
      </div>
      {admin && (
        <Panel title="Ask a local model" aside={<Sparkles size={18} />}>
          <p>Choose a data source, then review the destination before sending.</p>
          <div className="ll-actions">
            {['Explain logs', 'Summarize alerts', 'Health report', 'Troubleshoot'].map((kind) => (
              <Button key={kind} variant="outline" onClick={() => go('Playground', { kind })}>
                {kind}
              </Button>
            ))}
          </div>
        </Panel>
      )}
    </>
  );
}
export function Jobs({ instanceId }: { instanceId?: string }) {
  const mobile = useIsMobile();
  const { d, operator, run } = useLLM();
  const jobs = d.jobs.filter((j) => !instanceId || j.instanceId === instanceId);
  const [limit, more] = useState(8);
  return (
    <Panel
      title="Job history"
      aside={<Badge>{jobs.filter((j) => !j.finished).length} active</Badge>}
    >
      {!jobs.length && <p>No jobs yet.</p>}
      {jobs.slice(0, limit).map((j) => {
        const total = j.layers?.reduce((a, b) => a + b.total, 0),
          done = j.layers?.reduce((a, b) => a + b.completed, 0);
        return (
          <div className="ll-line" key={j._id}>
            <div className="ll-row">
              <strong>
                {j.op} · {j.model || d.instances.find((i) => i._id === j.instanceId)?.name}
              </strong>
              <Badge good={j.state === 'succeeded'} bad={!!j.error}>
                {j.state}
              </Badge>
              {operator && !j.finished && ['pull', 'create', 'benchmark'].includes(j.op) && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={j.state === 'cancelling'}
                  onClick={() => {
                    if (!mobile || confirm('Cancel this job?')) void run('cancel', null, j._id);
                  }}
                >
                  {j.state === 'cancelling' ? 'Cancelling…' : 'Cancel'}
                </Button>
              )}
            </div>
            <small>
              {j.actor} · {time(j.created)} · {j.progress} {j.error}
            </small>
            {j.log && (
              <details>
                <summary>Operation log</summary>
                {j.log.map((l, n) => (
                  <p key={n}>
                    {time(l.at)} · {l.progress}
                  </p>
                ))}
              </details>
            )}
            {!!total && (
              <details>
                <summary>
                  {bytes(done)} / {bytes(total)} reported
                </summary>
                {j.layers!.map((l) => (
                  <div key={l.digest}>
                    {l.digest.slice(0, 19)} · {bytes(l.completed)} / {bytes(l.total)}
                    <progress aria-label="Layer progress" max={l.total} value={l.completed} />
                  </div>
                ))}
              </details>
            )}
          </div>
        );
      })}
      {jobs.length > limit && (
        <Button variant="ghost" onClick={() => more(limit + 8)}>
          Show more
        </Button>
      )}
    </Panel>
  );
}
export function ActivityPage() {
  const { d, page, setPage } = useLLM();
  const [q, set] = useState('');
  const activeJobCount = useMemo(() => d.jobs.filter((j) => !j.finished).length, [d.jobs]);
  const indexedEvents = useMemo(
    () => d.events.map((event) => ({ event, searchText: JSON.stringify(event).toLowerCase() })),
    [d.events]
  );
  const filteredEvents = useMemo(() => {
    const query = q.toLowerCase();
    if (!query) return d.events;
    return indexedEvents
      .filter((entry) => entry.searchText.includes(query))
      .map((entry) => entry.event);
  }, [d.events, indexedEvents, q]);
  return (
    <>
      <MobileOptions title={`Job history · ${activeJobCount} active`}>
        <Jobs />
      </MobileOptions>
      <Panel title="Requests and audit log" aside={<Badge>{d.retention} day retention</Badge>}>
        <input
          aria-label="Filter activity"
          placeholder="Search by model, actor, event or ID"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
        <Events events={filteredEvents} />
        <div className="ll-row">
          <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
            Newer
          </Button>
          Page {page + 1}
          <Button
            variant="outline"
            disabled={d.events.length < 500}
            onClick={() => setPage(page + 1)}
          >
            Older
          </Button>
        </div>
      </Panel>
    </>
  );
}
export function Preferences() {
  const { d, go } = useLLM();
  return (
    <div className="ll-grid">
      <MobileOptions title="Public access">
        <Panel title="Public access">
          <p>
            Publish the authenticated gateway on your ServerMon HTTPS host. Keep port 11434 private,
            including on Fleet nodes.
          </p>
          <pre>{d.publicUrl || location.origin}/api/llm/endpoints/…</pre>
          <p>
            Set SERVERMON_LLM_PUBLIC_URL for a dedicated TLS ingress. Disable proxy buffering and
            forward Authorization.
          </p>
          <details>
            <summary>Dedicated Nginx route</summary>
            <p>
              Inside a dedicated HTTPS server block, replace the port if needed. Set DNS and the
              certificate in Nginx before enabling.
            </p>
            <Code
              text={`location ^~ /api/llm/endpoints/ {
  client_max_body_size 5m;
  proxy_pass http://127.0.0.1:8912;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-Proto https;
  proxy_set_header Authorization $http_authorization;
  proxy_buffering off;
  proxy_read_timeout 1900s;
}
location / { return 404; }`}
            />
          </details>
          <Button variant="outline" onClick={() => go('Endpoints')}>
            Manage endpoints
          </Button>
        </Panel>
      </MobileOptions>
      <MobileOptions title="Resource policy">
        <Panel title="Resource policy">
          <p>
            Start with one concurrent request, one loaded model, 4096 tokens and a five-minute
            keep-alive. Service changes require separate confirmation.
          </p>
          <Button variant="outline" onClick={() => go('Instances')}>
            Review instance limits
          </Button>
        </Panel>
      </MobileOptions>
      <MobileOptions title="Privacy and access">
        <Panel title="Privacy and access">
          <p>
            Signed in as {d.user} · {d.role}. Request logs retain metadata for {d.retention} days.
            Playground saves encrypted chat text on the server until you clear it. Browser copies
            are optional.
          </p>
          <p>
            Use SERVERMON_LLM_USERS and SERVERMON_LLM_OPERATORS to grant access by user ID. Other
            members have read-only access.
          </p>
        </Panel>
      </MobileOptions>
      <MobileOptions title="Alert delivery">
        <Panel title="Alert delivery">
          <p>
            Subscribe to llm.alert for outages, failures, saturation, high latency, low resources or
            sustained GPU heat. Repeated observations are grouped until recovery.
          </p>
          <Link href="/fleet/alerts">Configure Fleet delivery channels →</Link>
        </Panel>
      </MobileOptions>
      {!d.instances.length && <Empty title="No host policies yet" />}
    </div>
  );
}
