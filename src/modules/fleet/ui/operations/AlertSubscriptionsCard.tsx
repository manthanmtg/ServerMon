'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import type { Severity } from './AlertChannelForm';

export interface AlertSubscription {
  _id: string;
  name: string;
  channelId: string;
  eventKinds: string[];
  minSeverity: Severity;
  enabled: boolean;
}

export interface AlertSubscriptionsCardProps {
  subscriptions: AlertSubscription[] | null;
  error: string | null;
}

export function AlertSubscriptionsCard({ subscriptions, error }: AlertSubscriptionsCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Alert subscriptions</CardTitle>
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
        {!subscriptions && (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        )}
        {subscriptions && subscriptions.length === 0 && (
          <p className="text-sm text-muted-foreground">No alert subscriptions configured.</p>
        )}
        {subscriptions && subscriptions.length > 0 && (
          <div className="md:overflow-x-auto">
            <table aria-label="Alert subscriptions" className="w-full text-sm max-md:block">
              <thead className="max-md:sr-only">
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th scope="col" className="py-2 pr-2 font-medium">
                    Name
                  </th>
                  <th scope="col" className="py-2 pr-2 font-medium">
                    Channel
                  </th>
                  <th scope="col" className="py-2 pr-2 font-medium">
                    Event kinds
                  </th>
                  <th scope="col" className="py-2 pr-2 font-medium">
                    Min severity
                  </th>
                  <th scope="col" className="py-2 pr-2 font-medium">
                    Enabled
                  </th>
                </tr>
              </thead>
              <tbody className="max-md:block max-md:divide-y max-md:divide-border/50">
                {subscriptions.map((s) => (
                  <tr
                    key={s._id}
                    className="border-b border-border/50 last:border-none max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-2 max-md:border-b-0 max-md:py-3 max-md:first:pt-0 max-md:last:pb-0 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                  >
                    <td className="py-2 pr-2 max-md:col-start-1 max-md:row-start-1 max-md:font-medium max-md:break-words">
                      {s.name}
                    </td>
                    <td className="py-2 pr-2 text-xs text-muted-foreground max-md:col-span-full max-md:row-start-2 max-md:break-all">
                      <span
                        aria-hidden="true"
                        className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                      >
                        Channel
                      </span>
                      {s.channelId}
                    </td>
                    <td className="py-2 pr-2 text-xs max-md:col-span-full max-md:row-start-3 max-md:break-words">
                      <span
                        aria-hidden="true"
                        className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                      >
                        Event kinds
                      </span>
                      {s.eventKinds.join(', ')}
                    </td>
                    <td className="py-2 pr-2 text-xs max-md:col-span-full max-md:row-start-4">
                      <span
                        aria-hidden="true"
                        className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                      >
                        Min severity
                      </span>
                      {s.minSeverity}
                    </td>
                    <td className="py-2 pr-2 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
                      <Badge variant={s.enabled ? 'success' : 'secondary'}>
                        {s.enabled ? 'on' : 'off'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Subscriptions are managed via the API. Full subscription editor arrives in a later wave.
        </p>
      </CardContent>
    </Card>
  );
}
