'use client';
import { useMemo, useState } from 'react';
import { Download, Search, Play, ArrowUpRight } from 'lucide-react';
import {
  instance,
  serviceConfig,
  compatibility,
  type Instance,
  type Inventory,
  type JobInput,
} from '@/lib/llm/contract';
import {
  Badge,
  Button,
  Empty,
  Field,
  Modal,
  Numbers,
  MobileOptions,
  Panel,
  Select,
  bytes,
  labels,
  time,
  useLLM,
  type Answer,
} from './shared';
import { Host, Jobs } from './Overview';
export function Registration({ value, close }: { value?: Instance; close: () => void }) {
  const { d, run, busy, go } = useLLM();
  const [form, set] = useState(
    () => value ?? instance.parse({ name: 'Local Ollama', serverId: 'hub', port: 11434 })
  );
  const [check, test] = useState<Answer>();
  return (
    <Modal title={value ? 'Edit instance' : 'Connect Ollama'} close={close}>
      <form
        className="ll-stack"
        onSubmit={async (ev) => {
          ev.preventDefault();
          const result = await run('register', form, value?._id);
          if (result) {
            close();
            go('Instances', { instanceId: result.id });
          }
        }}
      >
        <Field name="Display name">
          <input
            required
            value={form.name}
            onChange={(e) => set({ ...form, name: e.target.value })}
          />
        </Field>
        <fieldset disabled={!!value} className="ll-form">
          <Field name="Server">
            <Select
              label="Server"
              items={d.servers.map((s) => [s.id, s.name])}
              value={form.serverId}
              onChange={(serverId) => {
                test(undefined);
                set({
                  ...form,
                  serverId,
                  name: d.servers.find((s) => s.id === serverId)?.name + ' Ollama',
                });
              }}
            />
          </Field>
          <Field name="Loopback port">
            <input
              type="number"
              min={1024}
              max={65535}
              value={form.port}
              onChange={(e) => {
                test(undefined);
                set({ ...form, port: Number(e.target.value) });
              }}
            />
          </Field>
        </fieldset>
        <p>
          {form.serverId === 'hub' ? 'Local connection' : 'Private Fleet agent · FRP TLS'} ·
          127.0.0.1:{form.port}. Additional ports must be enabled on the host.
        </p>
        <div className="ll-actions">
          <Button
            type="button"
            loading={busy}
            variant="outline"
            onClick={async () => test(await run('discover', form))}
          >
            <Search size={15} />
            Test connection
          </Button>
          {check && (
            <Badge good={!!check.version}>
              {check.version
                ? 'Ollama ' + check.version
                : check.hardware?.installable
                  ? 'Register to install'
                  : 'API offline · registration available'}
            </Badge>
          )}
        </div>
        <div className="ll-actions">
          {(['enabled', 'maintenance'] as const).map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={form[k]}
                onChange={(e) => set({ ...form, [k]: e.target.checked })}
              />
              {k === 'enabled' ? 'Enabled' : 'Maintenance mode'}
            </label>
          ))}
        </div>
        <details>
          <summary>Resource policy and timeouts</summary>
          <Numbers
            labels={{
              ...labels,
              maxLoaded: 'Loaded models (service)',
              ramReserve: 'RAM reserve (MiB)',
              diskReserve: 'Disk reserve (MiB)',
            }}
            values={form}
            change={(x) => set({ ...form, ...x })}
          />
        </details>
        <Button loading={busy}>{value ? 'Save changes' : 'Register instance'}</Button>
      </form>
    </Modal>
  );
}
export function Instances() {
  const { d, admin, operator, go, run, busy, target } = useLLM();
  const [edit, setEdit] = useState<Instance>(),
    [service, choose] = useState<{ i: Instance; op: string }>();
  const sortedInstances = useMemo(
    () =>
      [...d.instances].sort(
        (a, b) => Number(b._id === target.instanceId) - Number(a._id === target.instanceId)
      ),
    [d.instances, target.instanceId]
  );
  if (!d.instances.length)
    return (
      <Empty title="No instances yet">
        Register an existing listener or a host for guided installation.
      </Empty>
    );
  return (
    <>
      {sortedInstances.map((i) => (
        <article className="ll-panel" key={i._id}>
          <Host i={i} />
          <div className="ll-actions">
            <Button onClick={() => go('Models', { instanceId: i._id })}>
              Models · {i.models.length}
            </Button>
            {operator && (
              <Button variant="outline" loading={busy} onClick={() => run('refresh', null, i._id)}>
                Poll now
              </Button>
            )}
            {admin && (
              <Button variant="outline" onClick={() => setEdit(i)}>
                Edit policy
              </Button>
            )}
            <Button variant="ghost" onClick={() => go('Activity')}>
              Activity <ArrowUpRight size={14} />
            </Button>
          </div>
          {admin && (
            <details>
              <summary>Installation and service controls</summary>
              <div className="ll-stack">
                {!i.hardware?.managed && !i.hardware?.installable && (
                  <p>
                    External or unsupported installation. Guided installation requires Linux
                    systemd, an unused default port, a pinned release and privileged management
                    enabled on the host. Existing installations remain untouched.
                  </p>
                )}
                <div className="ll-actions">
                  {(i.hardware?.managed
                    ? ['start', 'stop', 'restart', 'upgrade', 'configure', 'rollback']
                    : i.hardware?.installable
                      ? ['install']
                      : []
                  ).map((op) => (
                    <Button key={op} variant="outline" onClick={() => choose({ i, op })}>
                      {op}
                    </Button>
                  ))}
                  <Button
                    variant="ghost"
                    onClick={() => {
                      if (
                        confirm(
                          'Unregister ' + i.name + '? Ollama and all model files will remain.'
                        )
                      )
                        void run('unregister', null, i._id);
                    }}
                  >
                    Unregister
                  </Button>
                </div>
              </div>
            </details>
          )}
        </article>
      ))}
      <Jobs />
      {edit && <Registration value={edit} close={() => setEdit(undefined)} />}
      {service && (
        <Modal title={service.op + ' · ' + service.i.name} close={() => choose(undefined)}>
          <p>
            Applies to servermon-ollama.service on port 11434. This may interrupt inference. No
            firewall or driver changes.
          </p>
          {['install', 'upgrade'].includes(service.op) && (
            <p>
              Download Ollama {service.i.hardware?.release} from GitHub, verify the pinned SHA-256,
              install under /opt/servermon-ollama and enable the loopback systemd service with a
              dedicated state directory.
            </p>
          )}
          {service.op === 'configure' && (
            <>
              <strong>Current override</strong>
              <pre>{service.i.hardware?.config || 'None'}</pre>
              <strong>Replace override and restart</strong>
              <pre>{serviceConfig(service.i)}</pre>
            </>
          )}
          {service.op === 'rollback' && <p>Restore the previous service override and restart.</p>}
          <Button
            loading={busy}
            onClick={async () => {
              if (await run('job', { op: service.op, instanceId: service.i._id, confirmed: true }))
                choose(undefined);
            }}
          >
            Confirm {service.op}
          </Button>
        </Modal>
      )}
    </>
  );
}
export function Models() {
  const { d, go, run, operator, admin, target, busy } = useLLM();
  const [id, pick] = useState(target.instanceId || ''),
    [search, find] = useState(target.model || ''),
    [limit, more] = useState(12),
    [sort, order] = useState('name');
  const [action, open] = useState<{ i: Instance; op: JobInput['op']; m?: Inventory }>();
  const modelEntries = useMemo(
    () =>
      d.instances.flatMap((i) =>
        i.models.map((m) => ({
          i,
          m,
          searchText: [m.name, m.family, m.quant, m.digest, ...m.capabilities]
            .join(' ')
            .toLowerCase(),
        }))
      ),
    [d.instances]
  );
  const rows = useMemo(() => {
    const query = search.toLowerCase();
    return modelEntries
      .filter(
        ({ i, searchText }) => (!id || i._id === id) && (!query || searchText.includes(query))
      )
      .sort((a, b) =>
        sort === 'size'
          ? b.m.size - a.m.size
          : sort === 'loaded'
            ? Number(b.m.loaded) - Number(a.m.loaded)
            : a.m.name.localeCompare(b.m.name)
      );
  }, [modelEntries, id, search, sort]);
  if (!d.instances.length)
    return (
      <Empty title="Connect an instance first">
        <Button onClick={() => go('Instances')}>Instances</Button>
      </Empty>
    );
  return (
    <>
      <div className="ll-row">
        <MobileOptions title={`Filters · ${[id, sort !== 'name'].filter(Boolean).length}`}>
          <div className="ll-actions">
            <Select
              label="Filter instance"
              items={[
                ['', 'All instances'],
                ...d.instances.map((i) => [i._id, i.name] as [string, string]),
              ]}
              value={id}
              onChange={pick}
            />
            <Select
              label="Sort models"
              value={sort}
              items={[
                ['name', 'Name'],
                ['size', 'Largest first'],
                ['loaded', 'Loaded first'],
              ]}
              onChange={order}
            />
          </div>
          <Button
            className="lg:hidden"
            variant="ghost"
            onClick={() => {
              pick('');
              order('name');
            }}
          >
            Clear filters
          </Button>
        </MobileOptions>
        <div className="ll-actions">
          <a href="https://ollama.com/library" target="_blank" rel="noopener noreferrer">
            Model library ↗
          </a>
          {operator && (
            <Button
              onClick={() =>
                open({ i: d.instances.find((i) => i._id === id) ?? d.instances[0], op: 'pull' })
              }
            >
              <Download size={15} />
              Pull model
            </Button>
          )}
        </div>
      </div>
      <input
        aria-label="Search models"
        value={search}
        placeholder="Search by name, digest, family, quantization or capability"
        onChange={(e) => find(e.target.value)}
      />
      {!rows.length && (
        <Empty title="No matching models">
          Poll your instance or pull a local model from the library.
        </Empty>
      )}
      <div className="ll-grid">
        {rows.slice(0, limit).map(({ i, m }) => {
          const fit = compatibility(m, i);
          return (
            <Panel
              key={i._id + m.name}
              title={m.name}
              aside={
                <Badge good={m.loaded}>
                  {m.remote ? 'Cloud blocked' : m.loaded ? 'Loaded' : 'On disk'}
                </Badge>
              }
            >
              <p>
                {i.name} · {m.family} · {m.parameters} · {m.quant} · {bytes(m.size)}
              </p>
              <div className="ll-actions">
                {m.capabilities.map((c) => (
                  <Badge key={c}>{c}</Badge>
                ))}
                <small>{fit.fit}</small>
              </div>
              <details>
                <summary>Details and sizing</summary>
                <div className="ll-stack">
                  <pre>{m.digest}</pre>
                  <p>
                    Modified {time(m.modified)} · Context {m.context ?? '—'} supported /{' '}
                    {m.configured ?? i.context} {m.configured ? 'loaded' : 'policy'} · VRAM{' '}
                    {bytes(m.vram)} · Expires {m.expires ? time(m.expires) : '—'}
                  </p>
                  <p>
                    Approx. {bytes(fit.estimate)} with 10% overhead and 128 KiB per context token.
                    Cache size varies by architecture. CPU offload can slow generation. Disk totals
                    may share layers. {fit.disk}
                  </p>
                </div>
              </details>
              {!m.remote && (
                <div className="ll-actions">
                  {operator && (
                    <>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          m.loaded
                            ? open({ i, m, op: 'unload' })
                            : run('job', { op: 'load', instanceId: i._id, model: m.name })
                        }
                      >
                        {m.loaded ? 'Unload' : 'Load'}
                      </Button>
                      {m.capabilities.includes('completion') && (
                        <Button
                          variant="outline"
                          onClick={() => go('Playground', { instanceId: i._id, model: m.name })}
                        >
                          <Play size={14} />
                          Try
                        </Button>
                      )}
                      {(['pull', 'copy', 'create', 'delete'] as const).map((op) => (
                        <Button
                          key={op}
                          variant="outline"
                          className={
                            op === 'delete' ? 'text-destructive hover:text-destructive' : undefined
                          }
                          onClick={() => open({ i, m, op })}
                        >
                          {op === 'pull'
                            ? 'Update'
                            : op === 'create'
                              ? 'Customize'
                              : op === 'copy'
                                ? 'Copy'
                                : 'Delete'}
                        </Button>
                      ))}
                    </>
                  )}
                  {admin && (
                    <Button onClick={() => go('Endpoints', { instanceId: i._id, model: m.name })}>
                      New endpoint
                    </Button>
                  )}
                </div>
              )}
            </Panel>
          );
        })}
      </div>
      {rows.length > limit && (
        <Button variant="ghost" onClick={() => more(limit + 12)}>
          More models
        </Button>
      )}
      {operator && <Jobs instanceId={id} />}
      {action && (
        <Modal
          title={action.op + ' · ' + (action.m?.name || 'Ollama model')}
          close={() => open(undefined)}
        >
          <form
            className="ll-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (
                await run('job', {
                  instanceId: action.i._id,
                  op: action.op,
                  model: action.m?.name,
                  confirmed: true,
                  ...Object.fromEntries(f),
                  temperature: Number(f.get('temperature') ?? 0.7),
                })
              )
                open(undefined);
            }}
          >
            {!action.m && (
              <>
                <Field name="Instance">
                  <select name="instanceId" defaultValue={action.i._id}>
                    {d.instances.map((i) => (
                      <option key={i._id} value={i._id}>
                        {i.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field name="Registry name and tag">
                  <input name="model" required placeholder="model:tag" />
                </Field>
              </>
            )}
            {['copy', 'create'].includes(action.op) && (
              <Field name="New local name">
                <input name="destination" required />
              </Field>
            )}
            {action.op === 'create' && (
              <>
                <Field name="System prompt">
                  <textarea name="system" />
                </Field>
                <Field name="Temperature">
                  <input
                    name="temperature"
                    type="number"
                    step=".1"
                    min={0}
                    max={2}
                    defaultValue={0.7}
                  />
                </Field>
              </>
            )}
            {['delete', 'unload'].includes(action.op) && (
              <p>
                {d.active[action.i._id] ?? 0} tracked requests. External clients may also be using
                this model.{' '}
                {action.op === 'delete'
                  ? 'This removes the local model tag.'
                  : 'The next request may need a cold start.'}
              </p>
            )}
            <Button loading={busy}>Confirm {action.op}</Button>
          </form>
        </Modal>
      )}
    </>
  );
}
