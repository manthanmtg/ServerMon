'use client';
import ProShell from '@/components/layout/ProShell';
import BrowserPage from '@/modules/browser/ui/BrowserPage';

export default function Page() {
  return (
    <ProShell title="Browser" subtitle="Browse from your server">
      <BrowserPage />
    </ProShell>
  );
}
