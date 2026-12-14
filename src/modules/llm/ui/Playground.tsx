'use client';
import { useIsMobile } from '@/lib/useIsMobile';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import Markdown, { type Components } from 'react-markdown';
import gfm from 'remark-gfm';
import { X, Settings2, ArrowUp, Square, Orbit, Paperclip, RotateCcw, Trash2 } from 'lucide-react';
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
  useLLM,
} from './shared';

import { chatSession, lastTarget, selectTarget, type Message } from './chatSession';

const REMARK_PLUGINS = [gfm];
const MARKDOWN_COMPONENTS: Components = {
  img: () => null,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
};

function areStatsEqual(a?: Stats, b?: Stats): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.prompt === b.prompt &&
    a.tokens === b.tokens &&
    a.speed === b.speed &&
    a.promptSpeed === b.promptSpeed &&
    a.load === b.load &&
    a.ttft === b.ttft &&
    a.duration === b.duration &&
    a.wait === b.wait
  );
}

function areMessagesEqual(a: Message, b: Message): boolean {
  if (a === b) return true;
  if (
    a.role !== b.role ||
    a.content !== b.content ||
    a.thinking !== b.thinking ||
    Boolean(a.partial) !== Boolean(b.partial) ||
    !areStatsEqual(a.metrics, b.metrics)
  ) {
    return false;
  }
  const aImages = a.images ?? [];
  const bImages = b.images ?? [];
  if (aImages.length !== bImages.length || aImages.some((img, idx) => img !== bImages[idx])) {
    return false;
  }
  if (a.tools === b.tools) return true;
  if (!a.tools || !b.tools) return false;
  return JSON.stringify(a.tools) === JSON.stringify(b.tools);
}

const Metrics = memo(function Metrics({ v }: { v: Stats }) {
  return (
    <small>
      TTFT {num(v.ttft, ' ms')} · {num(v.duration, ' ms')} total · {num(v.load, ' ms')} load ·{' '}
      {num(v.prompt)} in / {num(v.tokens)} out · {num(v.speed, ' tok/s')}
    </small>
  );
});

type ChatMessageItemProps = {
  message: Message;
  index: number;
  modelName?: string;
  statusSuffix: string;
  canEdit: boolean;
  onEdit: (index: number, message: Message) => void;
};

const ChatMessageItem = memo(
  function ChatMessageItem({
    message: m,
    index,
    modelName,
    statusSuffix,
    canEdit,
    onEdit,
  }: ChatMessageItemProps) {
    const serializedTools = useMemo(
      () => (m.tools ? JSON.stringify(m.tools, null, 2) : null),
      [m.tools]
    );

    return (
      <article className={'ll-message ' + m.role}>
        <small>
          {m.role === 'user' ? 'You' : 'AI · ' + modelName}
          {statusSuffix}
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
          <Markdown remarkPlugins={REMARK_PLUGINS} skipHtml components={MARKDOWN_COMPONENTS}>
            {m.content}
          </Markdown>
        )}
        {serializedTools && (
          <details>
            <summary>Tool requests · never executed</summary>
            <pre>{serializedTools}</pre>
          </details>
        )}
        {m.metrics && <Metrics v={m.metrics} />}
        <div className="ll-actions mt-2">
          <Copy text={m.content} />
          {canEdit && (
            <Button size="sm" variant="ghost" onClick={() => onEdit(index, m)}>
              Edit and resend
            </Button>
          )}
        </div>
      </article>
    );
  },
  (prev, next) =>
    prev.index === next.index &&
    prev.modelName === next.modelName &&
    prev.statusSuffix === next.statusSuffix &&
    prev.canEdit === next.canEdit &&
    prev.onEdit === next.onEdit &&
    areMessagesEqual(prev.message, next.message)
);

export function Playground() {
  const { d, operator, go, target } = useLLM();
  const choices = useMemo(() => {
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
    return [...routes, ...direct];
  }, [d.endpoints, d.instances, operator, target.kind]);
  const [selected, choose] = useState(
    () =>
      target.endpoint ||
      (target.model && target.instanceId
        ? target.instanceId + target.model
        : (choices.find((c) => c.key === lastTarget(d.userId))?.key ?? choices[0]?.key))
  );
  const key = selected ?? choices[0]?.key;
  const current = choices.find((c) => c.key === key);
  const i = d.instances.find((i) => i._id === current?.instanceId);
  const e = d.endpoints.find((e) => e._id === current?.endpoint);
  const model = i?.models.find((m) => m.name === current?.model);
  const session = chatSession(d.userId, key ?? '');
  const {
    messages,
    prompt,
    system,
    tools,
    structured,
    image,
    params,
    error,
    retain,
    running,
    started,
    busy,
    reconnecting,
  } = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  useEffect(() => {
    if (key && d.role !== 'viewer') return session.connect();
  }, [session, key, d.role]);
  const write = (prompt: string) => session.update({ prompt });
  const attach = (image: string) => session.update({ image });
  const thread = useRef<HTMLDivElement>(null);
  const mobile = useIsMobile();
  const hasChoices = choices.length > 0;
  const [options, showOptions] = useState(false);
  const [away, setAway] = useState(false);
  const follow = useRef(true);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const metrics = useMemo(() => {
    for (let idx = messages.length - 1; idx >= 0; idx--) {
      if (messages[idx].role === 'assistant') return messages[idx].metrics;
    }
    return undefined;
  }, [messages]);
  const handleEditMessage = useCallback(
    (index: number, message: Message) => {
      session.update({
        prompt: message.content,
        messages: session.snapshot().messages.slice(0, index),
        image: message.images?.[0] ?? '',
      });
    },
    [session]
  );
  const elapsed = running && started ? Math.max(0, Math.floor((now - started) / 1000)) : undefined;
  function confirmClear() {
    if (
      confirm(
        running
          ? 'Stop generation and clear this conversation and its saved copy?'
          : 'Clear this conversation and its saved copy?'
      )
    )
      clear();
  }
  useEffect(() => {
    if (key) selectTarget(d.userId, key);
    follow.current = true;
  }, [d.userId, key]);
  function latest() {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
    follow.current = true;
    setAway(false);
  }
  useEffect(() => {
    const el = thread.current;
    if (el && follow.current && messages.length) el.scrollTop = el.scrollHeight;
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
  function clear() {
    latest();
    showOptions(false);
    void session.control('clear');
  }
  async function ask(text: string, history: Message[], kind?: string, attachment = image) {
    if (!current || !text.trim() || running || busy) return;
    setAway(false);
    const turns = [
      ...history,
      { role: 'user' as const, content: text, images: attachment ? [attachment] : undefined },
    ];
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
      await session.start(
        kind ? 'explain' : 'chat',
        { model: current.model, instanceId: current.instanceId, kind, body },
        current.endpoint,
        turns
      );
    } catch (err) {
      session.update({ error: err instanceof Error ? err.message : 'Invalid generation settings' });
    }
  }
  if (d.role === 'viewer')
    return <Empty title="Inference access required">Ask an administrator to grant access.</Empty>;
  if (!hasChoices && !messages.length && !running)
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
  const contextLimit = settings.context ?? model?.configured ?? model?.context;
  const contextUsed = metrics?.prompt != null ? metrics.prompt + (metrics.tokens ?? 0) : undefined;
  const contextRemaining =
    contextLimit != null && contextUsed != null
      ? Math.max(0, contextLimit - contextUsed)
      : undefined;
  const contextPercent =
    contextLimit != null && contextLimit > 0 && contextUsed != null
      ? Math.min(100, Math.round((contextUsed / contextLimit) * 100))
      : undefined;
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
      <Button variant="ghost" disabled={busy} size="sm" onClick={confirmClear}>
        Clear
      </Button>
    </div>
  );
  const controls = (
    <div className="ll-stack">
      <p>
        ServerMon saves encrypted conversation text until you clear it. Attachments and system
        prompts stay out of saved history.
      </p>
      <Field name="System prompt">
        <textarea value={system} onChange={(ev) => session.update({ system: ev.target.value })} />
      </Field>
      {model?.capabilities.includes('tools') && (
        <Field name="Function definitions (JSON array, optional)">
          <textarea
            value={tools}
            onChange={(ev) => session.update({ tools: ev.target.value })}
            placeholder='[{"type":"function","function":{"name":"example","parameters":{"type":"object"}}}]'
          />
        </Field>
      )}
      <label>
        <input
          type="checkbox"
          checked={structured}
          onChange={(ev) => session.update({ structured: ev.target.checked })}
        />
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
        change={(v) => session.update({ params: { ...params, ...v } })}
      />
      <label>
        <input
          type="checkbox"
          checked={retain}
          onChange={(ev) => {
            session.remember(ev.target.checked);
          }}
        />
        Keep an additional text copy in this browser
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
          <div className="ll-chat-controls">
            <Button
              variant="outline"
              aria-label="Reset chat"
              title="Reset chat"
              size="icon"
              disabled={busy || (!messages.length && !running)}
              onClick={confirmClear}
            >
              <Trash2 size={17} />
            </Button>
            <Button
              variant="outline"
              aria-label="Chat settings and history"
              size="icon"
              onClick={() => showOptions(true)}
            >
              <Settings2 size={18} />
            </Button>
          </div>
        ) : (
          actions
        )
      }
    >
      <fieldset className="ll-stack" disabled={!mobile && running}>
        <Select
          disabled={running || busy}
          label="Chat target"
          value={key ?? ''}
          items={[
            ...(!current ? [[key ?? '', 'Target unavailable'] as [string, string]] : []),
            ...choices.map((c): [string, string] => [c.key, c.label]),
          ]}
          onChange={(value) => {
            const choice = choices.find((c) => c.key === value);
            if (!choice) return;
            const url = new URL(location.href);
            for (const name of ['instance', 'model', 'endpoint']) url.searchParams.delete(name);
            if (choice.endpoint) url.searchParams.set('endpoint', choice.endpoint);
            else {
              url.searchParams.set('instance', choice.instanceId);
              url.searchParams.set('model', choice.model);
            }
            window.history.replaceState(null, '', url);
            setAway(false);
            choose(value);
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
              disabled={!current || running || busy}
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
            <small>ServerMon saves encrypted chat text until you clear it.</small>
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
          <ChatMessageItem
            key={n}
            message={m}
            index={n}
            modelName={m.role === 'user' ? undefined : current?.model}
            statusSuffix={m.partial ? (running ? ' · Generating…' : ' · Partial') : ''}
            canEdit={!running && !busy && m.role === 'user'}
            onEdit={handleEditMessage}
          />
        ))}
      </div>
      {away && (
        <Button className="ll-jump" variant="outline" onClick={latest}>
          Jump to latest
        </Button>
      )}
      {reconnecting ? (
        <div role="status">Reconnecting to Playground…</div>
      ) : busy ? (
        <div role="status">{error || 'Syncing conversation…'}</div>
      ) : (
        error && <div role="alert">{error}</div>
      )}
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
                    if (f.size > 2097152) return session.update({ error: 'Image is too large' });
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
            {!running && !busy && messages.length >= 2 && (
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
              disabled={busy}
              onClick={() => {
                if (!mobile || confirm('Stop generation?')) void session.control('stop');
              }}
            >
              <Square size={14} />
              <span className="max-lg:sr-only">Stop</span>
            </Button>
          ) : (
            <Button disabled={busy || !current || !prompt.trim()}>
              <ArrowUp size={16} />
              <span className="max-lg:sr-only">Send</span>
            </Button>
          )}
        </div>
      </form>
      <div className="ll-chat-footer" aria-live="off">
        <span
          className={running ? 'll-chat-indicator active' : 'll-chat-indicator'}
          aria-hidden="true"
        />
        <span>
          {reconnecting
            ? 'Reconnecting'
            : busy
              ? 'Syncing'
              : running
                ? 'Generating'
                : error
                  ? 'Interrupted'
                  : messages.length
                    ? 'Ready'
                    : 'Ready to chat'}
        </span>
        {elapsed !== undefined && <span>{elapsed}s elapsed</span>}
        {!running && metrics?.speed != null && <span>{num(metrics.speed)} tok/s</span>}
        {!running && metrics?.tokens != null && <span>{num(metrics.tokens)} tokens</span>}
        {!running && contextUsed != null && (
          <span>
            {contextLimit != null
              ? `Context ${contextUsed.toLocaleString()} / ${contextLimit.toLocaleString()} (${contextPercent}% · ${contextRemaining?.toLocaleString()} left)`
              : `Context ${contextUsed.toLocaleString()} used`}
          </span>
        )}
        {running && <span>Speed available when complete</span>}
      </div>
    </Panel>
  );
}
