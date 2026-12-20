export function Fields({ items }: { items: Record<string, string | number | undefined | null> }) {
  return (
    <dl className="divide-y">
      {Object.entries(items).map(([name, value]) => (
        <div key={name} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="break-all font-mono text-xs leading-5">{value ?? 'Unavailable'}</dd>
        </div>
      ))}
    </dl>
  );
}
