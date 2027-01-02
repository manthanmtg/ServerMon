'use client';

import { Activity, type LucideIcon } from 'lucide-react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

export interface MemoryStatCard {
  label: string;
  value: string;
  icon: LucideIcon;
}

interface MemoryStatusSummaryProps {
  isHighPressure: boolean;
  memoryPressure: number | undefined;
  statCards: MemoryStatCard[];
}

export function MemoryStatusSummary({
  isHighPressure,
  memoryPressure,
  statCards,
}: MemoryStatusSummaryProps) {
  return (
    <div className="flex flex-col md:flex-row gap-4">
      <motion.div
        whileHover={{ scale: 1.01 }}
        className={cn(
          'flex-1 p-4 rounded-2xl border flex items-center gap-4 transition-all',
          isHighPressure
            ? 'bg-destructive/5 border-destructive/20 text-destructive shadow-sm shadow-destructive/10'
            : 'bg-card border-border shadow-sm'
        )}
      >
        <div
          className={cn(
            'w-12 h-12 rounded-xl flex items-center justify-center',
            isHighPressure ? 'bg-destructive/10' : 'bg-primary/10'
          )}
        >
          <Activity
            className={cn('w-6 h-6', isHighPressure ? 'text-destructive' : 'text-primary')}
          />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-semibold truncate">Current Pressure</h2>
          <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
            {memoryPressure === undefined
              ? 'Pressure unavailable'
              : isHighPressure
                ? 'Critical System Load'
                : 'System Healthy'}
          </p>
        </div>
        <div className="text-right">
          <div className="text-2xl font-black tracking-tighter">
            {memoryPressure !== undefined ? memoryPressure.toFixed(1) : '--'}%
          </div>
        </div>
      </motion.div>

      <div className="flex-[2] grid grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((stat) => (
          <motion.div
            key={stat.label}
            whileHover={{ y: -2 }}
            className="p-4 rounded-2xl bg-card border border-border shadow-sm flex flex-col justify-between"
          >
            <stat.icon className="w-4 h-4 text-muted-foreground mb-3" />
            <div>
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-0.5">
                {stat.label}
              </p>
              <div className="text-sm font-bold truncate">{stat.value}</div>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
