'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/Dialog';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { useToast } from '@/components/ui/toast';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type {
  WahaInstanceDTO,
  WahaSession,
  WahaSessionAction,
  WahaSessionStatus,
  WahaSessionsSnapshot,
} from '@/modules/waha/types';

interface SessionsPanelProps {
  instance: WahaInstanceDTO;
  /** Optional close handler; renders a Close button in the header when provided. */
  onClose?: () => void;
}

const STATUS_VARIANTS: Record<WahaSessionStatus, BadgeVariant> = {
  WORKING: 'success',
  SCAN_QR: 'warning',
  NEEDS_PASSKEY: 'warning',
  STARTING: 'secondary',
  STOPPED: 'outline',
  FAILED: 'destructive',
  UNKNOWN: 'outline',
};

const STATUS_LABELS: Record<WahaSessionStatus, string> = {
  WORKING: 'Working',
  SCAN_QR: 'Scan QR',
  NEEDS_PASSKEY: 'Needs passkey',
  STARTING: 'Starting',
  STOPPED: 'Stopped',
  FAILED: 'Failed',
  UNKNOWN: 'Unknown',
};

export default function SessionsPanel({ instance, onClose }: SessionsPanelProps) {
  const headingId = useId();
  const { toast } = useToast();
  const [snapshot, setSnapshot] = useState<WahaSessionsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busySession, setBusySession] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [logoutSession, setLogoutSession] = useState<WahaSession | null>(null);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  // Latest-ref keeps the load effect's dependency list stable: the parent
  // passes a fresh arrow each render and re-fetching on that change would
  // loop.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    const load = async () => {
      try {
        const res = await resilientFetch(`/api/modules/waha/instances/${instance.id}/sessions`, {
          cache: 'no-store',
          timeout: 10_000,
          retries: 1,
          retryDelay: 300,
          retryOnStatuses: [502, 503, 504],
        });
        const data = await safeJson<WahaSessionsSnapshot>(res);
        if (!active) return;
        // The instance row was deleted while the panel was open: retries and
        // actions would 404 forever, so close the panel instead.
        if (res.status === 404) {
          toast({ title: 'This instance was removed', variant: 'default' });
          onCloseRef.current?.();
          return;
        }
        if (!res.ok || !data) {
          const message = data?.error ?? 'Failed to load sessions.';
          setLoadError(message);
          toast({ title: 'Failed to load sessions', variant: 'destructive' });
          return;
        }
        setSnapshot(data);
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : 'Failed to load sessions.';
        setLoadError(message);
        toast({ title: 'Failed to load sessions', variant: 'destructive' });
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [instance.id, reloadToken, toast]);

  const runAction = async (session: WahaSession, action: WahaSessionAction) => {
    setBusySession(session.name);
    try {
      const res = await resilientFetch(
        `/api/modules/waha/instances/${instance.id}/sessions/actions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session: session.name, action }),
          cache: 'no-store',
          timeout: 10_000,
        }
      );
      const data = await safeJson<{ qr?: string; error?: string }>(res);
      if (!res.ok || !data) {
        const message = data?.error ?? `Failed to ${action} the session.`;
        toast({
          title: `Failed to ${action} the session`,
          description: message,
          variant: 'destructive',
        });
        return;
      }
      if (data?.qr) {
        setQrDataUrl(data.qr);
        return;
      }
      toast({
        title: `Session ${action} accepted`,
        description: `${session.name} — the WAHA server accepted the request.`,
        variant: 'success',
      });
      setReloadToken((token) => token + 1);
    } catch (err) {
      const message = err instanceof Error ? err.message : `Failed to ${action} the session.`;
      toast({
        title: `Failed to ${action} the session`,
        description: message,
        variant: 'destructive',
      });
    } finally {
      setBusySession(null);
    }
  };

  const containerText = snapshot
    ? snapshot.container.containerFound
      ? `${snapshot.container.state ?? 'unknown'} — ${snapshot.container.status ?? 'no status reported'}`
      : 'Container not found'
    : 'Container status unavailable';

  return (
    <section aria-labelledby={headingId} aria-busy={loading} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 id={headingId} className="text-sm font-semibold text-foreground">
            Sessions — {snapshot?.instanceName ?? instance.name}
          </h3>
          <p className="text-xs text-muted-foreground">{containerText}</p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            aria-label="Refresh sessions"
            onClick={() => setReloadToken((token) => token + 1)}
          >
            Refresh
          </Button>
          {onClose && (
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close
            </Button>
          )}
        </div>
      </div>

      {snapshot && snapshot.healthy === false && (
        <div
          role="alert"
          className="rounded-lg border border-border bg-muted/50 p-3 text-sm text-muted-foreground"
        >
          {snapshot.error ?? 'The WAHA instance is unreachable.'}
        </div>
      )}

      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      )}

      {loading && (
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          Loading sessions…
        </p>
      )}

      {!loading && snapshot && snapshot.sessions.length === 0 && (
        <p className="text-sm text-muted-foreground">No WhatsApp sessions on this instance yet.</p>
      )}

      {!loading && snapshot && snapshot.sessions.length > 0 && (
        <ul aria-label="WhatsApp sessions" className="space-y-3">
          {snapshot.sessions.map((session) => (
            <li key={session.name} className="rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">{session.name}</span>
                    <Badge variant={STATUS_VARIANTS[session.status]}>
                      {STATUS_LABELS[session.status]}
                    </Badge>
                  </div>
                  {session.reason && (
                    <p className="mt-1 text-xs text-destructive">{session.reason}</p>
                  )}
                  {session.rawStatus && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Raw status: {session.rawStatus}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Start ${session.name}`}
                    loading={busySession === session.name}
                    onClick={() => void runAction(session, 'start')}
                  >
                    Start
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Stop ${session.name}`}
                    loading={busySession === session.name}
                    onClick={() => void runAction(session, 'stop')}
                  >
                    Stop
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Restart session ${session.name}`}
                    loading={busySession === session.name}
                    onClick={() => void runAction(session, 'restart')}
                  >
                    Restart
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Log out ${session.name}`}
                    loading={busySession === session.name}
                    onClick={() => setLogoutSession(session)}
                  >
                    Logout
                  </Button>
                  {(session.status === 'SCAN_QR' || session.status === 'NEEDS_PASSKEY') && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={`Show QR ${session.name}`}
                      loading={busySession === session.name}
                      onClick={() => void runAction(session, 'qr')}
                    >
                      Show QR
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={qrDataUrl !== null}
        onOpenChange={(open) => {
          if (!open) setQrDataUrl(null);
        }}
        title="Scan QR code"
        description="Open WhatsApp on your phone, go to Linked devices, and scan this code."
        size="sm"
      >
        {qrDataUrl && (
          <div className="flex flex-col items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL returned by our own API; next/image adds no value for inline base64 */}
            <img
              src={qrDataUrl}
              alt="WhatsApp QR code"
              className="h-64 w-64 rounded-lg border border-border bg-background"
            />
          </div>
        )}
      </Dialog>

      <ConfirmationModal
        isOpen={logoutSession !== null}
        title={`Log out ${logoutSession?.name ?? 'session'}`}
        message="Logging out removes the WhatsApp session and deletes the stored credentials on the WAHA server. You will need to scan a new QR code to use it again."
        confirmLabel="Log out"
        variant="danger"
        isLoading={logoutBusy}
        onConfirm={() => {
          const session = logoutSession;
          if (!session) return;
          setLogoutBusy(true);
          void runAction(session, 'logout').finally(() => {
            setLogoutBusy(false);
            setLogoutSession(null);
          });
        }}
        onCancel={() => setLogoutSession(null)}
      />
    </section>
  );
}
