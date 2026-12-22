'use client';

import { memo, useMemo } from 'react';
import Markdown, { type Components } from 'react-markdown';
import gfm from 'remark-gfm';
import type { Stats } from '@/lib/llm/contract';
import type { Message } from './chatSession';
import { Button, Copy, num } from './shared';

const REMARK_PLUGINS = [gfm];
const MARKDOWN_COMPONENTS: Components = {
  img: () => null,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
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

export const ChatMessageItem = memo(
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
