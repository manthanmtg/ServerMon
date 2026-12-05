import { z } from 'zod';

// WAHA base URLs must be http(s) only and must not embed credentials.
// `z.string().url()` alone would accept file://, ws://, javascript: and
// user:pass@host forms, all of which are unsafe to feed into fetch or to
// render as links. The negative lookahead rejects embedded userinfo.
export const WAHA_BASE_URL_REGEX = /^https?:\/\/(?!.*@)[^/\s]+/i;

export const wahaBaseUrlSchema = z.string().regex(WAHA_BASE_URL_REGEX).max(500);
