import { memo, useCallback, useMemo, useState, type ChangeEvent } from 'react';
import { Search, Shield } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { NetworkConnection } from '../../types';

const PAGE_SIZE = 50;

export const Connections = memo(function Connections({
  connections,
}: {
  connections: NetworkConnection[];
}) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const conn of connections) result.set(conn.state, (result.get(conn.state) ?? 0) + 1);
    return result;
  }, [connections]);
  const stateOptions = useMemo(() => [...counts].sort(([a], [b]) => a.localeCompare(b)), [counts]);
  const searchableConnections = useMemo(
    () =>
      connections.map((connection) => ({
        connection,
        fields: [
          connection.process,
          connection.protocol,
          `${connection.localAddress}:${connection.localPort}`,
          `${connection.peerAddress}:${connection.peerPort}`,
        ].map((value) => value.toLowerCase()),
      })),
    [connections]
  );
  const search = useMemo(() => query.trim().toLowerCase(), [query]);
  const matches = useMemo(
    () =>
      searchableConnections
        .filter(
          ({ connection, fields }) =>
            (!state || connection.state === state) &&
            (!search || fields.some((value) => value.includes(search)))
        )
        .map(({ connection }) => connection),
    [searchableConnections, state, search]
  );
  const visibleConnections = useMemo(() => matches.slice(0, limit), [matches, limit]);
  const handleStateChange = useCallback((event: ChangeEvent<HTMLSelectElement>) => {
    setState(event.target.value);
    setLimit(PAGE_SIZE);
  }, []);
  const handleQueryChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setQuery(event.target.value);
    setLimit(PAGE_SIZE);
  }, []);
  const handleShowMore = useCallback(() => {
    setLimit((current) => current + PAGE_SIZE);
  }, []);
  return (
    <section className="min-w-0 rounded-xl border border-border bg-card p-4 text-card-foreground">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">
          Active connections{' '}
          <span className="ml-1 text-sm font-normal text-muted-foreground">
            {connections.length}
          </span>
        </h2>
        <div className="flex flex-wrap items-center gap-2 @max-[42rem]:w-full">
          <select
            aria-label="Connection state"
            value={state}
            onChange={handleStateChange}
            className="h-11 max-w-full rounded-lg border border-border bg-background px-2 text-sm @max-[30rem]:w-full"
          >
            <option value="">All states</option>
            {state && !counts.has(state) && <option value={state}>{state} (0)</option>}
            {stateOptions.map(([key, count]) => (
              <option key={key} value={key}>
                {key} ({count})
              </option>
            ))}
          </select>
          <label className="flex h-11 w-64 max-w-full items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-primary @max-[30rem]:w-full">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              type="search"
              aria-label="Search connections"
              placeholder="Process, address or port"
              value={query}
              onChange={handleQueryChange}
              className="w-full min-w-0 bg-transparent text-sm outline-none"
            />
          </label>
        </div>
      </div>
      <div className="max-h-[32rem] overflow-auto">
        <table aria-label="Active connections" className="max-lg:block w-full text-sm">
          <thead className="max-lg:sr-only text-left text-xs font-medium text-muted-foreground">
            <tr>
              <th className="pb-3 pr-4">Proto</th>
              <th className="pb-3 pr-4">Local Address</th>
              <th className="pb-3 pr-4">Peer Address</th>
              <th className="pb-3 pr-4">State</th>
              <th className="pb-3">Process</th>
            </tr>
          </thead>
          <tbody className="max-lg:block divide-y divide-border/40">
            {visibleConnections.map((conn, idx) => (
              <tr
                key={`${conn.localAddress}-${conn.localPort}-${idx}`}
                className="hover:bg-muted/30 transition-colors max-lg:grid max-lg:grid-cols-[1fr_auto] max-lg:gap-2 max-lg:py-3 max-lg:wrap-anywhere max-lg:[&>td]:p-0"
              >
                <td className="py-2.5 pr-4">
                  <Badge variant="outline" className="text-[10px] uppercase font-bold">
                    {conn.protocol}
                  </Badge>
                </td>
                <td className="max-lg:col-span-full py-2.5 pr-4 font-mono text-xs">
                  <span
                    aria-hidden="true"
                    className="inline-block w-12 text-muted-foreground lg:hidden"
                  >
                    Local
                  </span>
                  {conn.localAddress}:{conn.localPort}
                </td>
                <td className="max-lg:col-span-full py-2.5 pr-4 font-mono text-xs">
                  <span
                    aria-hidden="true"
                    className="inline-block w-12 text-muted-foreground lg:hidden"
                  >
                    Peer
                  </span>
                  {conn.peerAddress}:{conn.peerPort}
                </td>
                <td className="py-2.5 pr-4 max-lg:row-start-1 max-lg:col-start-2 max-lg:text-right">
                  <span
                    className={cn(
                      'text-xs font-medium',
                      conn.state === 'ESTABLISHED'
                        ? 'text-success'
                        : conn.state === 'LISTEN'
                          ? 'text-primary'
                          : 'text-muted-foreground'
                    )}
                  >
                    {conn.state}
                  </span>
                </td>
                <td className="py-2.5 font-medium max-lg:col-span-full lg:max-w-[150px] wrap-anywhere">
                  <div className="flex items-center gap-2">
                    <Shield className="h-3 w-3 text-muted-foreground" />
                    <span>{conn.process}</span>
                  </div>
                </td>
              </tr>
            ))}
            {visibleConnections.length === 0 && (
              <tr>
                <td colSpan={5} className="py-3 text-sm text-muted-foreground">
                  {connections.length ? 'No matching connections' : 'No active connections'}
                </td>
              </tr>
            )}
            {matches.length > visibleConnections.length && (
              <tr>
                <td colSpan={5} className="py-3 text-center text-xs text-muted-foreground italic">
                  <button
                    type="button"
                    className="min-h-11 text-primary hover:underline"
                    onClick={handleShowMore}
                  >
                    Show more ({visibleConnections.length} of {matches.length})
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
});
