// Next route handlers and the custom server load separate module bundles.
const shared = process as NodeJS.Process & { orcaStats?: { connections: number; errors: number } };
export const counters = (shared.orcaStats ??= { connections: 0, errors: 0 });
