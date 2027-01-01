import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { ReconcileReport } from '@/lib/fleet/reconcile';
import type { deriveNodeTransition } from '@/lib/fleet/status';

interface NodeRebootBannerProps {
  transition: NonNullable<ReturnType<typeof deriveNodeTransition>>;
  reconcileReport: ReconcileReport | null;
  reconcileBusy: boolean;
  runReconcile: () => void;
}

export function NodeRebootBanner({
  transition,
  reconcileReport,
  reconcileBusy,
  runReconcile,
}: NodeRebootBannerProps) {
  return (
    <Card data-testid="reboot-banner" className="border-primary/40 bg-primary/5">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex items-center gap-2 text-sm">
          <span className="inline-block h-2 w-2 rounded-full bg-primary animate-pulse" />
          <span className="font-medium">Recent reboot detected</span>
          <Badge variant="outline">{transition.replace('_', ' ')}</Badge>
        </div>
        <Button variant="outline" size="sm" disabled={reconcileBusy} onClick={runReconcile}>
          {reconcileBusy ? 'Running…' : 'Run reconcile'}
        </Button>
      </CardContent>
      {reconcileReport && (
        <CardContent className="pt-0 text-xs">
          <div className="mb-1 font-medium">
            {reconcileReport.healthy ? 'All checks healthy' : 'Issues found:'}
          </div>
          {reconcileReport.gaps.length === 0 ? (
            <div className="text-muted-foreground">No gaps reported.</div>
          ) : (
            <ul className="space-y-1">
              {reconcileReport.gaps.map((g) => (
                <li key={g.id} className="flex gap-2">
                  <Badge
                    variant="outline"
                    className={
                      g.severity === 'error'
                        ? 'border-destructive/50 text-destructive'
                        : g.severity === 'warn'
                          ? 'border-amber-500/50 text-amber-600'
                          : ''
                    }
                  >
                    {g.severity}
                  </Badge>
                  <span>
                    <span className="font-medium">{g.label}</span>
                    {g.detail && <span className="text-muted-foreground"> — {g.detail}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      )}
    </Card>
  );
}
