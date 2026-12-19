import {
  Activity,
  Bell,
  Bot,
  Orbit,
  Waves,
  Boxes,
  BookOpen,
  Brain,
  Cable,
  Clock,
  Cog,
  Container,
  Cpu,
  Database,
  FolderTree,
  HardDrive,
  Globe,
  KeyRound,
  LayoutDashboard,
  MessageCircle,
  Monitor,
  Package,
  Server,
  ServerCog,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SquareTerminal,
  Terminal,
  Users as UsersIcon,
  Waypoints,
  Zap,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const HUB_SETUP_DISABLED_REASON =
  'Hub Setup is disabled because the ServerMon Agent is installed on this host. A server cannot act as both a Hub and an Agent.';

export const navGroups: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard }],
  },
  {
    label: 'Fleet',
    items: [
      { label: 'Fleet', href: '/fleet', icon: ServerCog },
      { label: 'Hub Setup', href: '/fleet/setup', icon: Cog },
      { label: 'Endpoint Runner', href: '/fleet/endpoint-runner', icon: Zap },
      { label: 'Alerts', href: '/fleet/alerts', icon: Bell },
    ],
  },
  {
    label: 'Modules',
    items: [
      { label: 'Terminal', href: '/terminal', icon: Terminal },
      { label: 'Processes', href: '/processes', icon: Monitor },
      { label: 'Audit Logs', href: '/logs', icon: Activity },
      { label: 'File Browser', href: '/file-browser', icon: FolderTree },
      { label: 'Browser', href: '/browser', icon: Globe },
      { label: 'Disk', href: '/disk', icon: HardDrive },
      { label: 'Network', href: '/network', icon: Activity },
      { label: 'Updates', href: '/updates', icon: Package },
      { label: 'Docker', href: '/docker', icon: Container },
      { label: 'Services', href: '/services', icon: Cog },
      { label: 'AI Agents', href: '/ai-agents', icon: Bot },
      ...(process.env.NEXT_PUBLIC_SERVERMON_ORCA === '1'
        ? [{ label: 'Orca', href: '/orca', icon: Waves }]
        : []),
      { label: 'LLM', href: '/llm', icon: Orbit },
      { label: 'AI Runner', href: '/ai-runner', icon: Zap },
      { label: 'Scripts', href: '/scripts', icon: SquareTerminal },
      { label: 'Python Environments', href: '/python-environments', icon: Boxes },
      { label: 'Crons', href: '/crons', icon: Clock },
      { label: 'Ports', href: '/ports', icon: Cable },
      { label: 'Hardware', href: '/hardware', icon: Cpu },
      { label: 'Certificates', href: '/certificates', icon: ShieldCheck },
      { label: 'Firewall', href: '/firewall', icon: ShieldAlert },
      { label: 'Nginx', href: '/nginx', icon: Server },
      { label: 'Security', href: '/security', icon: Shield },
      { label: 'Users & Permissions', href: '/users', icon: UsersIcon },
      { label: 'Memory', href: '/memory', icon: Brain },
      { label: 'Endpoints', href: '/endpoints', icon: Waypoints },
      { label: 'Self Service', href: '/self-service', icon: Zap },
      { label: 'Apps', href: '/apps', icon: Boxes },
      { label: 'Databases', href: '/databases', icon: Database },
      { label: 'EnvVars', href: '/env-vars', icon: KeyRound },
      { label: 'WAHA', href: '/waha', icon: MessageCircle },
    ],
  },
];

export const footerNavItems: NavItem[] = [
  { label: 'User Guide', href: '/guide', icon: BookOpen },
  { label: 'Settings', href: '/settings', icon: Settings },
];
