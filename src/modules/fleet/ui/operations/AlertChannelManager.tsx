'use client';
import { useEffect, useState, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import {
  AlertChannelForm,
  isChannelKind,
  isSeverity,
  isWebhookMethod,
  type AlertChannelFormState,
  type Severity,
  type WebhookMethod,
} from './AlertChannelForm';
import { AlertSubscriptionsCard, type AlertSubscription } from './AlertSubscriptionsCard';

interface WebhookChannelConfig {
  url: string;
  method: WebhookMethod;
}

interface SlackChannelConfig {
  webhookUrl: string;
  channel?: string;
}

interface EmailChannelConfig {
  to: string[];
  subject?: string;
}

interface AlertChannelBase {
  _id: string;
  name: string;
  slug: string;
  enabled: boolean;
  minSeverity: Severity;
  description?: string;
  lastTriggeredAt?: string;
  lastSuccess?: boolean;
  lastError?: string;
}

type AlertChannel =
  | (AlertChannelBase & { kind: 'webhook'; config: Partial<WebhookChannelConfig> })
  | (AlertChannelBase & { kind: 'slack'; config: Partial<SlackChannelConfig> })
  | (AlertChannelBase & { kind: 'email'; config: Partial<EmailChannelConfig> });

type AlertChannelPayload = {
  name: string;
  slug: string;
  enabled: boolean;
  minSeverity: Severity;
  description?: string;
} & (
  | { kind: 'webhook'; config: WebhookChannelConfig }
  | { kind: 'slack'; config: SlackChannelConfig }
  | { kind: 'email'; config: EmailChannelConfig }
);

const INITIAL_FORM: AlertChannelFormState = {
  name: '',
  slug: '',
  kind: 'webhook',
  enabled: true,
  minSeverity: 'warn',
  description: '',
  webhookUrl: '',
  webhookMethod: 'POST',
  slackWebhookUrl: '',
  slackChannel: '',
  emailTo: '',
  emailSubject: '',
};

type Tab = 'channels' | 'subscriptions';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function extractApiError(payload: unknown, fallback: string): string {
  if (!isRecord(payload)) return fallback;
  if (typeof payload.error === 'string' && payload.error.length > 0) {
    return payload.error;
  }
  if (Array.isArray(payload.failures) && payload.failures.length > 0) {
    const first = payload.failures[0];
    if (isRecord(first) && typeof first.error === 'string' && first.error.length > 0) {
      return first.error;
    }
  }
  return fallback;
}

function parseChannelsResponse(payload: unknown): AlertChannel[] {
  if (!isRecord(payload) || !Array.isArray(payload.channels)) return [];
  const parsed: AlertChannel[] = [];

  for (const item of payload.channels) {
    if (
      !isRecord(item) ||
      typeof item._id !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.slug !== 'string' ||
      typeof item.kind !== 'string' ||
      !isChannelKind(item.kind)
    ) {
      continue;
    }

    const rawConfig = isRecord(item.config) ? item.config : {};
    const base: AlertChannelBase = {
      _id: item._id,
      name: item.name,
      slug: item.slug,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
      minSeverity:
        typeof item.minSeverity === 'string' && isSeverity(item.minSeverity)
          ? item.minSeverity
          : 'warn',
      ...(typeof item.description === 'string' ? { description: item.description } : {}),
      ...(typeof item.lastTriggeredAt === 'string'
        ? { lastTriggeredAt: item.lastTriggeredAt }
        : {}),
      ...(typeof item.lastSuccess === 'boolean' ? { lastSuccess: item.lastSuccess } : {}),
      ...(typeof item.lastError === 'string' ? { lastError: item.lastError } : {}),
    };

    if (item.kind === 'webhook') {
      parsed.push({
        ...base,
        kind: 'webhook',
        config: {
          ...(typeof rawConfig.url === 'string' ? { url: rawConfig.url } : {}),
          ...(typeof rawConfig.method === 'string' && isWebhookMethod(rawConfig.method)
            ? { method: rawConfig.method }
            : {}),
        },
      });
    } else if (item.kind === 'slack') {
      parsed.push({
        ...base,
        kind: 'slack',
        config: {
          ...(typeof rawConfig.webhookUrl === 'string' ? { webhookUrl: rawConfig.webhookUrl } : {}),
          ...(typeof rawConfig.channel === 'string' ? { channel: rawConfig.channel } : {}),
        },
      });
    } else {
      const to = Array.isArray(rawConfig.to)
        ? rawConfig.to.filter((entry): entry is string => typeof entry === 'string')
        : undefined;
      parsed.push({
        ...base,
        kind: 'email',
        config: {
          ...(to ? { to } : {}),
          ...(typeof rawConfig.subject === 'string' ? { subject: rawConfig.subject } : {}),
        },
      });
    }
  }

  return parsed;
}

function parseSubscriptionsResponse(payload: unknown): AlertSubscription[] {
  if (!isRecord(payload) || !Array.isArray(payload.subscriptions)) return [];
  const parsed: AlertSubscription[] = [];

  for (const item of payload.subscriptions) {
    if (
      !isRecord(item) ||
      typeof item._id !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.channelId !== 'string'
    ) {
      continue;
    }

    parsed.push({
      _id: item._id,
      name: item.name,
      channelId: item.channelId,
      eventKinds: Array.isArray(item.eventKinds)
        ? item.eventKinds.filter((entry): entry is string => typeof entry === 'string')
        : [],
      minSeverity:
        typeof item.minSeverity === 'string' && isSeverity(item.minSeverity)
          ? item.minSeverity
          : 'warn',
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
    });
  }

  return parsed;
}

function buildChannelPayload(form: AlertChannelFormState): AlertChannelPayload {
  const base = {
    name: form.name,
    slug: form.slug,
    enabled: form.enabled,
    minSeverity: form.minSeverity,
    description: form.description || undefined,
  };
  if (form.kind === 'webhook') {
    return {
      ...base,
      kind: 'webhook',
      config: { url: form.webhookUrl, method: form.webhookMethod },
    };
  }
  if (form.kind === 'slack') {
    return {
      ...base,
      kind: 'slack',
      config: {
        webhookUrl: form.slackWebhookUrl,
        ...(form.slackChannel ? { channel: form.slackChannel } : {}),
      },
    };
  }
  const to = form.emailTo
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    ...base,
    kind: 'email',
    config: {
      to,
      ...(form.emailSubject ? { subject: form.emailSubject } : {}),
    },
  };
}

function seedFormFromChannel(c: AlertChannel): AlertChannelFormState {
  const form: AlertChannelFormState = {
    ...INITIAL_FORM,
    id: c._id,
    name: c.name,
    slug: c.slug,
    kind: c.kind,
    enabled: c.enabled,
    minSeverity: c.minSeverity,
    description: c.description ?? '',
  };
  if (c.kind === 'webhook') {
    form.webhookUrl = c.config.url ?? '';
    form.webhookMethod = c.config.method ?? 'POST';
  } else if (c.kind === 'slack') {
    form.slackWebhookUrl = c.config.webhookUrl ?? '';
    form.slackChannel = c.config.channel ?? '';
  } else {
    form.emailTo = c.config.to ? c.config.to.join(', ') : '';
    form.emailSubject = c.config.subject ?? '';
  }
  return form;
}

export function AlertChannelManager() {
  const [tab, setTab] = useState<Tab>('channels');
  const [channels, setChannels] = useState<AlertChannel[] | null>(null);
  const [subscriptions, setSubscriptions] = useState<AlertSubscription[] | null>(null);
  const [form, setForm] = useState<AlertChannelFormState>(INITIAL_FORM);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const loadChannels = useCallback(async () => {
    try {
      const res = await fetch('/api/fleet/alerts/channels');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: unknown = await res.json();
      setChannels(parseChannelsResponse(data));
      setError(null);
    } catch (e: unknown) {
      setError(getErrorMessage(e));
    }
  }, []);

  const loadSubscriptions = useCallback(async () => {
    try {
      const res = await fetch('/api/fleet/alerts/subscriptions');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: unknown = await res.json();
      setSubscriptions(parseSubscriptionsResponse(data));
      setError(null);
    } catch (e: unknown) {
      setError(getErrorMessage(e));
    }
  }, []);

  useEffect(() => {
    loadChannels();
    loadSubscriptions();
  }, [loadChannels, loadSubscriptions]);

  const save = async () => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const body = buildChannelPayload(form);
      const url = form.id ? `/api/fleet/alerts/channels/${form.id}` : '/api/fleet/alerts/channels';
      const method = form.id ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const resp: unknown = await res.json().catch(() => null);
        throw new Error(extractApiError(resp, `HTTP ${res.status}`));
      }
      setShowForm(false);
      setForm(INITIAL_FORM);
      await loadChannels();
    } catch (e: unknown) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const edit = (c: AlertChannel) => {
    setForm(seedFormFromChannel(c));
    setShowForm(true);
    setInfo(null);
    setError(null);
  };

  const remove = async (id: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/fleet/alerts/channels/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const body: unknown = await res.json().catch(() => null);
        throw new Error(extractApiError(body, `HTTP ${res.status}`));
      }
      await loadChannels();
    } catch (e: unknown) {
      setError(getErrorMessage(e));
    }
  };

  const sendTest = async (id: string) => {
    setError(null);
    setInfo(null);
    try {
      const res = await fetch('/api/fleet/alerts/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channelId: id }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(extractApiError(body, `HTTP ${res.status}`));
      }
      const dispatched =
        isRecord(body) && typeof body.dispatched === 'number' ? body.dispatched : 0;
      setInfo(`Test alert dispatched to ${dispatched} target(s).`);
      await loadChannels();
    } catch (e: unknown) {
      setError(getErrorMessage(e));
    }
  };

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'channels', label: 'Channels' },
    { id: 'subscriptions', label: 'Subscriptions' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-border overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'px-3 py-2 text-sm border-b-2 whitespace-nowrap transition-colors',
              tab === t.id
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'channels' && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="min-w-0">Alert channels</CardTitle>
            <Button
              className="max-md:min-h-[44px]"
              onClick={() => {
                setForm(INITIAL_FORM);
                setShowForm((v) => !v);
              }}
            >
              {showForm ? 'Close' : 'New channel'}
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {error && (
              <div
                role="alert"
                className="rounded border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive"
              >
                {error}
              </div>
            )}
            {info && (
              <div
                role="status"
                className="rounded border border-success/30 bg-success/5 p-2 text-sm text-success"
              >
                {info}
              </div>
            )}
            {showForm && (
              <AlertChannelForm
                form={form}
                busy={busy}
                onChange={setForm}
                onCancel={() => setShowForm(false)}
                onSubmit={save}
              />
            )}

            {!channels && (
              <div className="flex justify-center py-6">
                <Spinner />
              </div>
            )}
            {channels && channels.length === 0 && (
              <p className="text-sm text-muted-foreground">No alert channels yet.</p>
            )}
            {channels && channels.length > 0 && (
              <div className="md:overflow-x-auto">
                <table aria-label="Alert channels" className="w-full text-sm max-md:block">
                  <caption className="sr-only">Alert channels</caption>
                  <thead className="max-md:sr-only">
                    <tr className="border-b border-border text-left text-muted-foreground">
                      <th scope="col" className="py-2 pr-2 font-medium">
                        Name
                      </th>
                      <th scope="col" className="py-2 pr-2 font-medium">
                        Slug
                      </th>
                      <th scope="col" className="py-2 pr-2 font-medium">
                        Kind
                      </th>
                      <th scope="col" className="py-2 pr-2 font-medium">
                        Enabled
                      </th>
                      <th scope="col" className="py-2 pr-2 font-medium">
                        Min severity
                      </th>
                      <th scope="col" className="py-2 pr-2 text-right font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="max-md:block max-md:divide-y max-md:divide-border/50">
                    {channels.map((c) => (
                      <tr
                        key={c._id}
                        className="border-b border-border/50 last:border-none max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-2 max-md:border-b-0 max-md:py-3 max-md:first:pt-0 max-md:last:pb-0 max-md:[&>th]:min-w-0 max-md:[&>th]:p-0 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                      >
                        <th
                          scope="row"
                          className="py-2 pr-2 text-left font-normal max-md:col-start-1 max-md:row-start-1 max-md:font-medium max-md:break-words"
                        >
                          {c.name}
                        </th>
                        <td className="py-2 pr-2 text-xs text-muted-foreground max-md:col-span-full max-md:row-start-2 max-md:break-all">
                          <span
                            aria-hidden="true"
                            className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                          >
                            Slug
                          </span>
                          {c.slug}
                        </td>
                        <td className="py-2 pr-2 max-md:col-start-1 max-md:row-start-3">
                          <span
                            aria-hidden="true"
                            className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                          >
                            Kind
                          </span>
                          <Badge variant="outline">{c.kind}</Badge>
                        </td>
                        <td className="py-2 pr-2 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
                          <Badge variant={c.enabled ? 'success' : 'secondary'}>
                            {c.enabled ? 'on' : 'off'}
                          </Badge>
                        </td>
                        <td className="py-2 pr-2 text-xs max-md:col-start-2 max-md:row-start-3 max-md:justify-self-end max-md:text-right">
                          <span
                            aria-hidden="true"
                            className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                          >
                            Min severity
                          </span>
                          {c.minSeverity}
                        </td>
                        <td className="py-2 pr-2 text-right space-x-1 max-md:col-span-full max-md:row-start-4 max-md:flex max-md:flex-wrap max-md:justify-end max-md:gap-2 max-md:space-x-0 max-md:pt-1">
                          <Button
                            variant="outline"
                            size="sm"
                            className="max-md:min-h-[44px] max-md:min-w-[44px]"
                            onClick={() => sendTest(c._id)}
                            aria-label={`Send test to ${c.name}`}
                          >
                            Send test
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="max-md:min-h-[44px] max-md:min-w-[44px]"
                            onClick={() => edit(c)}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="max-md:min-h-[44px] max-md:min-w-[44px]"
                            onClick={() => remove(c._id)}
                            aria-label={`Delete channel ${c.name}`}
                          >
                            Delete
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {tab === 'subscriptions' && (
        <AlertSubscriptionsCard subscriptions={subscriptions} error={error} />
      )}
    </div>
  );
}
