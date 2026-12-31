import { afterEach, describe, expect, it, vi } from 'vitest';
import { appsOperationDeadlineAt, appsOperationLeaseExpiresAt } from './config';

afterEach(() => vi.useRealTimers());

describe('apps operation timing', () => {
  it('calculates lease and deadline from the supplied instant without mutating it', () => {
    const now = new Date('2026-12-31T23:59:50.000Z');

    expect(appsOperationLeaseExpiresAt(now).toISOString()).toBe('2027-01-01T00:00:20.000Z');
    expect(appsOperationDeadlineAt(now).toISOString()).toBe('2027-01-01T00:59:50.000Z');
    expect(now.toISOString()).toBe('2026-12-31T23:59:50.000Z');
  });

  it('uses the current time when no instant is supplied', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    expect(appsOperationLeaseExpiresAt().toISOString()).toBe('2026-01-01T00:00:30.000Z');
    expect(appsOperationDeadlineAt().toISOString()).toBe('2026-01-01T01:00:00.000Z');
  });
});
