import { KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface OrcaBrowserAccessProps {
  user: string;
  disabled: boolean;
  onPair: () => void;
}

export function OrcaBrowserAccess({ user, disabled, onPair }: OrcaBrowserAccessProps) {
  return (
    <section className="rounded-xl border bg-card p-5">
      <h2 className="font-semibold">Browser access</h2>
      <p className="my-3 text-sm leading-relaxed text-muted-foreground">
        Pair once on a trusted browser to use Orca’s projects, agents and terminals as{' '}
        <strong>{user}</strong>. Open the workspace directly on later visits.
      </p>
      <Button variant="outline" disabled={disabled} onClick={onPair}>
        <KeyRound size={16} aria-hidden="true" />
        Pair browser
      </Button>
      <p className="mt-5 border-t pt-4 text-xs leading-relaxed text-muted-foreground">
        Signing out ends ServerMon access. Manage paired devices in Settings to revoke an Orca
        pairing.
      </p>
    </section>
  );
}
