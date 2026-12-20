'use client';

import {
  Workflow,
  Bot,
  GitBranch,
  BarChart3,
  HeartPulse,
  Monitor,
  Container,
  FileCode,
  Package,
  Terminal,
  Download,
  FileText,
  Server,
} from 'lucide-react';
import { memo } from 'react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { TemplateCategory, TemplateListItem } from '../../types';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Workflow,
  Bot,
  GitBranch,
  BarChart3,
  HeartPulse,
  Monitor,
  Container,
  FileCode,
  Package,
  Terminal,
  Download,
  FileText,
  Server,
};

const CATEGORY_COLORS: Record<TemplateCategory, string> = {
  service: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
  'cli-tool': 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  development: 'bg-purple-500/10 text-purple-500 border-purple-500/20',
  monitoring: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
  database: 'bg-rose-500/10 text-rose-500 border-rose-500/20',
};

const CATEGORY_LABELS: Record<TemplateCategory, string> = {
  service: 'Service',
  'cli-tool': 'CLI Tool',
  development: 'Development',
  monitoring: 'Monitoring',
  database: 'Database',
};

interface TemplateCardProps {
  template: TemplateListItem;
  onClick: (template: TemplateListItem) => void;
}

export const TemplateCard = memo(function TemplateCard({ template, onClick }: TemplateCardProps) {
  const Icon =
    template.icon && Object.hasOwn(ICON_MAP, template.icon) ? ICON_MAP[template.icon] : Package;
  const categoryColor = CATEGORY_COLORS[template.category];
  const categoryLabel = CATEGORY_LABELS[template.category];
  const recommended = template.installMethods.find((m) => m.recommended);
  const methodCount = template.installMethods.length;

  return (
    <button
      type="button"
      className={cn(
        'w-full h-full min-h-[44px] text-left rounded-xl border border-border bg-card text-card-foreground shadow-sm',
        'cursor-pointer transition-all duration-200',
        'hover:border-primary/40 hover:shadow-md hover:-translate-y-0.5',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        'group p-5'
      )}
      onClick={() => onClick(template)}
    >
      <span className="flex items-start gap-4">
        <span className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0 group-hover:bg-primary/15 transition-colors">
          <Icon className="w-5 h-5 text-primary" aria-hidden="true" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2 mb-1">
            <span className="font-semibold text-sm truncate">{template.name}</span>
            <Badge
              variant="outline"
              className={cn('text-[10px] px-1.5 py-0 shrink-0', categoryColor)}
            >
              {categoryLabel}
            </Badge>
          </span>
          <span className="block text-xs text-muted-foreground line-clamp-2 mb-3">
            {template.description}
          </span>
          <span className="flex items-center gap-2 flex-wrap">
            {recommended && (
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                {recommended.label}
              </Badge>
            )}
            {methodCount > 1 && (
              <span className="text-[10px] text-muted-foreground">
                +{methodCount - 1} more {methodCount - 1 === 1 ? 'method' : 'methods'}
              </span>
            )}
          </span>
        </span>
      </span>
    </button>
  );
});
