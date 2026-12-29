'use client';
import { useState } from 'react';
import { endpoint, type Endpoint } from '@/lib/llm/contract';
import { Badge, Button, Field, Modal, Numbers, Select, labels, useLLM } from './shared';

export interface EndpointWizardProps {
  value?: Endpoint;
  clone?: boolean;
  close: (id?: string) => void;
}

export function EndpointWizard({ value, clone, close }: EndpointWizardProps) {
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
