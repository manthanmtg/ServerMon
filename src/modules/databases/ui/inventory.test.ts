import { afterEach, expect, it, vi } from 'vitest';
import { loadInventory } from './inventory';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('keeps databases with matching IDs on separate hosts and reports partial failures', async () => {
  const targets = [
    { id: 'node-a', name: 'Legion' },
    { id: 'node-b', name: 'Unavailable' },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const id = new URL(url, 'http://localhost').searchParams.get('nodeId');
      if (id === 'node-b') throw new Error('Disconnected');
      return {
        ok: true,
        json: async () => ({
          databases: [{ id: 'same', name: id, nodeId: 'wrong' }],
          targets,
          unavailable: ['Offline'],
          defaultDataRoot: id === 'hub' ? '/srv' : '/data',
        }),
      };
    })
  );
  const data = await loadInventory('all', new AbortController().signal);
  expect(data.databases).toMatchObject([
    { id: 'same', nodeId: 'hub' },
    { id: 'same', nodeId: 'node-a' },
  ]);
  expect(data.unavailable).toEqual(['Offline', 'Unavailable']);
  expect(data.targets[0].defaultDataRoot).toBe('/data');
  expect(data.defaultDataRoot).toBe('/srv');
});

it('does not fall back to the hub when a selected host fails', async () => {
  const request = vi.fn().mockRejectedValue(new Error('Offline'));
  vi.stubGlobal('fetch', request);
  await expect(loadInventory('node-a', new AbortController().signal)).rejects.toThrow('Offline');
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toContain('nodeId=node-a');
});
