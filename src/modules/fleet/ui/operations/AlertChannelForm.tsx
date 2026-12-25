'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export type ChannelKind = 'webhook' | 'slack' | 'email';
export type Severity = 'info' | 'warn' | 'error';
export type WebhookMethod = 'POST' | 'PUT';

export interface AlertChannelFormState {
  id?: string;
  name: string;
  slug: string;
  kind: ChannelKind;
  enabled: boolean;
  minSeverity: Severity;
  description: string;
  webhookUrl: string;
  webhookMethod: WebhookMethod;
  slackWebhookUrl: string;
  slackChannel: string;
  emailTo: string;
  emailSubject: string;
}

export function isChannelKind(value: string): value is ChannelKind {
  return value === 'webhook' || value === 'slack' || value === 'email';
}

export function isSeverity(value: string): value is Severity {
  return value === 'info' || value === 'warn' || value === 'error';
}

export function isWebhookMethod(value: string): value is WebhookMethod {
  return value === 'POST' || value === 'PUT';
}

export interface AlertChannelFormProps {
  form: AlertChannelFormState;
  busy: boolean;
  onChange: (next: AlertChannelFormState) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

export function AlertChannelForm({
  form,
  busy,
  onChange,
  onCancel,
  onSubmit,
}: AlertChannelFormProps) {
  return (
    <div className="space-y-3 rounded border border-border p-3">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Input
          label="Name"
          value={form.name}
          onChange={(e) => onChange({ ...form, name: e.target.value })}
        />
        <Input
          label="Slug"
          value={form.slug}
          onChange={(e) => onChange({ ...form, slug: e.target.value })}
          placeholder="ops-webhook"
        />
        <div className="space-y-1.5">
          <label htmlFor="ac-kind" className="block text-sm font-medium text-foreground">
            Kind
          </label>
          <select
            id="ac-kind"
            value={form.kind}
            onChange={(e) => {
              if (isChannelKind(e.target.value)) {
                onChange({ ...form, kind: e.target.value });
              }
            }}
            className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="webhook">webhook</option>
            <option value="slack">slack</option>
            <option value="email">email</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="ac-severity" className="block text-sm font-medium text-foreground">
            Min severity
          </label>
          <select
            id="ac-severity"
            value={form.minSeverity}
            onChange={(e) => {
              if (isSeverity(e.target.value)) {
                onChange({
                  ...form,
                  minSeverity: e.target.value,
                });
              }
            }}
            className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="info">info</option>
            <option value="warn">warn</option>
            <option value="error">error</option>
          </select>
        </div>
        <Input
          label="Description"
          value={form.description}
          onChange={(e) => onChange({ ...form, description: e.target.value })}
        />
        <label className="flex items-center gap-2 text-sm pt-5">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => onChange({ ...form, enabled: e.target.checked })}
          />
          Enabled
        </label>
      </div>

      {form.kind === 'webhook' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="md:col-span-2">
            <Input
              label="Webhook URL"
              value={form.webhookUrl}
              onChange={(e) => onChange({ ...form, webhookUrl: e.target.value })}
              placeholder="https://example.com/hook"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="ac-method" className="block text-sm font-medium text-foreground">
              Method
            </label>
            <select
              id="ac-method"
              value={form.webhookMethod}
              onChange={(e) => {
                if (isWebhookMethod(e.target.value)) {
                  onChange({
                    ...form,
                    webhookMethod: e.target.value,
                  });
                }
              }}
              className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="POST">POST</option>
              <option value="PUT">PUT</option>
            </select>
          </div>
        </div>
      )}

      {form.kind === 'slack' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Input
            label="Slack webhook URL"
            value={form.slackWebhookUrl}
            onChange={(e) => onChange({ ...form, slackWebhookUrl: e.target.value })}
            placeholder="https://hooks.slack.com/..."
          />
          <Input
            label="Channel override (optional)"
            value={form.slackChannel}
            onChange={(e) => onChange({ ...form, slackChannel: e.target.value })}
            placeholder="#ops"
          />
        </div>
      )}

      {form.kind === 'email' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Input
            label="To (comma-separated)"
            value={form.emailTo}
            onChange={(e) => onChange({ ...form, emailTo: e.target.value })}
            placeholder="ops@example.com, alerts@example.com"
          />
          <Input
            label="Subject (optional)"
            value={form.emailSubject}
            onChange={(e) => onChange({ ...form, emailSubject: e.target.value })}
          />
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="outline" type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          onClick={onSubmit}
          disabled={busy || !form.name || !form.slug}
          loading={busy}
          type="button"
        >
          {form.id ? 'Save changes' : 'Create channel'}
        </Button>
      </div>
    </div>
  );
}
