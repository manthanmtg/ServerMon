'use client';
import { useMemo, useState } from 'react';
import { percentile, suites, type Job } from '@/lib/llm/contract';
import {
  Badge,
  Button,
  Empty,
  Field,
  Numbers,
  MobileOptions,
  Panel,
  Select,
  bytes,
  download,
  num,
  time,
  useLLM,
} from './shared';
import { Jobs } from './Overview';
function summary(j: Job) {
  const all = j.results ?? [],
    ok = all.filter((r) => !r.error);
  const peak = (values: (number | undefined)[]) => bytes(percentile(values, 1));
  return {
    Model: j.model,
    Suite: j.benchmark?.suite,
    Version: j.revision,
    Mode: j.benchmark?.mode,
    Success: ok.length + '/' + all.length,
    'p50 ms': num(
      percentile(
        ok.map((r) => r.duration),
        0.5
      )
    ),
    'p95 ms': num(
      percentile(
        ok.map((r) => r.duration),
        0.95
      )
    ),
    'TTFT p50 ms': num(
      percentile(
        ok.map((r) => r.ttft),
        0.5
      )
    ),
    'TTFT p95 ms': num(
      percentile(
        ok.map((r) => r.ttft),
        0.95
      )
    ),
    'Prompt tok/s': num(
      percentile(
        ok.map((r) => r.promptSpeed),
        0.5
      )
    ),
    'Output tok/s': num(
      percentile(
        ok.map((r) => r.speed),
        0.5
      )
    ),
    'Peak RAM': peak(ok.map((r) => r.ram)),
    'Peak VRAM': peak(ok.map((r) => r.vram)),
    'JSON pass':
      j.benchmark?.suite === 'JSON' ? ok.filter((r) => r.valid).length + '/' + all.length : '—',
    Rating: j.score ?? '—',
  };
}
export function Benchmarks() {
  const { operator, run, busy, d } = useLLM();
  const models = d.instances.flatMap((i) =>
    i.models
      .filter((m) => !m.remote && m.capabilities.includes('completion'))
      .map((m) => ({ id: i._id + m.name, name: i.name + ' / ' + m.name, i, model: m.name }))
  );
  const [key, choose] = useState(models[0]?.id),
    [config, set] = useState({
      suite: 'Coding',
      prompt: suites.Coding,
      mode: 'warm',
      context: 4096,
      output: 256,
      repetitions: 3,
    });
  const [name, rename] = useState('');
  const [filter, show] = useState('');
  const current = models.find((m) => m.id === key);
  const runs = useMemo(
    () => d.jobs.filter((j) => j.op === 'benchmark' && j.results?.length),
    [d.jobs]
  );
  const selected = useMemo(
    () => runs.filter((j) => !filter || j.revision === filter),
    [runs, filter]
  );
  const host = (j: Job) => d.instances.find((i) => i._id === j.instanceId)?.name ?? j.instanceId;
  const rows = useMemo(
    () =>
      selected.map((j) => ({
        Host: d.instances.find((i) => i._id === j.instanceId)?.name ?? j.instanceId,
        ...summary(j),
      })),
    [selected, d.instances]
  );
  const csv = rows.length
    ? [Object.keys(rows[0]), ...rows.map((r) => Object.values(r))]
        .map((r) =>
          r
            .map(
              (v) =>
                '"' +
                String(v)
                  .replace(/^[=+@-]/, "'$&")
                  .replaceAll('"', '""') +
                '"'
            )
            .join(',')
        )
        .join('\n')
    : '';
  if (!operator) return <Empty title="Model operator access required" />;
  return (
    <>
      <Panel title="Run a benchmark" aside={<Badge>Low priority</Badge>}>
        <div className="ll-form">
          <Field name="Target">
            <Select
              label="Target"
              items={models.map((m) => [m.id, m.name])}
              value={key || ''}
              onChange={choose}
            />
          </Field>
          <Field name="Suite · v1">
            <Select
              label="Suite"
              items={[...Object.keys(suites), 'Custom'].map((s) => [s, s])}
              value={config.suite}
              onChange={(suite) =>
                set({ ...config, suite, prompt: suites[suite as keyof typeof suites] || '' })
              }
            />
          </Field>
          <Field name="Start">
            <Select
              label="Mode"
              value={config.mode}
              items={[
                ['warm', 'Warm · preload'],
                ['cold', 'Cold · unload first'],
              ]}
              onChange={(mode) => set({ ...config, mode })}
            />
          </Field>
        </div>
        <Field name="Prompt">
          <textarea
            value={config.prompt}
            onChange={(e) => set({ ...config, suite: 'Custom', prompt: e.target.value })}
          />
        </Field>
        <MobileOptions title="Run settings and saved suites">
          <details>
            <summary>Saved suites · {d.presets.length}</summary>
            <div className="ll-stack">
              <p>
                Save a private version of these prompts and settings. Reuse a name to add another
                version.
              </p>
              <Field name="Suite name">
                <input value={name} maxLength={80} onChange={(ev) => rename(ev.target.value)} />
              </Field>
              <Button
                loading={busy}
                variant="outline"
                disabled={!name.trim() || !config.prompt}
                onClick={() => run('saveSuite', { name, config })}
              >
                Save version
              </Button>
              {d.presets.map((s) => (
                <div className="ll-row" key={s._id}>
                  <strong>
                    {s.name} · v{s.version}
                  </strong>
                  <small>{time(s.created)}</small>
                  <div className="ll-actions">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        set(s.config);
                        rename(s.name);
                      }}
                    >
                      Use version
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        if (confirm('Delete this saved version?'))
                          void run('forgetSuite', null, s._id);
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </details>
          <Numbers
            values={config}
            labels={{
              repetitions: 'Repetitions (1–10)',
              context: 'Context tokens',
              output: 'Output limit',
            }}
            change={(v) => set({ ...config, ...v })}
          />
        </MobileOptions>
        <div className="ll-row">
          <small>
            Prompt and output samples are retained with benchmark jobs. Use non-sensitive test data.
          </small>
          <Button
            loading={busy}
            disabled={!current || !config.prompt}
            onClick={() =>
              current &&
              (config.mode !== 'cold' ||
                confirm('Unload before each run? This may affect other clients.')) &&
              run('job', {
                instanceId: current.i._id,
                model: current.model,
                op: 'benchmark',
                benchmark: config,
              })
            }
          >
            Queue benchmark
          </Button>
        </div>
      </Panel>
      <Panel
        title="Compare runs"
        aside={
          <div className="ll-actions">
            <Button
              size="sm"
              variant="outline"
              disabled={!selected.length}
              onClick={() => download('benchmarks.csv', csv, true)}
            >
              CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!selected.length}
              onClick={() => download('benchmarks.json', selected)}
            >
              JSON
            </Button>
          </div>
        }
      >
        {!runs.length ? (
          <p>Queue a suite on each model to compare measurements.</p>
        ) : (
          <>
            <Select
              label="Compare prompt version"
              items={[
                ['', 'All prompt versions'],
                ...[...new Set(runs.map((j) => j.revision!))].map(
                  (r) => [r, r] as [string, string]
                ),
              ]}
              value={filter}
              onChange={show}
            />
            {!!rows.length && (
              <>
                <div className="lg:hidden ll-stack">
                  {rows.map((row, index) => (
                    <dl className="ll-data ll-code" key={selected[index]._id}>
                      {Object.entries(row).map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  ))}
                </div>
                <div className="hidden lg:block overflow-auto">
                  <table>
                    <thead>
                      <tr>
                        {Object.keys(rows[0]).map((k) => (
                          <th key={k}>{k}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, index) => (
                        <tr key={selected[index]._id}>
                          {Object.values(row).map((v, n) => (
                            <td key={n}>{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <small>
              Median token speeds · peak observed host usage · — unavailable. Rate correctness,
              completeness and safety from 1 (poor) to 5 (excellent). No generated code is executed.
            </small>
            {selected.map((j) => (
              <details key={j._id}>
                <summary>
                  {j.model} · {host(j)} · {j.revision} · {time(j.created)}
                </summary>
                <div className="ll-stack">
                  <p>
                    Ollama {j.version} · {j.quant} · {j.digest}
                  </p>
                  <pre>{j.benchmark?.prompt}</pre>
                  {j.results?.map((r, n) => (
                    <pre key={n} className="ll-code">
                      {r.error || r.answer || 'Empty response'}
                    </pre>
                  ))}
                  <div className="ll-actions">
                    <Button
                      variant="outline"
                      onClick={() => {
                        set(j.benchmark!);
                        choose(j.instanceId + j.model);
                      }}
                    >
                      Reuse suite
                    </Button>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Button
                        key={n}
                        variant={j.score === n ? 'default' : 'outline'}
                        onClick={() => run('score', n, j._id)}
                      >
                        {n}
                      </Button>
                    ))}
                  </div>
                </div>
              </details>
            ))}
          </>
        )}
      </Panel>
      <Jobs />
    </>
  );
}
