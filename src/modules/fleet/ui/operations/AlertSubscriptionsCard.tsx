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
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="py-2 pr-2 font-medium">Name</th>
                  <th className="py-2 pr-2 font-medium">Channel</th>
                  <th className="py-2 pr-2 font-medium">Event kinds</th>
                  <th className="py-2 pr-2 font-medium">Min severity</th>
                  <th className="py-2 pr-2 font-medium">Enabled</th>
                </tr>
              </thead>
              <tbody>
                {subscriptions.map((s) => (
                  <tr key={s._id} className="border-b border-border/50 last:border-none">
                    <td className="py-2 pr-2">{s.name}</td>
                    <td className="py-2 pr-2 text-xs text-muted-foreground">{s.channelId}</td>
                    <td className="py-2 pr-2 text-xs">{s.eventKinds.join(', ')}</td>
                    <td className="py-2 pr-2 text-xs">{s.minSeverity}</td>
                    <td className="py-2 pr-2">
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
