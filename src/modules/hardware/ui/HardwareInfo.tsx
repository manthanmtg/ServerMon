import type { ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

type HardwareInfoRowProps = {
  label: string;
  value: ReactNode;
  valueClassName?: string;
};

export function HardwareInfoRow({
  label,
  value,
  valueClassName = 'font-medium',
}: HardwareInfoRowProps) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn(valueClassName)}>{value}</span>
    </div>
  );
}

type HardwareInfoCardProps = {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  titleSize?: 'sm' | 'base';
  contentClassName?: string;
};

export function HardwareInfoCard({
  icon,
  title,
  children,
  titleSize = 'sm',
  contentClassName = 'space-y-1.5 text-xs',
}: HardwareInfoCardProps) {
  return (
    <Card className="border-border/60">
      <CardHeader className="pb-2">
        <CardTitle
          className={cn('flex items-center gap-2', titleSize === 'base' ? 'text-base' : 'text-sm')}
        >
          {icon}
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  );
}
