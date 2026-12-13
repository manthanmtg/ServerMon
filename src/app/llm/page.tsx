import ProShell from '@/components/layout/ProShell';
import LLMPage from '@/modules/llm/ui/LLMPage';
export const metadata = { title: 'LLM | ServerMon' };
export const dynamic = 'force-dynamic';
export default function Page() {
  return (
    <ProShell title="LLM" subtitle="Local models and inference endpoints">
      <LLMPage />
    </ProShell>
  );
}
