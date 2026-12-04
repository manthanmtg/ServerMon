import type { WahaSession, WahaSessionAction } from '@/modules/waha/types';

const MOCK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const mockSessions: WahaSession[] = [
  { name: 'default', status: 'WORKING', rawStatus: 'WORKING' },
  { name: 'sandbox', status: 'SCAN_QR', rawStatus: 'SCAN_QR_CODE' },
  { name: 'broken', status: 'FAILED', rawStatus: 'FAILED', reason: 'Mocked failure' },
];

export function mockWahaHealth(): { ok: boolean; status?: number } {
  return { ok: true, status: 200 };
}

export function mockWahaListSessions(): WahaSession[] {
  return mockSessions.map((session) => ({ ...session }));
}

export function mockWahaSessionAction(session: string, action: WahaSessionAction): void {
  if (session === 'missing') {
    throw new Error(`WAHA session not found: missing (${action})`);
  }
}

export function mockWahaQrImage(): Uint8Array {
  return new Uint8Array(Buffer.from(MOCK_PNG_BASE64, 'base64'));
}
