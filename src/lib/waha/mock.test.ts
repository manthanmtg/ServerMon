/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import {
  mockWahaHealth,
  mockWahaListSessions,
  mockWahaQrImage,
  mockWahaSessionAction,
} from './mock';
import type { WahaSessionAction } from '@/modules/waha/types';

describe('mockWahaSessionAction', () => {
  it('throws for the missing session', () => {
    expect(() => mockWahaSessionAction('missing', 'start')).toThrow(/not found/);
  });

  it('resolves for every other session', () => {
    const actions: WahaSessionAction[] = ['start', 'stop', 'restart', 'logout'];
    for (const action of actions) {
      expect(() => mockWahaSessionAction('default', action)).not.toThrow();
      expect(() => mockWahaSessionAction('sandbox', action)).not.toThrow();
    }
  });
});

describe('mockWahaListSessions', () => {
  it('returns defensive copies: mutating the result never changes the next call', () => {
    const first = mockWahaListSessions();
    expect(first.length).toBeGreaterThan(0);
    first.push({ name: 'injected', status: 'FAILED', rawStatus: 'FAILED' });
    first[0].name = 'mutated';

    const second = mockWahaListSessions();
    expect(second).toHaveLength(first.length - 1);
    expect(second[0].name).not.toBe('mutated');
    expect(second.find((session) => session.name === 'injected')).toBeUndefined();
  });

  it('copies session objects so nested-free objects cannot be shared', () => {
    const [a, b] = [mockWahaListSessions()[0], mockWahaListSessions()[0]];
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
  });
});

describe('mockWahaQrImage', () => {
  it('returns a non-empty Uint8Array of PNG bytes', () => {
    const bytes = mockWahaQrImage();
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBeGreaterThan(0);
    // PNG magic number.
    expect(Array.from(bytes.slice(0, 4))).toEqual([137, 80, 78, 71]);
  });
});

describe('mockWahaHealth', () => {
  it('reports healthy', () => {
    expect(mockWahaHealth()).toEqual({ ok: true, status: 200 });
  });
});
