/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserSessionManager } from './session-manager';

describe('browser sessions', () => {
  it('isolates sessions by administrator and closes them', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const launch = vi.fn().mockResolvedValue({ close });
    const manager = new BrowserSessionManager(launch);
    const id = await manager.start('alice');
    expect(manager.get(id, 'alice')).toBeDefined();
    expect(manager.get(id, 'bob')).toBeUndefined();
    await manager.stop(id, 'bob');
    expect(close).not.toHaveBeenCalled();
    await manager.stop(id, 'alice');
    expect(close).toHaveBeenCalledOnce();
    expect(manager.get(id, 'alice')).toBeUndefined();
  });

  it('limits concurrent sessions, including launches in progress', async () => {
    let finish!: (value: { close: () => Promise<void> }) => void;
    const launch = () =>
      new Promise<{ close: () => Promise<void> }>((resolve) => {
        finish = resolve;
      });
    const manager = new BrowserSessionManager(launch, 1);
    const first = manager.start('alice');
    await expect(manager.start('bob')).rejects.toThrow(/limit/i);
    finish({ close: async () => {} });
    await first;
  });
});

describe('browser session edge cases', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('propagates launch failures and frees the concurrency slot', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const launch = vi
      .fn()
      .mockRejectedValueOnce(new Error('chromium missing'))
      .mockResolvedValueOnce({ close });
    const manager = new BrowserSessionManager(launch, 1);
    await expect(manager.start('alice')).rejects.toThrow('chromium missing');
    expect(close).not.toHaveBeenCalled();
    const id = await manager.start('alice');
    expect(manager.get(id, 'alice')).toBeDefined();
  });

  it('treats unknown sessions and repeat stops as no-ops', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const launch = vi.fn().mockResolvedValue({ close });
    const manager = new BrowserSessionManager(launch);
    const id = await manager.start('alice');
    await manager.stop('missing', 'alice');
    expect(close).not.toHaveBeenCalled();
    expect(manager.get('missing', 'alice')).toBeUndefined();
    await manager.stop(id, 'alice');
    await manager.stop(id, 'alice');
    expect(close).toHaveBeenCalledOnce();
  });

  it('keeps every session when none are idle', async () => {
    vi.useFakeTimers();
    const close = vi.fn().mockResolvedValue(undefined);
    const launch = vi.fn().mockResolvedValue({ close });
    const manager = new BrowserSessionManager(launch);
    await manager.start('alice');
    await manager.start('bob');
    await manager.expire(60 * 60_000);
    expect(close).not.toHaveBeenCalled();
  });

  it('expires only idle sessions and keeps recently used ones', async () => {
    vi.useFakeTimers();
    const aliceClose = vi.fn().mockResolvedValue(undefined);
    const bobClose = vi.fn().mockResolvedValue(undefined);
    const closes = [aliceClose, bobClose];
    const launch = vi.fn().mockImplementation(() => {
      const close = closes.shift() ?? vi.fn().mockResolvedValue(undefined);
      return Promise.resolve({ close });
    });
    const manager = new BrowserSessionManager(launch, 3);
    const aliceId = await manager.start('alice');
    const bobId = await manager.start('bob');
    vi.advanceTimersByTime(10 * 60_000);
    manager.get(aliceId, 'alice');
    await manager.expire(5 * 60_000);
    expect(manager.get(aliceId, 'alice')).toBeDefined();
    expect(manager.get(bobId, 'bob')).toBeUndefined();
    expect(aliceClose).not.toHaveBeenCalled();
    expect(bobClose).toHaveBeenCalledOnce();
    const carolId = await manager.start('carol');
    expect(manager.get(carolId, 'carol')).toBeDefined();
  });

  it('closes every idle session even when one close fails', async () => {
    vi.useFakeTimers();
    const failingClose = vi.fn().mockRejectedValue(new Error('close failed'));
    const healthyClose = vi.fn().mockResolvedValue(undefined);
    const launch = vi
      .fn()
      .mockResolvedValueOnce({ close: failingClose })
      .mockResolvedValueOnce({ close: healthyClose });
    const manager = new BrowserSessionManager(launch);
    await manager.start('alice');
    await manager.start('bob');
    vi.advanceTimersByTime(60_000);
    await expect(manager.expire(30_000)).rejects.toThrow('close failed');
    expect(failingClose).toHaveBeenCalledOnce();
    expect(healthyClose).toHaveBeenCalledOnce();
  });
});
