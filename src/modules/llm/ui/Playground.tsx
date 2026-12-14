'use client';
import { useIsMobile } from '@/lib/useIsMobile';
import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import gfm from 'remark-gfm';
import { X, Settings2, ArrowUp, Square, Orbit, Paperclip, RotateCcw } from 'lucide-react';
import type { Stats } from '@/lib/llm/contract';
import {
  Button,
  Copy,
  Empty,
  Field,
  Numbers,
  Panel,
  Modal,
  Select,
  download,
  num,
  send,
  useLLM,
} from './shared';

type Message = {
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  thinking?: string;
  tools?: unknown[];
  metrics?: Stats;
  partial?: boolean;
};
type StreamLine = {
  message?: { content?: string; thinking?: string; tool_calls?: unknown[] };
  done?: boolean;
  servermon?: Stats;
};
async function consume(r: Response, onLine: (line: StreamLine) => void) {
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) if (line.trim()) onLine(JSON.parse(line));
  }
  if (buffer.trim()) onLine(JSON.parse(buffer));
}
function Metrics({ v }: { v: Stats }) {
  return (
    <small>
      TTFT {num(v.ttft, ' ms')} · {num(v.duration, ' ms')} total · {num(v.load, ' ms')} load ·{' '}
      {num(v.prompt)} in / {num(v.tokens)} out · {num(v.speed, ' tok/s')}
    </small>
  );
}
export function Playground() {
  const { d, operator, go, target } = useLLM();
  const routes = d.endpoints
    .filter(
      (e) =>
        e.enabled &&
        d.instances
          .find((i) => i._id === e.instanceId)
          ?.models.some((m) => m.name === e.model && m.capabilities.includes('completion'))
    )
    .map((e) => ({
      key: e._id,
      label: 'Endpoint · ' + e.name,
      instanceId: e.instanceId,
      model: e.model,
      endpoint: e._id,
    }));
  const direct =
    operator && !target.kind
      ? d.instances.flatMap((i) =>
          i.models
            .filter((m) => !m.remote && m.capabilities.includes('completion'))
            .map((m) => ({
              key: i._id + m.name,
              label: i.name + ' / ' + m.name,
              instanceId: i._id,
              model: m.name,
              endpoint: '',
            }))
        )
      : [];
  const choices = [...routes, ...direct];
  const [key, choose] = useState(
    target.endpoint || (target.model ? target.instanceId + target.model : choices[0]?.key)
  );
  const current = choices.find((c) => c.key === key);
  const i = d.instances.find((i) => i._id === current?.instanceId);
  const e = d.endpoints.find((e) => e._id === current?.endpoint);
  const model = i?.models.find((m) => m.name === current?.model);
  const [tools, defineTools] = useState('');
  const [structured, format] = useState(false);
  const storage = 'servermon:llm:' + d.userId + ':' + key;
  const [messages, set] = useState<Message[]>([]),
    [prompt, write] = useState(''),
    [system, instruct] = useState(''),
    [image, attach] = useState(''),
    [params, configure] = useState<Record<string, number>>({});
  const [error, fail] = useState(''),
    [running, spin] = useState(false),
    [retain, save] = useState(false);
  const controller = useRef<AbortController | null>(null),
    thread = useRef<HTMLDivElement>(null);
  const mobile = useIsMobile();
  const hasChoices = choices.length > 0;
  const [options, showOptions] = useState(false);
  const [away, setAway] = useState(false);
  const follow = useRef(true);
  function latest() {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
    follow.current = true;
    setAway(false);
  }
  useEffect(() => {
    if (follow.current && messages.length) latest();
  }, [messages]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = thread.current?.closest<HTMLElement>('.ll');
    if (!mobile || !viewport || !root) return;
    function resize() {
      if (!viewport || !root) return;
      root.style.setProperty('--visible-height', viewport.height + 'px');
      root.style.setProperty('--visible-top', viewport.offsetTop + 'px');
      root.toggleAttribute('data-compact', viewport.height < 500);
      if (follow.current && thread.current && thread.current.querySelector('article'))
        thread.current.scrollTop = thread.current.scrollHeight;
    }
    resize();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', resize);
      root.removeAttribute('data-compact');
    };
  }, [mobile, hasChoices]);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    try {
      follow.current = true;
      setAway(false);
      const saved = localStorage.getItem(storage);
      save(!!saved);
      set(saved ? JSON.parse(saved) : []);
    } catch {
      fail('Browser storage unavailable');
    }
  }, [storage]);
  function persist(history: Message[]) {
    try {
      localStorage.setItem(
        storage,
        JSON.stringify(history.map((m) => ({ ...m, images: undefined })))
      );
    } catch {
      fail('Unable to save history in this browser');
    }
  }
  function clear() {
    latest();
    showOptions(false);
    set([]);
    save(false);
    localStorage.removeItem(storage);
    fail('');
    attach('');
  }
  async function ask(text: string, history: Message[], kind?: string, attachment = image) {
    if (!current || !text.trim() || running) return;
    const turns = [
      ...history,
      { role: 'user' as const, content: text, images: attachment ? [attachment] : undefined },
    ];
    const answer: Message = { role: 'assistant', content: '', partial: true };
    const ctrl = new AbortController();
    controller.current = ctrl;
    spin(true);
    fail('');
    write('');
    attach('');
    set([...turns, answer]);
    follow.current = true;
    try {
      const body = {
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          ...turns.map(({ role, content, images }) => ({ role, content, images })),
        ],
        tools:
          tools.trim() && model?.capabilities.includes('tools') ? JSON.parse(tools) : undefined,
        format: structured ? 'json' : undefined,
        temperature: params.temperature,
        num_ctx: params.context,
        max_tokens: params.output,
      };
      const r = await send(
        kind ? 'explain' : 'chat',
        { model: current.model, instanceId: current.instanceId, kind, body },
        current.endpoint || undefined,
        ctrl.signal
      );
      if (!r.ok) throw new Error((await r.json()).error);
      await consume(r, (line) => {
        const m = line.message;
        answer.content += m?.content ?? '';
        if (m?.thinking) answer.thinking = (answer.thinking ?? '') + m.thinking;
        if (m?.tool_calls) answer.tools = [...(answer.tools ?? []), ...m.tool_calls];
        if (line.done) {
          answer.metrics = line.servermon;
          answer.partial = false;
        }
        set([...turns, { ...answer }]);
      });
      if (answer.partial) throw new Error('Stream ended before completion');
    } catch (err) {
      fail(
        ctrl.signal.aborted
          ? 'Generation stopped.'
          : err instanceof Error
            ? err.message
            : 'Disconnected'
      );
    } finally {
      spin(false);
      set([...turns, { ...answer }]);
      if (retain) persist([...turns, answer]);
    }
  }
  if (d.role === 'viewer')
    return <Empty title="Inference access required">Ask an administrator to grant access.</Empty>;
  if (!hasChoices)
    return (
      <Empty title={target.kind ? 'Choose a chat endpoint first' : 'No chat models available'}>
        <Button onClick={() => go(target.kind ? 'Endpoints' : 'Models')}>
          Review {target.kind ? 'endpoints' : 'models'}
        </Button>
      </Empty>
    );
  const settings = {
    temperature: e?.temperature ?? i?.temperature,
    context: e?.context ?? i?.context,
    output: e?.output ?? i?.output,
    ...params,
  };
  const actions = (
    <div className="ll-actions">
      <Button
        variant="outline"
        disabled={!messages.length}
        size="sm"
        onClick={() => download('chat.json', messages)}
      >
        Export
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={running}
        onClick={() => {
          if (confirm('Clear this conversation and its saved copy?')) clear();
        }}
      >
        Clear
      </Button>
    </div>
  );
  const controls = (
    <div className="ll-stack">
      <Field name="System prompt">
        <textarea value={system} onChange={(ev) => instruct(ev.target.value)} />
      </Field>
      {model?.capabilities.includes('tools') && (
        <Field name="Function definitions (JSON array, optional)">
          <textarea
            value={tools}
            onChange={(ev) => defineTools(ev.target.value)}
            placeholder='[{"type":"function","function":{"name":"example","parameters":{"type":"object"}}}]'
          />
        </Field>
      )}
      <label>
        <input type="checkbox" checked={structured} onChange={(ev) => format(ev.target.checked)} />
        Request JSON output
      </label>
      <Numbers
        values={settings}
        labels={Object.fromEntries(
          Object.entries({
            temperature: 'Temperature',
            context: 'Context tokens',
            output: 'Output limit',
          }).filter(([k]) => !e || e.overrides.some((x) => x === k))
        )}
        change={(v) => configure({ ...params, ...v })}
      />
      <label>
        <input
          type="checkbox"
          checked={retain}
          onChange={(ev) => {
            save(ev.target.checked);
            if (ev.target.checked) persist(messages);
            else localStorage.removeItem(storage);
          }}
        />
        Remember this conversation in this browser until cleared (text only)
      </label>
    </div>
  );
  return (
    <Panel
      title={
        <span className="ll-actions">
          <Orbit size={19} className="ll-ink" />
          Local chat
        </span>
      }
      aside={
        mobile ? (
          <Button
            variant="outline"
            aria-label="Chat settings and history"
            size="icon"
            onClick={() => showOptions(true)}
          >
            <Settings2 size={18} />
          </Button>
        ) : (
          actions
        )
      }
    >
      <fieldset className="ll-stack" disabled={!mobile && running}>
        <Select
          disabled={running}
          label="Chat target"
          value={key ?? ''}
          items={choices.map((c) => [c.key, c.label])}
          onChange={(v) => {
            choose(v);
            defineTools('');
            format(false);
            configure({});
            fail('');
            attach('');
          }}
        />
        {mobile ? (
          options && (
            <Modal title="Chat settings and history" close={() => showOptions(false)}>
              {actions}
              <fieldset disabled={running}>{controls}</fieldset>
              <Button onClick={() => showOptions(false)}>Done</Button>
            </Modal>
          )
        ) : (
          <details>
            <summary>Generation settings and history</summary>
            {controls}
          </details>
        )}
      </fieldset>
      <div
        ref={thread}
        className="ll-thread ll-stack max-h-[46dvh] overflow-auto"
        aria-live="polite"
        onScroll={({ currentTarget: el }) => {
          if (!messages.length) return;
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 32;
          setAway(!follow.current);
        }}
      >
        {target.kind && (
          <div className="ll-code ll-stack">
            <strong>{target.kind} · AI-generated analysis</strong>
            <p>
              Send bounded, redacted evidence to this endpoint. Verify conclusions against{' '}
              <a
                href={
                  target.kind === 'Explain logs'
                    ? '/logs'
                    : target.kind === 'Summarize alerts'
                      ? '/llm?view=Activity'
                      : '/llm?view=Instances'
                }
              >
                source observations
              </a>
              . No commands run.
            </p>
            <Button
              disabled={!current || running}
              onClick={() => ask(target.kind!, [], target.kind)}
            >
              Analyze evidence
            </Button>
          </div>
        )}
        {!messages.length && !target.kind && (
          <div className="ll-starters text-center py-10">
            <Orbit className="ll-ink mx-auto mb-3" size={36} />
            <h2>{model?.name}</h2>
            {!mobile && <p>Ask a question or try a starter prompt.</p>}
            <div className="ll-actions justify-center mt-5">
              {['Explain a load average', 'Write a JSON example', 'Compare TCP and UDP'].map(
                (t) => (
                  <Button
                    key={t}
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      write(t);
                      document.querySelector<HTMLTextAreaElement>('.ll-composer textarea')?.focus();
                    }}
                  >
                    {t}
                  </Button>
                )
              )}
            </div>
          </div>
        )}
        {messages.map((m, n) => (
          <article key={n} className={'ll-message ' + m.role}>
            <small>
              {m.role === 'user' ? 'You' : 'AI · ' + current?.model}
              {m.partial ? (running ? ' · Generating…' : ' · Partial') : ''}
            </small>
            {m.thinking && (
              <details>
                <summary>Reasoning</summary>
                <pre>{m.thinking}</pre>
              </details>
            )}
            {m.images?.length ? <p>Image attached</p> : null}
            {m.role === 'user' ? (
              <p>{m.content}</p>
            ) : (
              <Markdown
                remarkPlugins={[gfm]}
                skipHtml
                components={{
                  img: () => null,
                  a: ({ href, children }) => (
                    <a href={href} target="_blank" rel="noreferrer">
                      {children}
                    </a>
                  ),
                }}
              >
                {m.content}
              </Markdown>
            )}
            {m.tools && (
              <details>
                <summary>Tool requests · never executed</summary>
                <pre>{JSON.stringify(m.tools, null, 2)}</pre>
              </details>
            )}
            {m.metrics && <Metrics v={m.metrics} />}
            <div className="ll-actions mt-2">
              <Copy text={m.content} />
              {!running && m.role === 'user' && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    write(m.content);
                    set(messages.slice(0, n));
                    attach(m.images?.[0] ?? '');
                  }}
                >
                  Edit and resend
                </Button>
              )}
            </div>
          </article>
        ))}
      </div>
      {away && (
        <Button className="ll-jump" variant="outline" onClick={latest}>
          Jump to latest
        </Button>
      )}
      {error && <div role="alert">{error}</div>}
      <form
        className="ll-stack ll-composer"
        onSubmit={(ev) => {
          ev.preventDefault();
          void ask(prompt, messages);
        }}
      >
        <textarea
          aria-label="Message"
          rows={mobile ? 1 : 3}
          value={prompt}
          placeholder={mobile ? 'Message…' : 'Message your model…   Shift + Enter for a new line'}
          onChange={(ev) => write(ev.target.value)}
          onKeyDown={(ev) => {
            if (!mobile && ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) {
              ev.preventDefault();
              ev.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="ll-row">
          <div className="ll-actions">
            {model?.capabilities.includes('vision') && (!image || !mobile) && (
              <label className="ll-attach">
                <Paperclip size={16} />
                <span className="max-lg:sr-only">Image (2 MiB max)</span>
                <input
                  className="max-lg:sr-only"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(ev) => {
                    const f = ev.target.files?.[0];
                    if (!f) return;
                    if (f.size > 2097152) return fail('Image is too large');
                    const r = new FileReader();
                    r.onload = () => attach(String(r.result).split(',')[1]);
                    r.readAsDataURL(f);
                  }}
                />
              </label>
            )}
            {image && (
              <Button type="button" variant="ghost" onClick={() => attach('')}>
                <span className="max-lg:sr-only">Remove image</span>
                <X className="lg:hidden" size={16} />
              </Button>
            )}
            {!running && messages.length >= 2 && (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  ask(
                    messages.at(-2)!.content,
                    messages.slice(0, -2),
                    target.kind,
                    messages.at(-2)?.images?.[0]
                  )
                }
              >
                <RotateCcw size={14} />
                <span className="max-lg:sr-only">Regenerate</span>
              </Button>
            )}
          </div>
          {running ? (
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (!mobile || confirm('Stop generation?')) controller.current?.abort();
              }}
            >
              <Square size={14} />
              <span className="max-lg:sr-only">Stop</span>
            </Button>
          ) : (
            <Button disabled={!current || !prompt.trim()}>
              <ArrowUp size={16} />
              <span className="max-lg:sr-only">Send</span>
            </Button>
          )}
        </div>
      </form>
    </Panel>
  );
}
