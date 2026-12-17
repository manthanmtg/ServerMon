'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import ProShell from '@/components/layout/ProShell';
import DatabasesPage from '@/modules/databases/ui/DatabasesPage';

function TargetedDatabases() {
  const nodeId = useSearchParams()?.get('nodeId');
  const target =
    !nodeId || nodeId === 'all' ? 'all' : /^[a-f0-9]{24}$/.test(nodeId) ? nodeId : 'hub';
  return <DatabasesPage key={target} initialTarget={target} />;
}

export default function DatabasesRoute() {
  return (
    <ProShell title="Databases" subtitle="Deploy and operate Docker-based databases">
      <Suspense fallback={<p>Loading database host…</p>}>
        <TargetedDatabases />
      </Suspense>
    </ProShell>
  );
}
