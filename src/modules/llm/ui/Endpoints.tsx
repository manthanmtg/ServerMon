'use client';
import { useMemo, useState } from 'react';
import { KeyRound, Plus, Network } from 'lucide-react';
import { endpoint, type Endpoint } from '@/lib/llm/contract';
import {
  Badge,
  Button,
  Code,
  Copy,
  Empty,
  Field,
  Modal,
  MobileOptions,
  Numbers,
  Panel,
  Select,
  labels,
  url,
  useLLM,
  time,
} from './shared';
import { Trend } from './Overview';
function examples(e: Endpoint, base: string, embedding: boolean) {
  const native = e.protocol === 'native';
  const path = embedding ? (native ? 'embed' : 'embeddings') : native ? 'chat' : 'chat/completions';
  const body = JSON.stringify({
    model: e.alias,
    ...(embedding
      ? { input: 'Hello' }
      : { messages: [{ role: 'user', content: 'Hello' }], stream: false }),
  });
  const examples: Record<string, string> = {
    curl:
      'curl ' +
      base +
      '/' +
      path +
      ' \\\n  -H "Authorization: Bearer $SERVERMON_LLM_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d \'' +
      body +
      "'",
    Python: native
      ? 'import os, requests\nprint(requests.post("' +
        base +
        '/' +
        path +
        '", headers={"Authorization": "Bearer " + os.environ["SERVERMON_LLM_KEY"]}, json=' +
        body.replace('false', 'False') +
        ').json())'
      : 'from openai import OpenAI\nimport os\nclient = OpenAI(base_url="' +
        base +
        '", api_key=os.environ["SERVERMON_LLM_KEY"])\nprint(client.' +
        (embedding
          ? 'embeddings.create(model="' + e.alias + '", input="Hello")'
          : 'chat.completions.create(model="' +
            e.alias +
            '", messages=[{"role": "user", "content": "Hello"}])') +
        ')',
    JavaScript:
      'const res = await fetch("' +
      base +
      '/' +
      path +
      '", {\n  method: "POST",\n  headers: {Authorization: "Bearer " + process.env.SERVERMON_LLM_KEY, "Content-Type": "application/json"},\n  body: JSON.stringify(' +
      body +
      ')\n})\nconsole.log(await res.json())',
  };
  if (!native && !embedding)
    examples.OpenCode = JSON.stringify(
      {
        $schema: 'https://opencode.ai/config.json',
        providers: {
          servermon: {
            name: 'ServerMon',
            env: ['SERVERMON_LLM_KEY'],
            package: '@opencode/ai/providers/openai-compatible',
            settings: { baseURL: base },
            models: { [e.alias]: { name: e.name } },
          },
        },
      },
      null,
      2
    );
  return examples;
}
function Clients({ e, embedding }: { e: Endpoint; embedding: boolean }) {
  const { d } = useLLM();
  const [lang, set] = useState('curl');
  const base = url(d, e);
  const snippets = useMemo(() => examples(e, base, embedding), [e, base, embedding]);
  return (
    <div className="ll-stack">
      <div className="ll-row">
        <code>{base}</code>
        <Copy text={base} label="Copy URL" />
      </div>
      <div className="ll-row">
        <p>
          Model · <strong>{e.alias}</strong>
        </p>
        <Copy text={e.alias} label="Copy alias" />
      </div>
      <p>
        Set SERVERMON_LLM_KEY separately in your client environment. Use TLS for remote clients.
      </p>
      <div className="ll-actions">
        {Object.keys(snippets).map((l) => (
          <Button
            size="sm"
            key={l}
            variant={lang === l ? 'default' : 'outline'}
            onClick={() => set(l)}
          >
            {l}
          </Button>
        ))}
      </div>
      <Code text={snippets[lang] ?? snippets.curl} />
    </div>
  );
}
function Keys({ e }: { e: Endpoint }) {
  const { run, d, busy } = useLLM();
  const [secret, show] = useState('');
  const endpointKeys = useMemo(() => d.keys.filter((k) => k.endpointId === e._id), [d.keys, e._id]);
  return (
    <div className="ll-stack">
      {secret && (
        <Modal title="Save your key now" close={() => show('')}>
          <p>This is the only time the full key is shown.</p>
          <Code text={secret} />
          <Button onClick={() => show('')}>Done</Button>
        </Modal>
      )}
      <form
        className="ll-stack"
        onSubmit={async (ev) => {
          ev.preventDefault();
          const form = ev.currentTarget;
          const f = new FormData(form);
          const r = await run(
            'issue',
            {
              name: f.get('name'),
              scope: f.get('scope'),
              expires: f.get('expiry')
                ? new Date(String(f.get('expiry'))).toISOString()
                : undefined,
            },
            e._id
          );
          if (r?.secret) {
            show(r.secret);
            form.reset();
          }
        }}
      >
        <div className="ll-form">
          <Field name="Key name">
            <input name="name" placeholder="Application or client" required />
          </Field>
          <Field name="Scope">
            <select name="scope">
              {['all', 'models', 'chat', 'embeddings'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field name="Expiry (optional)">
            <input type="datetime-local" name="expiry" />
          </Field>
        </div>
        <Button loading={busy}>
          <KeyRound size={16} />
          Create key
        </Button>
      </form>
      {endpointKeys.map((k) => (
        <div className="ll-row ll-line" key={k._id}>
          <div>
            <strong>{k.name}</strong> · {k.scope} · <code>{k.prefix}…</code>
            <p>
              Last used {time(k.used)} · Expires {time(k.expires)}
            </p>
          </div>
          {k.revoked ? (
            <Badge>Revoked</Badge>
          ) : (
            <div className="ll-actions">
              {['rotate', 'revoke'].map((op) => (
                <Button
                  key={op}
                  disabled={busy}
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    if (
                      confirm(
                        op + ' ' + k.name + '? Its current key will stop working for new requests.'
                      )
                    ) {
                      const r = await run(op, null, k._id);
                      if (r?.secret) show(r.secret);
                    }
                  }}
                >
                  {op}
                </Button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
function Wizard({
  value,
  clone,
  close,
}: {
  value?: Endpoint;
  clone?: boolean;
  close: (id?: string) => void;
}) {
  const { d, target, run, busy } = useLLM();
  const first = d.instances.find((i) => i._id === target.instanceId) ?? d.instances[0];
  const [f, set] = useState(() =>
    value
      ? { ...value, ...(clone ? { slug: '', name: value.name + ' copy' } : {}) }
      : {
          ...endpoint.parse({
            name: 'New',
            slug: 'new',
            alias: 'new',
            owner: d.user,
            instanceId: first._id,
            model: 'model',
            context: first.context,
            output: first.output,
          }),
          name: '',
          slug: '',
          alias: '',
          model: target.model || first.models.find((m) => !m.remote)?.name || '',
        }
  );
  const [step, next] = useState(0);
  const i = d.instances.find((i) => i._id === f.instanceId)!;
  const edit = !!value && !clone;
  const steps = ['Identity', 'Routing', 'Access', 'Limits', 'Review'];
  return (
    <Modal
      title={edit ? 'Edit endpoint' : clone ? 'Clone endpoint' : 'New endpoint'}
      close={() => close()}
    >
      <div className="ll-actions">
        {steps.map((s, n) => (
          <Badge key={s} good={step === n}>
            {n + 1} · {s}
          </Badge>
        ))}
      </div>
      <form
        className="ll-stack"
        onSubmit={async (ev) => {
          ev.preventDefault();
          if (step < 4) {
            next(step + 1);
            return;
          }
          const r = await run('endpoint', f, edit ? value._id : undefined);
          if (r) close(r.id);
        }}
      >
        {step === 0 && (
          <>
            <Field name="Endpoint name">
              <input
                required
                value={f.name}
                onChange={(e) => {
                  const name = e.target.value,
                    slug = name
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/^-|-$/g, '');
                  set({ ...f, name, ...(!edit ? { slug, alias: slug } : {}) });
                }}
              />
            </Field>
            <div className="ll-form">
              <Field name="URL slug">
                <input
                  required
                  disabled={edit}
                  pattern="[a-z0-9][a-z0-9\-]*"
                  value={f.slug}
                  onChange={(e) => set({ ...f, slug: e.target.value })}
                />
              </Field>
              <Field name="Owner">
                <input
                  required
                  value={f.owner}
                  onChange={(e) => set({ ...f, owner: e.target.value })}
                />
              </Field>
            </div>
            <Field name="Description">
              <textarea
                value={f.description}
                onChange={(e) => set({ ...f, description: e.target.value })}
              />
            </Field>
            <label>
              <input
                type="checkbox"
                checked={f.enabled}
                onChange={(e) => set({ ...f, enabled: e.target.checked })}
              />
              Enabled
            </label>
          </>
        )}
        {step === 1 && (
          <>
            <Field name="Instance">
              <Select
                label="Instance"
                items={d.instances.map((x) => [x._id, x.name])}
                value={i._id}
                onChange={(instanceId) => set({ ...f, instanceId, model: '' })}
              />
            </Field>
            <Field name="Local model">
              <select
                required
                value={f.model}
                onChange={(ev) => set({ ...f, model: ev.target.value })}
              >
                <option value="">Choose a model</option>
                {i.models
                  .filter((m) => !m.remote && m.capabilities.length)
                  .map((m) => (
                    <option key={m.name}>{m.name}</option>
                  ))}
              </select>
            </Field>
            <Field name="Public model alias">
              <input
                required
                value={f.alias}
                onChange={(ev) => set({ ...f, alias: ev.target.value })}
              />
            </Field>
            <Field name="Protocol">
              <Select
                label="Protocol"
                items={[
                  ['openai', 'OpenAI compatible · chat and embeddings'],
                  ['native', 'Ollama · chat and embed only'],
                ]}
                value={f.protocol}
                onChange={(v) => set({ ...f, protocol: v === 'native' ? 'native' : 'openai' })}
              />
            </Field>
          </>
        )}
        {step === 2 && (
          <>
            <p>Every client needs a scoped bearer key. Create keys after saving the endpoint.</p>
            <Numbers
              values={f}
              labels={{ rpm: 'Requests per minute', daily: 'Daily quota' }}
              change={(x) => set({ ...f, ...x })}
            />
            <Field name="Allowed IPv4 addresses or CIDRs (optional, one per line)">
              <textarea
                defaultValue={f.ips.join('\n')}
                onChange={(ev) => set({ ...f, ips: ev.target.value.split(/\s+/).filter(Boolean) })}
              />
            </Field>
          </>
        )}
        {step === 3 && (
          <>
            <Numbers values={f} labels={labels} change={(x) => set({ ...f, ...x })} />
            <p>Instance caps also apply. Allow clients to override</p>
            <div className="ll-actions">
              {(['temperature', 'output', 'context'] as const).map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={f.overrides.includes(k)}
                    onChange={(ev) =>
                      set({
                        ...f,
                        overrides: ev.target.checked
                          ? [...f.overrides, k]
                          : f.overrides.filter((x) => x !== k),
                      })
                    }
                  />
                  {k}
                </label>
              ))}
            </div>
          </>
        )}
        {step === 4 && (
          <>
            <h3>
              {f.name} · {f.enabled ? 'Enabled' : 'Disabled'}
            </h3>
            <p>
              {f.alias} → {i.name} / {f.model}
            </p>
            <pre>
              /api/llm/endpoints/{f.slug}/{f.protocol === 'openai' ? 'v1' : 'api'}
            </pre>
            <p>
              {f.rpm}/min · {f.daily}/day · {f.context} context · {f.output} output ·{' '}
              {f.concurrency} concurrent · {f.queue} waiting
            </p>
            <p>Test inference and manage credentials in the endpoint panel.</p>
          </>
        )}
        <div className="ll-row">
          <Button type="button" variant="outline" onClick={() => (step ? next(step - 1) : close())}>
            {step ? 'Back' : 'Cancel'}
          </Button>
          <Button loading={busy}>{step === 4 ? 'Save endpoint' : 'Continue'}</Button>
        </div>
      </form>
    </Modal>
  );
}
export function Endpoints() {
  const { d, admin, go, target, run, busy } = useLLM();
  const [wizard, open] = useState<{ value?: Endpoint; clone?: boolean } | null>(
    target.model && admin ? {} : null
  );
  const [probe, report] = useState<{ id: string; text: string }>();
  const [selected, select] = useState(d.endpoints[0]?._id);
  const e = d.endpoints.find((x) => x._id === selected) ?? d.endpoints[0];
  const selectedId = e?._id;
  const endpointEvents = useMemo(
    () => (selectedId ? d.events.filter((r) => r.endpointId === selectedId) : []),
    [d.events, selectedId]
  );
  const i = d.instances.find((i) => i._id === e?.instanceId);
  const m = i?.models.find((m) => m.name === e.model);
  const embedding = m?.capabilities.includes('embedding') && !m.capabilities.includes('completion');
  const ready = d.instances.some((i) => i.models.some((m) => !m.remote && m.capabilities.length));
  return (
    <>
      <div className="ll-row">
        <p>Each route has independent keys, quotas and inference limits.</p>
        {admin && (
          <Button onClick={() => (ready ? open({}) : go('Models'))}>
            <Plus size={15} />
            {ready ? 'New endpoint' : 'Choose a model'}
          </Button>
        )}
      </div>
      {!e ? (
        <Empty title="No endpoints yet">
          Publish a model through the authenticated ServerMon gateway.
        </Empty>
      ) : (
        <>
          <div className="lg:hidden">
            <Select
              label="Endpoint"
              value={e._id}
              items={d.endpoints.map((x) => [x._id, x.name])}
              onChange={select}
            />
          </div>
          <div className="ll-actions ll-endpoint-list">
            {d.endpoints.map((x) => (
              <Button
                key={x._id}
                variant={e === x ? 'default' : 'outline'}
                onClick={() => select(x._id)}
              >
                <Network size={15} />
                {x.name}
              </Button>
            ))}
          </div>
          <Panel
            title={e.name}
            aside={<Badge good={e.enabled}>{e.enabled ? 'Enabled' : 'Disabled'}</Badge>}
          >
            <p>
              {e.description} · {e.owner} · {i?.name} / {e.model} · {e.rpm} RPM · {e.daily}/day
            </p>
            <div className="ll-actions">
              {d.role !== 'viewer' && (
                <Button
                  disabled={!e.enabled}
                  variant="outline"
                  loading={busy}
                  onClick={async () => {
                    report(undefined);
                    const answer = await run('probe', {}, e._id);
                    if (answer?.report) report({ id: e._id, text: answer.report });
                  }}
                >
                  Test inference
                </Button>
              )}
              {probe?.id === e._id && <span role="status">{probe.text}</span>}
              {d.role !== 'viewer' && !embedding && (
                <Button disabled={!e.enabled} onClick={() => go('Playground', { endpoint: e._id })}>
                  Test in playground
                </Button>
              )}
              {admin && (
                <MobileOptions key={e._id + Boolean(wizard)} title="Manage endpoint">
                  <Button variant="outline" onClick={() => open({ value: e })}>
                    Edit
                  </Button>
                  <Button variant="outline" onClick={() => open({ value: e, clone: true })}>
                    Clone
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => run('endpoint', { ...e, enabled: !e.enabled }, e._id)}
                  >
                    {e.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      if (confirm('Delete ' + e.slug + ' and revoke every key?'))
                        void run('remove', null, e._id);
                    }}
                  >
                    Delete
                  </Button>
                </MobileOptions>
              )}
            </div>
          </Panel>
          <div className="ll-grid" key={e._id}>
            <Panel title="Client setup">
              <Clients e={e} embedding={!!embedding} />
            </Panel>
            <div className="ll-stack">
              {admin && (
                <Panel title="API keys">
                  <Keys e={e} />
                </Panel>
              )}
              <Panel title="Usage">
                <Trend events={endpointEvents} />
              </Panel>
            </div>
          </div>
        </>
      )}
      {wizard && (
        <Wizard
          {...wizard}
          close={(id) => {
            open(null);
            if (id) select(id);
          }}
        />
      )}
    </>
  );
}
