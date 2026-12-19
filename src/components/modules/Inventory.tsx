import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';

interface InventoryProps {
  title: string;
  icon: ReactNode;
  columns: string[];
  rows: ReactNode[][];
  emptyMessage?: string;
}

export function Inventory({ title, icon, columns, rows, emptyMessage }: InventoryProps) {
  return (
    <Card className="min-w-0">
      <h3 className="flex items-center gap-2 p-4 text-sm font-semibold">
        {icon}
        {title}
        <Badge variant="secondary">{rows.length}</Badge>
      </h3>
      {rows.length === 0 ? (
        <p className="px-4 pb-5 text-sm text-muted-foreground">
          {emptyMessage ?? `No ${title.toLowerCase()} reported by this host.`}
        </p>
      ) : (
        <table aria-label={title} className="block w-full text-xs @min-[52rem]:table">
          <thead className="sr-only @min-[52rem]:not-sr-only">
            <tr className="border-y border-border bg-muted/50 text-left text-muted-foreground">
              {columns.map((column) => (
                <th key={column} scope="col" className="px-4 py-3 font-medium">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="grid gap-3 px-3 pb-3 @min-[36rem]:grid-cols-2 @min-[52rem]:table-row-group">
            {rows.map((row, index) => (
              <tr
                key={index}
                className="block min-w-0 rounded-lg border border-border px-3 py-1 @min-[52rem]:table-row @min-[52rem]:border-x-0 @min-[52rem]:border-b-0"
              >
                {row.map((value, i) => (
                  <td
                    key={columns[i]}
                    className="flex items-baseline justify-between gap-2 py-2 text-right font-medium wrap-anywhere @min-[52rem]:table-cell @min-[52rem]:px-4 @min-[52rem]:py-3 @min-[52rem]:text-left"
                  >
                    <span
                      aria-hidden="true"
                      className="shrink-0 font-normal text-muted-foreground @min-[52rem]:hidden"
                    >
                      {columns[i]}
                    </span>
                    <span className="min-w-0">{value}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
