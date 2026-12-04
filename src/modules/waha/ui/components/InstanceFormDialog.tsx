'use client';

import { useEffect, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { WahaInstanceDTO } from '@/modules/waha/types';

export interface InstanceFormValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  notes: string;
  containerName: string;
}

interface InstanceFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (values: InstanceFormValues, instance: WahaInstanceDTO | null) => Promise<void>;
  instance?: WahaInstanceDTO | null;
  /** Seed for the name field in create mode (e.g. from the wizard connect handoff). */
  initialName?: string;
}

const emptyValues: InstanceFormValues = {
  name: '',
  baseUrl: '',
  apiKey: '',
  notes: '',
  containerName: '',
};

export default function InstanceFormDialog({
  open,
  onOpenChange,
  onSave,
  instance,
  initialName,
}: InstanceFormDialogProps) {
  const [values, setValues] = useState<InstanceFormValues>(emptyValues);
  const [errors, setErrors] = useState<Partial<Record<keyof InstanceFormValues, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setSubmitError(null);
    setValues(
      instance
        ? {
            name: instance.name,
            baseUrl: instance.baseUrl,
            apiKey: '',
            notes: instance.notes ?? '',
            containerName: instance.containerName ?? '',
          }
        : { ...emptyValues, name: initialName ?? '' }
    );
  }, [open, instance, initialName]);

  const set = (key: keyof InstanceFormValues) => (value: string) => {
    setSubmitError(null);
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const validate = (): boolean => {
    const next: Partial<Record<keyof InstanceFormValues, string>> = {};
    if (!values.name.trim()) next.name = 'Name is required';
    if (!values.baseUrl.trim()) next.baseUrl = 'Base URL is required';
    else {
      try {
        new URL(values.baseUrl);
      } catch {
        next.baseUrl = 'Enter a valid URL (including http://)';
      }
    }
    if (!instance && !values.apiKey.trim()) next.apiKey = 'API key is required';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async () => {
    if (busy) return;
    if (!validate()) return;
    setBusy(true);
    try {
      await onSave(
        {
          name: values.name.trim(),
          baseUrl: values.baseUrl.trim(),
          apiKey: values.apiKey.trim(),
          notes: values.notes.trim(),
          containerName: values.containerName.trim(),
        },
        instance ?? null
      );
      setSubmitError(null);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save the instance.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={instance ? `Edit ${instance.name}` : 'Connect existing instance'}
      description="Point ServerMon at a running WAHA server using its base URL and API key."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Input
          label="Name"
          value={values.name}
          onChange={(event) => set('name')(event.target.value)}
          error={errors.name}
        />
        <Input
          label="Base URL"
          placeholder="http://127.0.0.1:3000"
          value={values.baseUrl}
          onChange={(event) => set('baseUrl')(event.target.value)}
          error={errors.baseUrl}
        />
        <Input
          label="API key"
          type="password"
          placeholder={instance ? 'Leave unchanged to keep the current key' : 'WAHA X-Api-Key'}
          value={values.apiKey}
          onChange={(event) => set('apiKey')(event.target.value)}
          error={errors.apiKey}
        />
        <Input
          label="Docker container (optional)"
          placeholder="servermon-waha-primary"
          value={values.containerName}
          onChange={(event) => set('containerName')(event.target.value)}
        />
        <Input
          label="Notes (optional)"
          value={values.notes}
          onChange={(event) => set('notes')(event.target.value)}
        />
        {submitError && (
          <p role="alert" className="text-sm text-destructive">
            {submitError}
          </p>
        )}
      </div>
    </Dialog>
  );
}
