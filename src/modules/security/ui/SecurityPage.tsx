'use client';

import { useMemo } from 'react';
import { Ban, Lock, Shield, User } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PageSkeleton } from '@/components/ui/skeleton';
import type { SecuritySnapshot } from '../types';
import { SecurityChecksByCategory } from './SecurityChecksByCategory';
import { SecurityScoreOverview } from './SecurityScoreOverview';
import { useSharedJsonPollingQuery } from '@/lib/polling/useSharedJsonPollingQuery';

export default function SecurityPage() {
  const {
    data: snapshot,
    loading,
    error,
    refresh,
  } = useSharedJsonPollingQuery<SecuritySnapshot>({
    key: 'security:checks',
    url: '/api/modules/security',
    intervalMs: 30_000,
    staleTimeMs: 0,
  });

  const checksByCategory = useMemo(() => {
    const grouped = new Map<string, SecuritySnapshot['checks']>();

    for (const check of snapshot?.checks ?? []) {
      const existing = grouped.get(check.category);
      if (existing) {
        existing.push(check);
      } else {
        grouped.set(check.category, [check]);
      }
    }

    return grouped;
  }, [snapshot?.checks]);

  if (loading && !snapshot) {
    return <PageSkeleton statCards={3} />;
  }

  if (!snapshot) {
    return (
      <div className="space-y-4">
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="flex items-center justify-between gap-3 py-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-destructive">Security status unavailable</p>
              <p className="text-sm text-muted-foreground">
                Unable to load security status. Please retry.
              </p>
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => void refresh()}
              className="shrink-0"
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SecurityScoreOverview
        score={snapshot.score}
        source={snapshot.source}
        summary={snapshot.summary}
        firewallRulesCount={snapshot.firewall.rulesCount}
      />

      <SecurityChecksByCategory
        checksByCategory={checksByCategory}
        error={error?.message ?? null}
        onRefresh={() => void refresh()}
      />

      {/* Fail2Ban */}
      {snapshot.fail2ban.available && (
        <Card className="border-border/60">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-base">
                <Ban className="w-4 h-4 text-primary" />
                Fail2Ban
              </CardTitle>
              <Badge
                variant={snapshot.fail2ban.running ? 'success' : 'destructive'}
                className="text-[10px]"
              >
                {snapshot.fail2ban.running ? 'Running' : 'Stopped'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            {snapshot.fail2ban.jails.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">No jails configured</p>
            ) : (
              <div className="space-y-3">
                {snapshot.fail2ban.jails.map((jail) => (
                  <div key={jail.name} className="p-3 rounded-lg border border-border/60 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 break-all text-sm font-medium">{jail.name}</span>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={jail.currentlyBanned > 0 ? 'warning' : 'secondary'}
                          className="text-[10px]"
                        >
                          {jail.currentlyBanned} banned
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {jail.totalBanned} total
                        </span>
                      </div>
                    </div>
                    {jail.bannedIps.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {jail.bannedIps.map((ip) => (
                          <Badge key={ip} variant="destructive" className="text-[10px] font-mono">
                            {ip}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* SSH Configuration */}
      {snapshot.ssh && (
        <Card className="border-border/60">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Lock className="w-4 h-4 text-primary" />
              SSH Configuration
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {Object.entries({
                'Root Login': snapshot.ssh.permitRootLogin,
                'Password Auth': snapshot.ssh.passwordAuthentication,
                Port: snapshot.ssh.port,
                'Max Auth Tries': snapshot.ssh.maxAuthTries,
                'Pubkey Auth': snapshot.ssh.pubkeyAuthentication,
                'X11 Forwarding': snapshot.ssh.x11Forwarding,
              }).map(([key, value]) => (
                <div
                  key={key}
                  className="flex items-center justify-between p-2 rounded bg-secondary/50"
                >
                  <span className="text-muted-foreground">{key}</span>
                  <Badge
                    variant={
                      (key === 'Root Login' && value === 'no') ||
                      (key === 'Password Auth' && value === 'no') ||
                      (key === 'Pubkey Auth' && value === 'yes') ||
                      (key === 'X11 Forwarding' && value === 'no')
                        ? 'success'
                        : 'secondary'
                    }
                    className="text-[10px] font-mono"
                  >
                    {value}
                  </Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Recent Logins */}
      {snapshot.recentLogins.length > 0 && (
        <Card className="border-border/60">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <User className="w-4 h-4 text-primary" />
              Recent Logins
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="md:overflow-x-auto">
              <table aria-label="Recent logins" className="w-full text-xs max-md:block">
                <thead className="max-md:sr-only">
                  <tr className="border-b border-border bg-secondary/50">
                    <th
                      scope="col"
                      className="text-left font-medium text-muted-foreground px-4 py-2.5"
                    >
                      Status
                    </th>
                    <th
                      scope="col"
                      className="text-left font-medium text-muted-foreground px-4 py-2.5"
                    >
                      User
                    </th>
                    <th
                      scope="col"
                      className="text-left font-medium text-muted-foreground px-4 py-2.5"
                    >
                      IP Address
                    </th>
                    <th
                      scope="col"
                      className="text-left font-medium text-muted-foreground px-4 py-2.5"
                    >
                      Time
                    </th>
                  </tr>
                </thead>
                <tbody className="max-md:block max-md:divide-y max-md:divide-border/50">
                  {snapshot.recentLogins.map((login, i) => (
                    <tr
                      key={i}
                      className="border-b border-border/50 hover:bg-accent/30 transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-3 max-md:gap-y-2 max-md:border-b-0 max-md:p-3.5 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                    >
                      <td className="px-4 py-2.5 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
                        {login.success ? (
                          <Badge variant="success" className="text-[10px]">
                            Success
                          </Badge>
                        ) : (
                          <Badge variant="destructive" className="text-[10px]">
                            Failed
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-medium max-md:col-start-1 max-md:row-start-1 max-md:text-sm max-md:break-all">
                        {login.user}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-muted-foreground max-md:col-start-1 max-md:row-start-2 max-md:break-all">
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          IP Address
                        </span>
                        {login.ip || '-'}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground max-md:col-start-2 max-md:row-start-2 max-md:text-right">
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          Time
                        </span>
                        {login.timestamp}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pending Updates */}
      {snapshot.pendingUpdates.length > 0 && (
        <Card className="border-border/60">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Shield className="w-4 h-4 text-primary" />
              Pending Updates ({snapshot.pendingUpdates.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="md:overflow-x-auto">
              <table aria-label="Pending updates" className="w-full text-xs max-md:block">
                <thead className="max-md:sr-only">
                  <tr className="border-b border-border bg-secondary/50">
                    <th
                      scope="col"
                      className="text-left font-medium text-muted-foreground px-4 py-2.5"
                    >
                      Package
                    </th>
                    <th
                      scope="col"
                      className="text-left font-medium text-muted-foreground px-4 py-2.5"
                    >
                      Current
                    </th>
                    <th
                      scope="col"
                      className="text-left font-medium text-muted-foreground px-4 py-2.5"
                    >
                      Available
                    </th>
                    <th
                      scope="col"
                      className="text-left font-medium text-muted-foreground px-4 py-2.5"
                    >
                      Type
                    </th>
                  </tr>
                </thead>
                <tbody className="max-md:block max-md:divide-y max-md:divide-border/50">
                  {snapshot.pendingUpdates.map((update, i) => (
                    <tr
                      key={i}
                      className="border-b border-border/50 hover:bg-accent/30 transition-colors max-md:grid max-md:grid-cols-2 max-md:items-start max-md:gap-x-3 max-md:gap-y-2 max-md:border-b-0 max-md:p-3.5 max-md:[&>td]:min-w-0 max-md:[&>td]:p-0"
                    >
                      <td className="px-4 py-2.5 font-medium max-md:col-start-1 max-md:row-start-1 max-md:text-sm max-md:break-all">
                        {update.package}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-muted-foreground max-md:col-start-1 max-md:row-start-2 max-md:break-all">
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          Current
                        </span>
                        {update.currentVersion || '-'}
                      </td>
                      <td className="px-4 py-2.5 font-mono max-md:col-start-2 max-md:row-start-2 max-md:text-right max-md:break-all">
                        <span
                          aria-hidden="true"
                          className="mb-0.5 block font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:hidden"
                        >
                          Available
                        </span>
                        {update.newVersion || '-'}
                      </td>
                      <td className="px-4 py-2.5 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end">
                        <Badge
                          variant={update.isSecurity ? 'destructive' : 'secondary'}
                          className="text-[10px]"
                        >
                          {update.isSecurity ? 'Security' : 'Regular'}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
