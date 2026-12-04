/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { wahaModule } from './module';
import type { ModuleContext } from '@/types/module';

function makeCtx(): ModuleContext {
  return {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    events: { emit: vi.fn(), on: vi.fn() },
    analytics: { track: vi.fn() },
    db: { getCollection: vi.fn() },
    system: { capabilities: { platform: 'linux', arch: 'x64', cpus: 4, memory: 8 } },
    settings: { get: vi.fn(), set: vi.fn() },
    ui: { theme: { id: 'default', mode: 'dark' } },
  };
}

describe('wahaModule definition', () => {
  it('has id "waha-instances"', () => expect(wahaModule.id).toBe('waha-instances'));
  it('has the correct name', () => expect(wahaModule.name).toBe('WAHA Instances'));
  it('has version 1.0.0', () => expect(wahaModule.version).toBe('1.0.0'));
  it('has no dashboard widget', () => expect(wahaModule.widgets).toBeUndefined());
  it('registers /waha route', () => {
    expect(wahaModule.routes?.find((r) => r.path === '/waha')?.component).toBe('WahaPage');
  });
  it('lifecycle hooks log via ctx.logger', () => {
    const ctx = makeCtx();
    wahaModule.init?.(ctx);
    wahaModule.start?.(ctx);
    wahaModule.stop?.(ctx);
    expect(ctx.logger.info).toHaveBeenCalledTimes(3);
  });
});
