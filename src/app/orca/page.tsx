import { notFound } from 'next/navigation';
import ProShell from '@/components/layout/ProShell';
import OrcaPage from '@/modules/orca/ui/OrcaPage';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Orca | ServerMon' };
export default function Page() {
  if (process.env.NEXT_PUBLIC_SERVERMON_ORCA !== '1') notFound();
  return (
    <ProShell title="Orca" subtitle="Local development workspace">
      <OrcaPage />
    </ProShell>
  );
}
