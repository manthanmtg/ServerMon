'use client';

import type { Instance, Inventory, JobInput } from '@/lib/llm/contract';
import { Button, Field, Modal } from './shared';

export interface ModelAction {
  i: Instance;
  op: JobInput['op'];
  m?: Inventory;
}

export interface ModelActionModalProps {
  action: ModelAction;
  instances: Instance[];
  activeRequests: number;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: Record<string, unknown>) => Promise<void>;
}

export function ModelActionModal({
  action,
  instances,
  activeRequests,
  busy,
  onClose,
  onSubmit,
}: ModelActionModalProps) {
  return (
    <Modal title={action.op + ' · ' + (action.m?.name || 'Ollama model')} close={onClose}>
      <form
        className="ll-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          await onSubmit({
            instanceId: action.i._id,
            op: action.op,
            model: action.m?.name,
            confirmed: true,
            ...Object.fromEntries(f),
            temperature: Number(f.get('temperature') ?? 0.7),
          });
        }}
      >
        {!action.m && (
          <>
            <Field name="Instance">
              <select name="instanceId" defaultValue={action.i._id}>
                {instances.map((i) => (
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
            {activeRequests} tracked requests. External clients may also be using this model.{' '}
            {action.op === 'delete'
              ? 'This removes the local model tag.'
              : 'The next request may need a cold start.'}
          </p>
        )}
        <Button loading={busy}>Confirm {action.op}</Button>
      </form>
    </Modal>
  );
}
