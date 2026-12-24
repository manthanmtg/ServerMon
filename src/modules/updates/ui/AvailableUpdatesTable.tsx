'use client';

import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { PackageUpdate } from '../types';

export function AvailableUpdatesTable({
  updates,
  hasOtherManagers,
}: {
  updates: PackageUpdate[];
  hasOtherManagers: boolean;
}) {
  const [query, setQuery] = useState('');
  const search = query.trim().toLowerCase();
  const rows = useMemo(
    () =>
      updates.filter(
        (update) =>
          !search ||
          [update.name, update.manager, update.repository, update.category, update.severity].some(
            (value) => value?.toLowerCase().includes(search)
          )
      ),
    [updates, search]
  );
  return (
    <div className="border-t border-border">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <p className="text-sm text-muted-foreground">
          {hasOtherManagers ? 'Install non-APT packages separately.' : 'System packages'}
        </p>
        <label className="flex h-11 w-full items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-primary @min-[36rem]:w-64">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="search"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            aria-label="Search packages"
            placeholder="Search packages"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      {rows.length === 0 ? (
        <p className="p-4 text-center text-sm text-muted-foreground">No matching packages</p>
      ) : (
        <div className="max-h-[30rem] overflow-auto">
          <table
            aria-label="Available updates"
            className="w-full text-left text-sm wrap-anywhere @max-[44rem]:block"
          >
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground @max-[44rem]:sr-only">
              <tr>
                {['Package', 'Installed', 'Available', 'Manager', 'Severity'].map((label) => (
                  <th key={label} scope="col" className="px-4 py-2.5 font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border @max-[44rem]:block">
              {rows.map((update) => (
                <tr
                  key={`${update.manager}-${update.repository}-${update.name}`}
                  className="hover:bg-muted/30 @max-[44rem]:grid @max-[44rem]:grid-cols-[minmax(0,1fr)_auto] @max-[44rem]:gap-2 @max-[44rem]:p-4 @min-[44rem]:[&>td]:px-4 @min-[44rem]:[&>td]:py-3"
                >
                  <td>
                    <p className="font-medium">{update.name}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className="@min-[44rem]:hidden">{update.manager} · </span>
                      {update.repository}
                    </p>
                  </td>
                  <td className="font-mono text-xs text-muted-foreground @max-[44rem]:col-span-full">
                    <span className="inline-block w-20 font-sans @min-[44rem]:hidden">
                      Installed
                    </span>
                    {update.currentVersion}
                  </td>
                  <td className="font-mono text-xs @max-[44rem]:col-span-full">
                    <span className="inline-block w-20 font-sans @min-[44rem]:hidden">
                      Available
                    </span>
                    {update.newVersion}
                  </td>
                  <td className="text-xs uppercase @max-[44rem]:hidden">{update.manager}</td>
                  <td className="@max-[44rem]:col-start-2 @max-[44rem]:row-start-1">
                    <Badge
                      className="capitalize"
                      variant={
                        update.severity === 'critical' || update.severity === 'high'
                          ? 'destructive'
                          : update.severity === 'medium'
                            ? 'warning'
                            : 'outline'
                      }
                    >
                      {update.severity}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
