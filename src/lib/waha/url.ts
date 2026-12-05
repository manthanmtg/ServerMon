import { z } from 'zod';

// WAHA base URLs must be http(s) only and must not embed credentials.
// `z.string().url()` alone would accept file://, ws://, javascript: and
// user:pass@host forms, all of which are unsafe to feed into fetch or to
// render as links. The negative lookahead rejects embedded userinfo.
export const WAHA_BASE_URL_REGEX = /^https?:\/\/(?!.*@)[^/\s]+/i;

export const wahaBaseUrlSchema = z.string().regex(WAHA_BASE_URL_REGEX).max(500);

// Loopback hosts: a managed deploy bound to a loopback address is only
// reachable from the ServerMon host itself, so the admin's browser cannot
// follow a redirect to `${base}/dashboard` — the proxy must serve it instead.
export function isLoopbackBaseUrl(base: string): boolean {
  try {
    const hostname = new URL(base).hostname.replace(/^\[|\]$/g, '');
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
  } catch {
    return false;
  }
}
