'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import RunnerDialog from '@/modules/script-runner/ui/RunnerDialog';
import type { PythonInterpreter } from '../types';

export default function CreateEnvironment({
  interpreters,
  onClose,
  onCreated,
  request,
  message,
}: {
  interpreters: PythonInterpreter[];
  onClose: () => void;
  onCreated: (id: string) => void;
  request: <T>(path?: string, init?: RequestInit) => Promise<T>;
  message: (error: unknown) => string;
}) {
  const [name, setName] = useState('');
  const [interpreterId, setInterpreterId] = useState(interpreters[0]?.id ?? '');
  const [requirements, setRequirements] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || !name.trim() || !interpreterId) return;
    setBusy(true);
    setError('');
    try {
      const result = await request<{ id?: unknown }>('', {
        method: 'POST',
        body: JSON.stringify({ name, interpreterId, requirements }),
      });
      if (typeof result.id !== 'string' || !result.id.trim()) {
        throw new Error('Received an invalid response when creating the environment.');
      }
      onCreated(result.id);
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <RunnerDialog title="New Python environment" onClose={onClose} busy={busy}>
      <form className="sr-dialog-form" onSubmit={create}>
        <label className="sr-field">
          <span>Name</span>
          <input
            className="sr-input"
            required
            maxLength={80}
            disabled={busy}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Weather Telegram Bot"
          />
        </label>
        <label className="sr-field">
          <span>Python interpreter</span>
          <select
            className="sr-input"
            required
            disabled={busy}
            value={interpreterId}
            onChange={(event) => setInterpreterId(event.target.value)}
          >
            {interpreters.map((item) => (
              <option key={item.id} value={item.id}>
                Python {item.version} ({item.id})
              </option>
            ))}
          </select>
        </label>
        <label className="sr-field">
          <span>Requirements (optional)</span>
          <textarea
            className="sr-input sr-mono py-2!"
            rows={5}
            maxLength={32768}
            value={requirements}
            disabled={busy}
            placeholder="httpx==0.28.1"
            onChange={(event) => setRequirements(event.target.value)}
          />
        </label>
        <p className="sr-muted">One named package per line. Version constraints are supported.</p>
        {error && (
          <p className="sr-error" role="alert">
            {error}
          </p>
        )}
        <footer className="sr-dialog-actions">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!name.trim() || !interpreterId}>
            Create environment
          </Button>
        </footer>
      </form>
    </RunnerDialog>
  );
}
