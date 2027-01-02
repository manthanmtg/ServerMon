'use client';

import { Play } from 'lucide-react';
import { compatibility, type Instance, type Inventory, type JobInput } from '@/lib/llm/contract';
import { Badge, Button, Panel, bytes, time } from './shared';

const MODEL_ACTIONS = ['pull', 'copy', 'create', 'delete'] as const;

const MODEL_ACTION_LABELS: Record<(typeof MODEL_ACTIONS)[number], string> = {
  pull: 'Update',
  create: 'Customize',
  copy: 'Copy',
  delete: 'Delete',
};

export interface ModelCardProps {
  instance: Instance;
  model: Inventory;
  operator: boolean;
  admin: boolean;
  busy: boolean;
  onOpenAction: (op: JobInput['op']) => void;
  onLoad: () => void;
  onTry: () => void;
  onNewEndpoint: () => void;
}

export function ModelCard({
  instance,
  model,
  operator,
  admin,
  busy,
  onOpenAction,
  onLoad,
  onTry,
  onNewEndpoint,
}: ModelCardProps) {
  const fit = compatibility(model, instance);

  return (
    <Panel
      title={model.name}
      aside={
        <Badge good={model.loaded}>
          {model.remote ? 'Cloud blocked' : model.loaded ? 'Loaded' : 'On disk'}
        </Badge>
      }
    >
      <p>
        {instance.name} · {model.family} · {model.parameters} · {model.quant} · {bytes(model.size)}
      </p>
      <div className="ll-actions">
        {model.capabilities.map((c) => (
          <Badge key={c}>{c}</Badge>
        ))}
        <small>{fit.fit}</small>
      </div>
      <details>
        <summary>Details and sizing</summary>
        <div className="ll-stack">
          <pre>{model.digest}</pre>
          <p>
            Modified {time(model.modified)} · Context {model.context ?? '—'} supported /{' '}
            {model.configured ?? instance.context} {model.configured ? 'loaded' : 'policy'} · VRAM{' '}
            {bytes(model.vram)} · Expires {model.expires ? time(model.expires) : '—'}
          </p>
          <p>
            Approx. {bytes(fit.estimate)} with 10% overhead and 128 KiB per context token. Cache
            size varies by architecture. CPU offload can slow generation. Disk totals may share
            layers. {fit.disk}
          </p>
        </div>
      </details>
      {!model.remote && (
        <div className="ll-actions">
          {operator && (
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => (model.loaded ? onOpenAction('unload') : onLoad())}
              >
                {model.loaded ? 'Unload' : 'Load'}
              </Button>
              {model.capabilities.includes('completion') && (
                <Button variant="outline" onClick={onTry}>
                  <Play size={14} />
                  Try
                </Button>
              )}
              {MODEL_ACTIONS.map((op) => (
                <Button
                  key={op}
                  variant="outline"
                  className={
                    op === 'delete' ? 'text-destructive hover:text-destructive' : undefined
                  }
                  onClick={() => onOpenAction(op)}
                >
                  {MODEL_ACTION_LABELS[op]}
                </Button>
              ))}
            </>
          )}
          {admin && <Button onClick={onNewEndpoint}>New endpoint</Button>}
        </div>
      )}
    </Panel>
  );
}
