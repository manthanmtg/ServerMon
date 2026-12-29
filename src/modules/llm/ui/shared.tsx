'use client';
import { useIsMobile } from '@/lib/useIsMobile';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy as Clipboard, X, Layers3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Dashboard, Instance, Hardware, Endpoint } from '@/lib/llm/contract';
export { Button };
export const api = '/api/modules/llm';
export type Tab =
  | 'Overview'
  | 'Instances'
  | 'Models'
  | 'Endpoints'
  | 'Playground'
  | 'Benchmarks'
  | 'Activity'
  | 'Settings';
export type Destination = { instanceId?: string; model?: string; endpoint?: string; kind?: string };
export type Answer = {
  report?: string;
  id?: string;
  secret?: string;
  version?: string;
  hardware?: Hardware;
};
export type Workspace = {
  d: Dashboard;
  go: (tab: Tab, target?: Destination) => void;
  target: Destination;
  admin: boolean;
  operator: boolean;
  busy: boolean;
  run: (action: string, data?: unknown, id?: string) => Promise<Answer | undefined>;
  page: number;
  setPage: (page: number) => void;
};
export const Context = createContext<Workspace | null>(null);
export const useLLM = () => useContext(Context)!;
export function send(action: string, data?: unknown, id?: string, signal?: AbortSignal) {
  return fetch(api, {
    method: 'POST',
    body: JSON.stringify({ action, data, id }),
    headers: { 'Content-Type': 'application/json', 'x-servermon-llm': '1' },
    signal,
  });
}
export function bytes(n?: number | null) {
  return n == null
    ? '—'
    : n >= 1073741824
      ? (n / 1073741824).toFixed(1) + ' GiB'
      : (n / 1048576).toFixed(0) + ' MiB';
}
export function num(v?: number | null, unit = '') {
  return v == null ? '—' : Number(v.toFixed(1)) + unit;
}
const LLM_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export function time(n?: number | string) {
  if (!n) return 'Never';
  const date = new Date(n);
  return Number.isNaN(date.getTime()) ? date.toLocaleString() : LLM_TIME_FORMATTER.format(date);
}
export function health(i: Instance, now: number) {
  return !i.enabled
    ? 'Disabled'
    : i.maintenance
      ? 'Maintenance'
      : i.alerts?.includes('Offline') || !i.seen
        ? 'Offline'
        : now - i.seen > 150000
          ? 'Stale'
          : i.error || i.alerts?.length
            ? 'Degraded'
            : 'Healthy';
}
export function url(d: Dashboard, e: Endpoint) {
  return (
    (d.publicUrl || window.location.origin) +
    '/api/llm/endpoints/' +
    e.slug +
    (e.protocol === 'native' ? '/api' : '/v1')
  );
}
export function Badge({
  children,
  good = false,
  bad = false,
}: {
  children: ReactNode;
  good?: boolean;
  bad?: boolean;
}) {
  return (
    <span
      className={
        'll-badge ' +
        (good
          ? 'bg-success/10 text-success'
          : bad
            ? 'bg-destructive/10 text-destructive'
            : 'bg-muted text-muted-foreground')
      }
    >
      {children}
    </span>
  );
}
export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [status, set] = useState('');
  return (
    <Button
      variant="outline"
      size="sm"
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set('Copied');
        } catch {
          set('Select manually');
        }
        setTimeout(() => set(''), 1800);
      }}
    >
      {status === 'Copied' ? <Check size={14} /> : <CopyIcon />}
      {status || label}
    </Button>
  );
}
function CopyIcon() {
  return <Clipboard size={14} />;
}
export function Code({ text }: { text: string }) {
  return (
    <div className="ll-code">
      <div className="flex justify-end">
        <Copy text={text} />
      </div>
      <pre>{text}</pre>
    </div>
  );
}
export function Panel({
  title,
  aside,
  children,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ll-panel">
      <header className="ll-row">
        <h3>{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="ll-empty">
      <Layers3 size={28} />
      <h3>{title}</h3>
      {children}
    </div>
  );
}
export function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="ll-field">
      {name}
      {children}
    </label>
  );
}
export function Select({
  label,
  value,
  items,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  items: [string, string][];
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <select
      disabled={disabled}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {items.map(([key, name]) => (
        <option key={key} value={key}>
          {name}
        </option>
      ))}
    </select>
  );
}
export function Numbers({
  values,
  change,
  labels,
}: {
  values: object;
  change: (update: Record<string, number>) => void;
  labels: Record<string, string>;
}) {
  return (
    <div className="ll-form">
      {Object.entries(labels).map(([k, label]) => (
        <Field key={k} name={label}>
          <input
            type="number"
            required
            step={k === 'temperature' ? 0.1 : 1}
            value={(values as Record<string, number>)[k] ?? ''}
            onChange={(e) => change({ [k]: Number(e.target.value) })}
          />
        </Field>
      ))}
    </div>
  );
}
export const labels = {
  context: 'Context tokens',
  output: 'Max output tokens',
  temperature: 'Temperature',
  keep: 'Keep alive (min)',
  timeout: 'Timeout (s)',
  concurrency: 'Concurrency',
  queue: 'Queue length',
};
export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={close} className="ll-modal">
      <div className="ll-row">
        <h2>{title}</h2>
        <Button size="icon" type="button" variant="ghost" aria-label="Close" onClick={close}>
          <X size={18} />
        </Button>
      </div>
      {children}
      <div id="ll-dialog-error" role="alert" />
    </dialog>
  );
}
export function download(filename: string, value: unknown, csv = false) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([csv ? String(value) : JSON.stringify(value, null, 2)], {
      type: csv ? 'text/csv' : 'application/json',
    })
  );
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function MobileOptions({ title, children }: { title: string; children: ReactNode }) {
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  if (!mobile) return children;
  return (
    <>
      <Button
        variant="outline"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {title}
      </Button>
      {open && (
        <Modal title={title} close={() => setOpen(false)}>
          {children}
          <Button onClick={() => setOpen(false)}>Done</Button>
        </Modal>
      )}
    </>
  );
}
