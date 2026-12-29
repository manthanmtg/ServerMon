'use client';
import { useMemo, useState } from 'react';
import { Plus, Network } from 'lucide-react';
import type { Endpoint } from '@/lib/llm/contract';
import {
  Badge,
  Button,
  Code,
  Copy,
  Empty,
  MobileOptions,
  Panel,
  Select,
  url,
  useLLM,
} from './shared';
import { EndpointKeys } from './EndpointKeys';
import { EndpointWizard } from './EndpointWizard';
import { Trend } from './Trend';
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
                  <EndpointKeys e={e} />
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
        <EndpointWizard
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
