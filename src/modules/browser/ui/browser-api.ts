const endpoint = '/api/modules/browser';

export type BrowserAction =
  | { action: 'navigate'; url: string }
  | { action: 'back' | 'forward' | 'reload' }
  | { action: 'click'; clickCount?: number; x: number; y: number }
  | { action: 'move'; x: number; y: number }
  | { action: 'drag'; from: { x: number; y: number }; x: number; y: number }
  | { action: 'scroll'; x: number; y: number; deltaX: number; deltaY: number }
  | { action: 'key'; key: string }
  | { action: 'text'; text: string };

type Payload =
  | { action: 'install' }
  | { action: 'start'; compact?: boolean }
  | { action: 'stop'; id: string }
  | (BrowserAction & { id: string });
type Result = {
  id?: string;
  image?: string;
  viewport?: { width: number; height: number };
  url?: string;
  error?: string;
  code?: string;
  ok?: boolean;
};

export class BrowserError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
  }
  get ended() {
    return [401, 403, 404].includes(this.status);
  }
}

async function parse(response: Response): Promise<Result> {
  const payload: unknown = await response.json().catch(() => null);
  const result =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null;
  if (!response.ok) {
    const error = typeof result?.error === 'string' ? result.error : undefined;
    const code = typeof result?.code === 'string' ? result.code : undefined;
    const message =
      response.status === 401
        ? 'Sign in again to use the browser.'
        : response.status === 403
          ? 'Browser access requires an administrator.'
          : error?.includes('Script Runner')
            ? 'Chromium could not complete the request.'
            : error;
    throw new BrowserError(message || 'Browser request failed.', response.status, code);
  }
  if (!result || typeof result !== 'object') throw new Error('Invalid browser response.');
  return result as Result;
}

export async function request(payload: Payload) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: payload.action === 'stop',
    signal: AbortSignal.timeout(
      payload.action === 'install' ? 315000 : payload.action === 'start' ? 45000 : 20000
    ),
  });
  const result = await parse(response);
  if (payload.action !== 'start' && !result.ok)
    throw new Error('Chromium did not confirm the action.');
  return result;
}

export async function getFrame(id: string, signal: AbortSignal) {
  const result = await parse(
    await fetch(`${endpoint}?id=${encodeURIComponent(id)}`, {
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    })
  );
  if (typeof result.image !== 'string' || !result.image || typeof result.url !== 'string')
    throw new Error('No browser image received.');
  return {
    image: `data:image/jpeg;base64,${result.image}`,
    viewport: result.viewport ?? { width: 1280, height: 800 },
    url: result.url === 'about:blank' ? '' : result.url,
  };
}
