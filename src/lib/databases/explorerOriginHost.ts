// Keep this helper independent of Mongo and Docker so the proxy can use it.
export function explorerOrigins() {
  try {
    const base = process.env.SERVERMON_DATABASE_EXPLORER_ORIGIN;
    const app = process.env.SERVERMON_DATABASE_APP_ORIGIN;
    if (!base?.startsWith('https://*.') || !app?.startsWith('https://')) return;
    const isolated = new URL(base);
    const hub = new URL(app);
    if (
      isolated.origin !== base ||
      hub.origin !== app ||
      !/^\*\.[a-z0-9.-]+\.[a-z]+$/.test(isolated.hostname)
    )
      return;
    const zone = isolated.hostname.slice(2);
    if (
      hub.hostname === zone ||
      hub.hostname.endsWith('.' + zone) ||
      zone.endsWith('.' + hub.hostname)
    )
      return;
    return { app, hub: hub.host, suffix: isolated.host.slice(1) };
  } catch {
    return;
  }
}
export function isolatedHost(host: string) {
  const origins = explorerOrigins();
  if (!origins || !host.endsWith(origins.suffix)) return false;
  return /^[a-f0-9]{32}$/.test(host.slice(0, -origins.suffix.length));
}
