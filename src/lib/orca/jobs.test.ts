/** @vitest-environment node */
import { beforeEach, expect, it, vi } from 'vitest';
import { reserve, execute } from './jobs';
import type { Config } from './config';

const mock = vi.hoisted(() => ({
  run: vi.fn(),
  host: vi.fn().mockResolvedValue(''),
  inspect: vi.fn(),
  claim: vi.fn(),
  updateOne: vi.fn(),
  log: vi.fn(),
}));
vi.mock('./host', () => ({ hostCommand: mock.host }));
vi.mock('../logger', () => ({ createLogger: () => ({ info: mock.log }) }));
vi.mock('../db', () => ({
  default: async () => ({
    connection: {
      collection: () => ({ findOneAndReplace: mock.claim, updateOne: mock.updateOne }),
    },
  }),
}));
vi.mock('./runtime', () => ({
  linux: true,
  OrcaError: class extends Error {},
  account: async () => ({ run: mock.run, profile: '/home/fixture/data' }),
  inspect: mock.inspect,
}));
const config: Config = {
  mode: 'managed',
  owner: '1'.repeat(24),
  user: 'fixture',
  app: 'https://app.example.org',
  client: 'https://orca.example.org',
  port: 6768,
  gateway: 8919,
};
beforeEach(() => {
  vi.clearAllMocks();
  mock.updateOne.mockResolvedValue({ matchedCount: 1 });
  mock.inspect.mockResolvedValue({ status: 'ready' });
});

it('never adopts external services and maps duplicate leases to busy', async () => {
  await expect(reserve({ ...config, mode: 'external' }, 'stop')).rejects.toThrow();
  expect(mock.claim).not.toHaveBeenCalled();
  mock.claim.mockRejectedValueOnce({ code: 11000 });
  expect(await reserve(config, 'stop')).toBeUndefined();
});
it('refuses a conflicting listener before running any service command', async () => {
  const job = await reserve(config, 'stop');
  mock.inspect.mockResolvedValueOnce({ status: 'conflict' });
  await execute(config, job!);
  expect(mock.run).not.toHaveBeenCalled();
  expect(JSON.stringify(mock.updateOne.mock.calls)).toContain('conflict');
});
it('stages before activation and requires a successful readiness probe', async () => {
  const job = await reserve(config, 'install');
  mock.inspect
    .mockResolvedValueOnce({ status: 'missing' })
    .mockResolvedValueOnce({ status: 'stopped' });
  await execute(config, job!);
  expect(mock.run.mock.calls.map((call) => call[1].slice(-3))).toEqual([
    ['stage', '6768', '/home/fixture/data'],
    ['install', '6768', '/home/fixture/data'],
  ]);
  expect(mock.inspect).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(mock.updateOne.mock.calls)).toContain('Completed');
});
it('keeps raw child output out of audit and activity', async () => {
  const job = await reserve(config, 'update');
  mock.run.mockRejectedValueOnce(new Error('secret terminal text'));
  await execute(config, job!);
  expect(mock.run).toHaveBeenCalledTimes(1);
  expect(JSON.stringify([mock.updateOne.mock.calls, mock.log.mock.calls])).not.toContain(
    'secret terminal text'
  );
});
it('aborts an update if ownership changes during staging', async () => {
  const job = await reserve(config, 'update');
  mock.inspect
    .mockResolvedValueOnce({ status: 'incompatible' })
    .mockResolvedValueOnce({ status: 'conflict' });
  await execute(config, job!);
  expect(mock.run).toHaveBeenCalledTimes(1);
  expect(mock.run.mock.calls[0][1].slice(-3)[0]).toBe('stage');
  expect(JSON.stringify(mock.updateOne.mock.calls)).toContain('No changes activated');
});
it('reports a failed post-update health check without starting an older binary', async () => {
  const job = await reserve(config, 'update');
  mock.inspect
    .mockResolvedValueOnce({ status: 'incompatible' })
    .mockResolvedValueOnce({ status: 'stopped' })
    .mockResolvedValueOnce({ status: 'stopped', service: 'failed' });
  await execute(config, job!);
  expect(mock.run.mock.calls.map((call) => call[1].slice(-3)[0])).toEqual(['stage', 'update']);
  expect(JSON.stringify(mock.updateOne.mock.calls)).toContain('Readiness failed');
});

it.each([true, false])('prepares the host and respects the boot selection %s', async (boot) => {
  const guided = { ...config, guided: true as const };
  const job = await reserve(guided, 'install', boot);
  await execute(guided, job!);
  expect(mock.host.mock.calls.map(([, op, arg]) => [op, arg])).toEqual([
    ['prepare', boot ? 'boot' : 'session'],
    ['stage', undefined],
    ['install', undefined],
    ...(boot ? [['enable', undefined]] : []),
  ]);
  expect(mock.run).not.toHaveBeenCalled();
});

it('releases the lease after preparation fails without invoking the package', async () => {
  const guided = { ...config, guided: true as const };
  mock.host.mockRejectedValueOnce(new Error('private apt output'));
  await execute(guided, (await reserve(guided, 'install'))!);
  expect(mock.host).toHaveBeenCalledTimes(1);
  expect(mock.updateOne).toHaveBeenLastCalledWith(expect.anything(), {
    $set: { until: expect.any(Date), result: expect.stringContaining('Host preparation failed') },
  });
  expect(JSON.stringify(mock.updateOne.mock.calls)).not.toContain('private apt output');
});
