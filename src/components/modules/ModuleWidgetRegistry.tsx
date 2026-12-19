import React from 'react';
import dynamic from 'next/dynamic';
import { Spinner } from '@/components/ui/spinner';
import { WidgetErrorBoundary } from '@/components/ui/error-boundary';

function WidgetLoader() {
  return (
    <div className="flex items-center justify-center py-12">
      <Spinner />
    </div>
  );
}

const HealthWidget = dynamic(() => import('@/modules/health/ui/HealthWidget'), {
  loading: WidgetLoader,
});

const ProcessWidget = dynamic(() => import('@/modules/processes/ui/ProcessWidget'), {
  loading: WidgetLoader,
});

const LogsWidget = dynamic(() => import('@/modules/logs/ui/LogsWidget'), {
  loading: WidgetLoader,
});

const CPUChartWidget = dynamic(() => import('@/modules/metrics/ui/CPUChartWidget'), {
  loading: WidgetLoader,
});

const MemoryChartWidget = dynamic(() => import('@/modules/metrics/ui/MemoryChartWidget'), {
  loading: WidgetLoader,
});

const DiskWidget = dynamic(() => import('@/modules/disk/ui/DiskWidget'), {
  loading: WidgetLoader,
});

const ServicesWidget = dynamic(() => import('@/modules/services/ui/ServicesWidget'), {
  loading: WidgetLoader,
});

const AIAgentsWidget = dynamic(() => import('@/modules/ai-agents/ui/AIAgentsWidget'), {
  loading: WidgetLoader,
});

const OrcaWidget = dynamic(() => import('@/modules/orca/ui/OrcaWidget'), { loading: WidgetLoader });
const LLMWidget = dynamic(() => import('@/modules/llm/ui/LLMWidget'), { loading: WidgetLoader });
const AIRunnerWidget = dynamic(() => import('@/modules/ai-runner/ui/AIRunnerWidget'), {
  loading: WidgetLoader,
});

const ScriptRunnerWidget = dynamic(() => import('@/modules/script-runner/ui/ScriptRunnerWidget'), {
  loading: WidgetLoader,
});

const PythonEnvironmentsWidget = dynamic(
  () => import('@/modules/python-environments/ui/PythonEnvironmentsWidget'),
  {
    loading: WidgetLoader,
  }
);

const NetworkWidget = dynamic(() => import('@/modules/network/ui/NetworkWidget'), {
  loading: WidgetLoader,
});

const UpdateWidget = dynamic(() => import('@/modules/updates/ui/UpdateWidget'), {
  loading: WidgetLoader,
});

const CronsWidget = dynamic(() => import('@/modules/crons/ui/CronsWidget'), {
  loading: WidgetLoader,
});

const PortsWidget = dynamic(() => import('@/modules/ports/ui/PortsWidget'), {
  loading: WidgetLoader,
});

const HardwareWidget = dynamic(() => import('@/modules/hardware/ui/HardwareWidget'), {
  loading: WidgetLoader,
});

const CertificatesWidget = dynamic(() => import('@/modules/certificates/ui/CertificatesWidget'), {
  loading: WidgetLoader,
});

const NginxWidget = dynamic(() => import('@/modules/nginx/ui/NginxWidget'), {
  loading: WidgetLoader,
});

const SecurityWidget = dynamic(() => import('@/modules/security/ui/SecurityWidget'), {
  loading: WidgetLoader,
});

const MemoryWidget = dynamic(() => import('@/modules/memory/ui/MemoryWidget'), {
  loading: WidgetLoader,
});

const UsersWidget = dynamic(() => import('@/modules/users/ui/UsersWidget'), {
  loading: WidgetLoader,
});

const EndpointsWidget = dynamic(() => import('@/modules/endpoints/ui/EndpointsWidget'), {
  loading: WidgetLoader,
});

const SelfServiceWidget = dynamic(() => import('@/modules/self-service/ui/SelfServiceWidget'), {
  loading: WidgetLoader,
});

const AppsWidget = dynamic(() => import('@/modules/apps/ui/AppsWidget'), {
  loading: WidgetLoader,
});

const DatabasesWidget = dynamic(() => import('@/modules/databases/ui/DatabasesWidget'), {
  loading: WidgetLoader,
});

const FleetWidget = dynamic(() => import('@/modules/fleet/ui/FleetWidget'), {
  loading: WidgetLoader,
});

const EnvVarsWidget = dynamic(() => import('@/modules/env-vars/ui/EnvVarsWidget'), {
  loading: WidgetLoader,
});

const FirewallWidget = dynamic(() => import('@/modules/firewall/ui/FirewallWidget'), {
  loading: WidgetLoader,
});

const widgetMap: Record<
  string,
  { component: React.ComponentType<Record<string, unknown>>; name: string }
> = {
  HealthWidget: { component: HealthWidget, name: 'System Health' },
  ProcessWidget: { component: ProcessWidget, name: 'Processes' },
  LogsWidget: { component: LogsWidget, name: 'Activity Log' },
  CPUChartWidget: { component: CPUChartWidget, name: 'CPU Chart' },
  MemoryChartWidget: { component: MemoryChartWidget, name: 'Memory Chart' },
  DiskWidget: { component: DiskWidget, name: 'Disk Usage' },
  ServicesWidget: { component: ServicesWidget, name: 'Services' },
  AIAgentsWidget: { component: AIAgentsWidget, name: 'AI Agents' },
  OrcaWidget: { component: OrcaWidget, name: 'Orca' },
  LLMWidget: { component: LLMWidget, name: 'LLM' },
  AIRunnerWidget: { component: AIRunnerWidget, name: 'AI Runner' },
  ScriptRunnerWidget: { component: ScriptRunnerWidget, name: 'Script Runner' },
  PythonEnvironmentsWidget: { component: PythonEnvironmentsWidget, name: 'Python Environments' },
  NetworkWidget: { component: NetworkWidget, name: 'Network Usage' },
  UpdateWidget: { component: UpdateWidget, name: 'System Updates' },
  CronsWidget: { component: CronsWidget, name: 'Cron Jobs' },
  PortsWidget: { component: PortsWidget, name: 'Ports' },
  HardwareWidget: { component: HardwareWidget, name: 'Hardware' },
  CertificatesWidget: { component: CertificatesWidget, name: 'Certificates' },
  NginxWidget: { component: NginxWidget, name: 'Nginx' },
  SecurityWidget: { component: SecurityWidget, name: 'Security' },
  MemoryWidget: { component: MemoryWidget, name: 'Memory Health' },
  UsersWidget: { component: UsersWidget, name: 'Users & Access' },
  EndpointsWidget: { component: EndpointsWidget, name: 'Custom Endpoints' },
  SelfServiceWidget: { component: SelfServiceWidget, name: 'Self Service' },
  AppsWidget: { component: AppsWidget, name: 'Apps' },
  DatabasesWidget: { component: DatabasesWidget, name: 'Databases' },
  FleetWidget: { component: FleetWidget, name: 'Fleet Overview' },
  EnvVarsWidget: { component: EnvVarsWidget, name: 'EnvVars' },
  FirewallWidget: { component: FirewallWidget, name: 'Firewall' },
};

export function renderWidget(componentName: string, props: Record<string, unknown> = {}) {
  const entry = widgetMap[componentName];
  if (!entry) {
    return (
      <div
        role="alert"
        className="p-4 rounded-lg border border-destructive/20 bg-destructive/5 text-destructive text-sm"
      >
        Widget &quot;{componentName}&quot; not found
      </div>
    );
  }
  const { component: Component, name } = entry;
  return (
    <WidgetErrorBoundary name={name}>
      <Component {...props} />
    </WidgetErrorBoundary>
  );
}
