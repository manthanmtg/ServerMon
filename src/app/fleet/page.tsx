'use client';
import { useState, useCallback, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import ProShell from '@/components/layout/ProShell';
import { Button } from '@/components/ui/button';
import { FleetStatsBanner } from '@/modules/fleet/ui/dashboard/FleetStatsBanner';
import { NodeSearch, type NodeSearchValue } from '@/modules/fleet/ui/dashboard/NodeSearch';
import { NodeGrid } from '@/modules/fleet/ui/dashboard/NodeGrid';
import { Plus, AlertTriangle } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { HUB_SETUP_DISABLED_REASON } from '@/components/layout/navigation';

import { resilientFetch } from '@/lib/fetch-utils';

export default function FleetPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [agentInstalled, setAgentInstalled] = useState(false);
  const [filter, setFilter] = useState<NodeSearchValue>({
    search: '',
    tag: '',
    status: '',
  });

  useEffect(() => {
    async function checkSetup() {
      try {
        const res = await resilientFetch('/api/fleet/server', { timeout: 5000 });
        if (res.ok) {
          const data = await res.json();
          if (data.agentInstalled) {
            setAgentInstalled(true);
            return;
          }
          // If not enabled or no subdomain host, go to setup
          if (!data.state?.enabled || !data.state?.subdomainHost) {
            router.replace('/fleet/setup');
            return;
          }
        }
      } catch (err) {
        console.error('Failed to check fleet setup state', err);
      } finally {
        setLoading(false);
      }
    }
    checkSetup();
  }, [router]);

  const onChange = useCallback((v: NodeSearchValue) => setFilter(v), []);

  if (loading) {
    return (
      <ProShell title="Fleet" subtitle="Loading...">
        <div className="flex flex-col items-center justify-center min-h-[400px]">
          <Spinner size="lg" />
          <p className="mt-4 text-muted-foreground">Checking hub configuration...</p>
        </div>
      </ProShell>
    );
  }

  if (agentInstalled) {
    return (
      <ProShell title="Fleet" subtitle="Fleet Hub disabled on Agent host">
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-warning" />
              Hub Setup Disabled
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {HUB_SETUP_DISABLED_REASON}
          </CardContent>
        </Card>
      </ProShell>
    );
  }

  return (
    <ProShell title="Fleet" subtitle="Manage remote agents and public routes">
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1 min-w-0">
            <FleetStatsBanner />
          </div>
          <Link href="/fleet/onboarding">
            <Button className="w-full sm:w-auto">
              <Plus className="h-4 w-4 mr-1" /> Onboard agent
            </Button>
          </Link>
        </div>
        <NodeSearch onChange={onChange} />
        <NodeGrid search={filter.search} tag={filter.tag} status={filter.status} />
      </div>
    </ProShell>
  );
}
