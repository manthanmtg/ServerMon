import { Eye, EyeOff, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { EnvVarRecord } from '../types';

interface EnvVarsTableProps {
  rows: EnvVarRecord[];
  canDelete: boolean;
  revealed: Set<string>;
  onToggleReveal: (recordKey: string) => void;
  onDelete?: (record: EnvVarRecord) => void;
}

const MASK = '••••••••';

export function EnvVarsTable({
  rows,
  canDelete,
  revealed,
  onToggleReveal,
  onDelete,
}: EnvVarsTableProps) {
  function displayValue(record: EnvVarRecord, isRevealed: boolean): string {
    if (record.sensitive && !isRevealed) return MASK;
    return record.value || '(empty)';
  }

  return (
    <div className="rounded-lg border border-border/60 bg-card/40 shadow-sm shadow-background/20 md:overflow-x-auto">
      <table
        aria-label="Environment variables"
        className="w-full text-left border-collapse max-md:block"
      >
        <thead className="max-md:sr-only">
          <tr className="border-b border-border/50 bg-accent/15">
            <th
              scope="col"
              className="px-4 py-3 text-[11px] font-bold text-muted-foreground uppercase"
            >
              Name
            </th>
            <th
              scope="col"
              className="px-4 py-3 text-[11px] font-bold text-muted-foreground uppercase"
            >
              Value
            </th>
            <th
              scope="col"
              className="px-4 py-3 text-[11px] font-bold text-muted-foreground uppercase"
            >
              Scope
            </th>
            <th
              scope="col"
              className="px-4 py-3 text-[11px] font-bold text-muted-foreground uppercase"
            >
              Status
            </th>
            <th
              scope="col"
              className="px-4 py-3 text-[11px] font-bold text-muted-foreground uppercase text-right"
            >
              Actions
            </th>
          </tr>
        </thead>
        <tbody className="max-md:block max-md:divide-y max-md:divide-border/40">
          {rows.map((record) => {
            const isRevealed = revealed.has(record.key);
            const showDelete = canDelete && Boolean(onDelete);
            const hasActions = record.sensitive || showDelete;
            return (
              <tr
                key={`${record.scope}-${record.key}`}
                className="group border-b border-border/40 transition-colors last:border-b-0 hover:bg-accent/10 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-2.5 max-md:border-b-0 max-md:p-3.5 max-md:[&>td]:p-0"
              >
                <td
                  className={cn(
                    'px-4 py-3 font-mono text-xs font-semibold text-foreground max-md:row-start-1 max-md:min-w-0 max-md:break-all',
                    hasActions ? 'max-md:col-start-1' : 'max-md:col-span-full'
                  )}
                >
                  {record.key}
                </td>
                <td className="px-4 py-3 max-md:col-span-full max-md:row-start-2 max-md:min-w-0">
                  <span className="block max-w-[280px] truncate rounded-md bg-background/40 px-2 py-1 font-mono text-xs text-muted-foreground transition-colors group-hover:text-foreground max-md:max-w-none max-md:whitespace-normal max-md:break-all">
                    {displayValue(record, isRevealed)}
                  </span>
                </td>
                <td className="px-4 py-3 max-md:col-start-1 max-md:row-start-3 max-md:flex max-md:items-center max-md:gap-2">
                  <span
                    aria-hidden="true"
                    className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground md:hidden"
                  >
                    Scope
                  </span>
                  <Badge variant={record.scope === 'session' ? 'secondary' : 'default'}>
                    {record.scope}
                  </Badge>
                </td>
                <td className="px-4 py-3 max-md:col-start-2 max-md:row-start-3 max-md:justify-self-end">
                  <Badge variant={record.inCurrentSession ? 'success' : 'warning'}>
                    {record.inCurrentSession ? 'current' : 'new session'}
                  </Badge>
                </td>
                <td
                  className={cn(
                    'px-4 py-3 max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end',
                    !hasActions && 'max-md:hidden'
                  )}
                >
                  <div className="flex items-center justify-end gap-1 sm:gap-2">
                    {record.sensitive && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground hover:text-foreground"
                        aria-label={`${isRevealed ? 'Hide' : 'Reveal'} ${record.key}`}
                        onClick={() => onToggleReveal(record.key)}
                      >
                        {isRevealed ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </Button>
                    )}
                    {showDelete && onDelete && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={`Delete ${record.key}`}
                        onClick={() => onDelete(record)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && (
        <div className="py-10 text-center text-sm text-muted-foreground">No variables found.</div>
      )}
    </div>
  );
}
