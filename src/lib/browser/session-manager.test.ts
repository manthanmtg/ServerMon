/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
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
