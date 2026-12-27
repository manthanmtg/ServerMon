const SERVICE_NAME_PATTERN = /^[a-zA-Z0-9_][a-zA-Z0-9_.:@\\-]{0,247}$/;

/**
 * Validates a systemd service unit name (without the trailing `.service` suffix).
 * Rejects leading dashes, glob characters, path separators, traversal sequences,
 * whitespace, and names longer than the systemd 256-byte limit including `.service`.
 */
export function isValidServiceName(serviceName: string): boolean {
  return SERVICE_NAME_PATTERN.test(serviceName) && !serviceName.includes('..');
}

/**
 * Safely parses and clamps the requested journalctl line count into [1, 500].
 */
export function clampServiceLogLines(rawLines: string | null, fallback = 50): number {
  if (rawLines === null || rawLines.trim() === '') return fallback;
  const parsed = Number(rawLines);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(Math.floor(parsed), 500);
}
