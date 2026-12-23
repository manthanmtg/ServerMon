import { Button } from '@/components/ui/button';
import type { history } from '@/lib/orca/jobs';

interface OrcaServiceActivityProps {
  managed: boolean;
  busy: boolean;
  logs: string[] | undefined;
  operations: Awaited<ReturnType<typeof history>>;
  onReadLogs: () => void;
}

export function OrcaServiceActivity({
  managed,
  busy,
  logs,
  operations,
  onReadLogs,
}: OrcaServiceActivityProps) {
  return (
    <section className="rounded-xl border p-5">
      <h2 className="font-semibold">Service activity</h2>
      {managed && (
        <div className="mt-3 space-y-2">
          <Button variant="outline" disabled={busy} onClick={onReadLogs}>
            Read service logs
          </Button>
          {logs && (
            <pre className="whitespace-pre-wrap text-xs">
              {logs.join('\n') || 'No recent lifecycle messages.'}
            </pre>
          )}
        </div>
      )}
      {!operations.length && (
        <p className="mt-4 text-sm text-muted-foreground">No managed operations yet.</p>
      )}
      {operations.map((operation) => (
        <div key={operation.id} className="border-b py-3 text-sm">
          <time className="text-xs text-muted-foreground">
            {new Date(operation.time).toLocaleString()}
          </time>
          <p>
            {operation.action} · {operation.result ?? operation.stage}
          </p>
        </div>
      ))}
    </section>
  );
}
