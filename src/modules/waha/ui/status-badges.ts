import type { BadgeVariant } from '@/components/ui/badge';
import type { WahaDeploymentStatus } from '@/modules/waha/types';

export function deployStatusBadge(status?: WahaDeploymentStatus): {
  label: string;
  variant: BadgeVariant;
} {
  switch (status) {
    case 'pending':
      return { label: 'Pending', variant: 'secondary' };
    case 'deploying':
      return { label: 'Deploying…', variant: 'secondary' };
    case 'running':
      return { label: 'Running', variant: 'success' };
    case 'failed':
      return { label: 'Deploy failed', variant: 'destructive' };
    default:
      return { label: '—', variant: 'outline' };
  }
}
