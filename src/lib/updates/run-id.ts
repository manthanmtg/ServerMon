const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEGACY_NUMERIC_ID_RE = /^[0-9]{1,20}$/;

export function isValidUpdateRunId(runId: string): boolean {
  return UUID_RE.test(runId) || LEGACY_NUMERIC_ID_RE.test(runId);
}

export function normalizeUpdateRunId(
  rawId: string,
  options: { allowPrefix?: boolean } = {}
): string | null {
  const trimmed = rawId.trim();
  const stripped =
    options.allowPrefix && trimmed.startsWith('servermon_update_')
      ? trimmed.slice('servermon_update_'.length)
      : trimmed;
  if (!isValidUpdateRunId(stripped)) return null;
  return UUID_RE.test(stripped) ? stripped.toLowerCase() : stripped;
}
