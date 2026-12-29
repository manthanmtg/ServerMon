'use client';
import { useMemo, useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { Endpoint } from '@/lib/llm/contract';
import { Badge, Button, Code, Field, Modal, time, useLLM } from './shared';

export interface EndpointKeysProps {
  e: Endpoint;
}

export function EndpointKeys({ e }: EndpointKeysProps) {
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
