import ProShell from '@/components/layout/ProShell';
import DatabasesExplorerPage from '@/modules/databases/ui/DatabasesExplorerPage';
import DatabasePreview from '@/modules/databases/ui/DatabasePreview';

export default async function DatabaseExploreRoute({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ nodeId?: string | string[] }>;
}) {
  const { id } = await params;
  const { nodeId } = await searchParams;
  return (
    <ProShell title="Database Explorer" subtitle="Explore a managed database through ServerMon">
      {nodeId === undefined ? (
        <DatabasesExplorerPage databaseId={id} />
      ) : typeof nodeId === 'string' && /^(hub|[a-f0-9]{24})$/.test(nodeId) ? (
        <DatabasePreview key={nodeId + id} databaseId={id} nodeId={nodeId} />
      ) : (
        <p role="alert">Invalid database host.</p>
      )}
    </ProShell>
  );
}
