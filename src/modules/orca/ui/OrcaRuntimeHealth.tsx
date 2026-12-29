import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Snapshot } from '@/lib/orca/runtime';
import { Fields } from './Fields';

interface OrcaRuntimeHealthProps {
  state: Snapshot & { connections: number; errors: number };
  notice: string;
  onNotice: (message: string) => void;
}

export function OrcaRuntimeHealth({ state, notice, onNotice }: OrcaRuntimeHealthProps) {
  const runtime = state.runtime;
  return (
    <section className="rounded-xl border p-5">
      <h2 className="font-semibold">Runtime health</h2>
      <Fields
        items={{
          'Web client': state.http ? 'Verified' : 'Unavailable',
          WebSocket: state.rpc ? 'Ready' : 'Unavailable',
          Probe: state.latency + ' ms',
          PID: runtime?.pid,
          CPU: runtime && runtime.cpu + '%',
          Memory: runtime && runtime.memoryMiB + ' MiB',
          Architecture: state.arch,
          'Gateway connections': state.connections,
          'Proxy errors': state.errors,
        }}
      />
      <Button
        variant="outline"
        onClick={() =>
          void navigator.clipboard.writeText(JSON.stringify(state, null, 2)).then(
            () => onNotice('Copied'),
            () => onNotice('Clipboard unavailable')
          )
        }
      >
        <Copy size={15} aria-hidden="true" />
        {notice || 'Copy diagnostics'}
      </Button>
    </section>
  );
}
