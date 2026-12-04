export const dynamic = 'force-dynamic';

import ProShell from '@/components/layout/ProShell';
import WahaPage from '@/modules/waha/ui/WahaPage';

export const metadata = {
  title: 'WAHA Instances | ServerMon',
};

export default function Page() {
  return (
    <ProShell title="WAHA Instances" subtitle="Manage WhatsApp HTTP API instances and sessions">
      <WahaPage />
    </ProShell>
  );
}
