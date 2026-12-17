import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { WahaSession, WahaSessionAction, WahaSessionStatus } from '@/modules/waha/types';
import {
  mockWahaHealth,
  mockWahaListSessions,
  mockWahaQrImage,
  mockWahaSessionAction,
} from './mock';

export interface WahaClientOptions {
  baseUrl: string;
  apiKey: string;
  timeout?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

// Cap for the QR PNG body buffered into memory (2 MiB).
const MAX_QR_BUFFER_BYTES = 2_000_000;

export class WahaHttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'WahaHttpError';
    this.statusCode = statusCode;
  }
}

interface WahaApiSession {
  name: string;
  status: string;
  setError?: string | null;
}

const STATUS_MAP: Record<string, WahaSessionStatus> = {
  STOPPED: 'STOPPED',
  STARTING: 'STARTING',
  SCAN_QR_CODE: 'SCAN_QR',
  PASSKEY_REQUIRED: 'NEEDS_PASSKEY',
  PASSKEY_CONFIRMATION_REQUIRED: 'NEEDS_PASSKEY',
  WORKING: 'WORKING',
  FAILED: 'FAILED',
};

export function normalizeWahaSession(session: WahaApiSession): WahaSession {
  return {
    name: session.name,
    status: STATUS_MAP[session.status] ?? 'UNKNOWN',
    rawStatus: session.status,
    reason: typeof session.setError === 'string' && session.setError ? session.setError : undefined,
  };
}

function isWahaMockMode(): boolean {
  return process.env.SERVERMON_WAHA_MOCK === '1';
}

function normalizeWahaBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function buildHeaders(apiKey: string): Record<string, string> {
  return { 'X-Api-Key': apiKey };
}

async function wahaRequestJson<T>(
  opts: WahaClientOptions,
  path: string,
  init: { method?: string; body?: unknown; allowEmpty?: boolean } = {}
): Promise<T> {
  const base = normalizeWahaBaseUrl(opts.baseUrl);
  // redirect: 'manual' — fetch only strips Authorization on cross-origin
  // redirects, so a followed redirect would re-send our X-Api-Key to any
  // redirect target. Manual redirects surface as opaqueredirect (status 0,
  // ok=false) and fall through the normal failure paths.
  const response = await resilientFetch(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...buildHeaders(opts.apiKey),
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    redirect: 'manual',
    timeout: opts.timeout ?? DEFAULT_TIMEOUT_MS,
  });
  if (!response.ok) {
    const payload = await safeJson<{ message?: string; error?: string }>(response);
    const detail = payload?.message || payload?.error || `HTTP ${response.status}`;
    throw new WahaHttpError(response.status, `WAHA ${path} failed: ${detail}`);
  }
  const data = await safeJson<T>(response);
  if (data === null) {
    // Some WAHA versions return 204/empty-200 for accepted actions (stop,
    // logout). With allowEmpty an empty 2xx body resolves as undefined instead
    // of throwing 'invalid response'; strict callers keep failing loudly.
    if (init.allowEmpty) {
      return undefined as T;
    }
    throw new WahaHttpError(response.status, `WAHA ${path} returned an invalid response`);
  }
  return data;
}

export interface WahaHealthResult {
  ok: boolean;
  status?: number;
}

export async function wahaHealth(opts: WahaClientOptions): Promise<WahaHealthResult> {
  if (isWahaMockMode()) return mockWahaHealth();
  const base = normalizeWahaBaseUrl(opts.baseUrl);
  const response = await resilientFetch(`${base}/health`, {
    headers: buildHeaders(opts.apiKey),
    redirect: 'manual',
    timeout: opts.timeout ?? DEFAULT_TIMEOUT_MS,
  });
  return { ok: response.ok, status: response.status };
}

export async function wahaListSessions(opts: WahaClientOptions): Promise<WahaSession[]> {
  if (isWahaMockMode()) return mockWahaListSessions();
  const data = await wahaRequestJson<unknown>(opts, '/api/sessions');
  if (
    !Array.isArray(data) ||
    !data.every(
      (item: unknown) =>
        item !== null &&
        typeof item === 'object' &&
        'name' in item &&
        typeof item.name === 'string' &&
        'status' in item &&
        typeof item.status === 'string'
    )
  ) {
    // 0 = non-HTTP validation failure
    throw new WahaHttpError(0, 'WAHA /api/sessions returned an invalid response');
  }
  return data.map(normalizeWahaSession);
}

export async function wahaSessionAction(
  opts: WahaClientOptions,
  session: string,
  action: Exclude<WahaSessionAction, 'qr'>
): Promise<void> {
  if (isWahaMockMode()) return mockWahaSessionAction(session, action);
  // allowEmpty: several WAHA versions answer stop/logout with 204/empty-200;
  // that is an accepted action, not an error.
  await wahaRequestJson(opts, `/api/sessions/${encodeURIComponent(session)}/${action}`, {
    method: 'POST',
    body: {},
    allowEmpty: true,
  });
}

export async function wahaQrImage(opts: WahaClientOptions, session: string): Promise<Uint8Array> {
  if (isWahaMockMode()) return mockWahaQrImage();
  const base = normalizeWahaBaseUrl(opts.baseUrl);
  const response = await resilientFetch(
    `${base}/api/${encodeURIComponent(session)}/auth/qr?format=image`,
    {
      headers: buildHeaders(opts.apiKey),
      redirect: 'manual',
      timeout: opts.timeout ?? DEFAULT_TIMEOUT_MS,
    }
  );
  if (!response.ok) {
    throw new WahaHttpError(
      response.status,
      `WAHA QR for session ${session} failed: HTTP ${response.status}`
    );
  }
  // Reject oversized responses even when Content-Length is absent or inaccurate.
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_QR_BUFFER_BYTES) {
    throw new WahaHttpError(response.status, 'WAHA QR response too large');
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_QR_BUFFER_BYTES) {
        await reader.cancel().catch(() => {});
        throw new WahaHttpError(response.status, 'WAHA QR response too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}
