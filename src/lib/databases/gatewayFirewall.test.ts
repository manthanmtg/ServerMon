// @vitest-environment node
import { firewallFixture as fixture } from './gatewayFirewall.fixture';
import { afterEach, expect, it, vi } from 'vitest';
import { DiscoveryError } from './discovery';
import { GatewayFirewall } from './gatewayFirewall';

afterEach(() => {
  vi.useRealTimers();
});

const bind = '192.0.2.1';
const spec = {
  id: '1'.repeat(24),
  nodeId: 'hub',
  cidrs: ['198.51.100.0/24', '203.0.113.1/32'],
  port: 27017,
};
it('scopes each rule to a client, TCP port and hub address, retaining administrator rules', async () => {
  const { rules, run, fw } = fixture();
  rules.set('manual', []);
  await fw.open(bind, spec);
  expect(await fw.inspect(bind, spec)).toBe('managed');
  await fw.open(bind, spec);
  expect(run.mock.calls.filter(([args]) => args[0] === 'allow')).toHaveLength(2);
  for (const source of spec.cidrs)
    expect(run).toHaveBeenCalledWith([
      'allow',
      'from',
      source,
      'to',
      bind,
      'port',
      '27017',
      'proto',
      'tcp',
      'comment',
      expect.stringMatching(/^servermon-db-/),
    ]);
  await fw.close(bind, spec);
  await fw.close(bind, spec);
  expect([...rules.keys()]).toEqual(['manual']);
  expect(await fw.inspect(bind, spec)).toBe('missing');
});
it('binds even unrestricted access to only the chosen address family and destination', async () => {
  const { fw, rules } = fixture();
  await fw.open('2001:db8::1', { ...spec, cidrs: [], allowAll: true });
  expect([...rules.values()][0].slice(0, 9)).toEqual([
    'allow',
    'from',
    'any',
    'to',
    '2001:db8::1',
    'port',
    '27017',
    'proto',
    'tcp',
  ]);
});
it('never enables an inactive firewall or rewrites a conflicting rule', async () => {
  const { run, fw, rules } = fixture();
  run.mockResolvedValueOnce('Status: inactive');
  await expect(fw.open(bind, spec)).rejects.toThrow(/active/);
  expect(run).toHaveBeenCalledTimes(1);
  run
    .mockResolvedValueOnce('Status: active')
    .mockResolvedValueOnce('')
    .mockResolvedValueOnce('Skipping inserting existing rule');
  await expect(fw.open(bind, spec)).rejects.toThrow(/matching UFW/);
  expect(rules.size).toBe(0);
});
it('rolls back only new rules when a later network cannot be allowed', async () => {
  const { run, rules } = fixture();
  const fw = new GatewayFirewall(async (args) => {
    if (args[0] === 'allow' && args[2] === spec.cidrs[1]) throw Error('write failed');
    return run(args);
  });
  await expect(fw.open(bind, spec)).rejects.toThrow('write failed');
  expect(rules.size).toBe(0);
  expect(run).toHaveBeenCalledWith(expect.arrayContaining(['delete', 'allow', spec.cidrs[0]]));
});
it('requires an active firewall in requireActive and rejects inactive status', async () => {
  const { run, fw } = fixture();
  await expect(fw.requireActive()).resolves.toBeUndefined();
  run.mockResolvedValueOnce('Status: inactive');
  await expect(fw.requireActive()).rejects.toThrow(DiscoveryError);
});
it('reports unavailable when inspect encounters an inactive firewall or command error', async () => {
  const { run, fw } = fixture();
  run.mockResolvedValueOnce('Status: inactive');
  expect(await fw.inspect(bind, spec)).toBe('unavailable');
  run.mockRejectedValueOnce(new Error('ufw failed'));
  expect(await fw.inspect(bind, spec)).toBe('unavailable');
});
it('reports missing when only a subset of required rules are present', async () => {
  const { fw, rules } = fixture();
  await fw.open(bind, spec);
  const firstKey = [...rules.keys()][0];
  rules.delete(firstKey);
  expect(await fw.inspect(bind, spec)).toBe('missing');
});
it('caches background inspect snapshots for 5 seconds and bypasses cache for explicit reads', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-30T00:00:00.000Z'));
  const { run, fw } = fixture();

  expect(await fw.inspect(bind, spec, true)).toBe('missing');
  expect(await fw.inspect(bind, spec, true)).toBe('missing');
  expect(run.mock.calls.filter(([args]) => args[0] === 'status')).toHaveLength(1);

  expect(await fw.inspect(bind, spec, false)).toBe('missing');
  expect(run.mock.calls.filter(([args]) => args[0] === 'status')).toHaveLength(2);

  vi.advanceTimersByTime(5001);
  expect(await fw.inspect(bind, spec, true)).toBe('missing');
  expect(run.mock.calls.filter(([args]) => args[0] === 'status')).toHaveLength(3);
});
it('invalidates the background inspect cache when closing rules', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-30T00:00:00.000Z'));
  const { run, fw } = fixture();

  await fw.open(bind, spec);
  expect(await fw.inspect(bind, spec, true)).toBe('managed');
  const statusCallsBeforeClose = run.mock.calls.filter(([args]) => args[0] === 'status').length;

  await fw.close(bind, spec);
  expect(await fw.inspect(bind, spec, true)).toBe('missing');
  expect(run.mock.calls.filter(([args]) => args[0] === 'status')).toHaveLength(
    statusCallsBeforeClose + 1
  );
});
it('rejects opening when the dry-run preview omits the ownership tag hex', async () => {
  const { run, fw, rules } = fixture();
  run
    .mockResolvedValueOnce('Status: active')
    .mockResolvedValueOnce('')
    .mockResolvedValueOnce('### tuple ### comment=deadbeef');

  await expect(fw.open(bind, spec)).rejects.toThrow(/matching UFW/);
  expect(rules.size).toBe(0);
});
it('rolls back created rules when post-open verification does not report managed', async () => {
  const { run, rules } = fixture();
  let statusCalls = 0;
  const fw = new GatewayFirewall(async (args) => {
    if (args[0] === 'status') {
      statusCalls += 1;
      if (statusCalls === 2) return 'Status: active\n';
    }
    return run(args);
  });

  await expect(fw.open(bind, spec)).rejects.toThrow(/Could not verify the new UFW rules/);
  expect(rules.size).toBe(0);
  expect(run.mock.calls.filter(([args]) => args[0] === 'delete')).toHaveLength(2);
});
it('deduplicates repeated CIDRs and recognizes unquoted comment tags in ufw show added', async () => {
  const { run, rules } = fixture();
  const fw = new GatewayFirewall(async (args) => {
    if (args[0] === 'show') {
      return [...rules.keys()].map((tag) => 'ufw allow comment ' + tag).join('\n');
    }
    return run(args);
  });

  const duplicateSpec = { ...spec, cidrs: [spec.cidrs[0], spec.cidrs[0]] };
  await fw.open(bind, duplicateSpec);
  expect(run.mock.calls.filter(([args]) => args[0] === 'allow')).toHaveLength(1);

  await fw.open(bind, duplicateSpec);
  expect(run.mock.calls.filter(([args]) => args[0] === 'allow')).toHaveLength(1);

  await fw.close(bind, duplicateSpec);
  expect(rules.size).toBe(0);
});
it('assigns distinct ownership tags when endpoint identity or bind address differs', async () => {
  const { fw, rules } = fixture();
  const single = { ...spec, cidrs: [spec.cidrs[0]] };
  await fw.open(bind, single);
  await fw.open(bind, { ...single, id: '2'.repeat(24) });
  await fw.open('192.0.2.2', single);
  await fw.open(bind, { ...single, port: 27018 });
  await fw.open(bind, { ...single, nodeId: 'node-2' });
  expect(rules.size).toBe(5);
});
it('throws when managed rules remain after closing', async () => {
  const { run, rules } = fixture();
  const fw = new GatewayFirewall(async (args) => {
    if (args[0] === 'delete') return 'Skipped';
    return run(args);
  });

  await fw.open(bind, { ...spec, cidrs: [spec.cidrs[0]] });
  await expect(fw.close(bind, { ...spec, cidrs: [spec.cidrs[0]] })).rejects.toThrow(
    /cleanup is still pending/
  );
  expect(rules.size).toBe(1);
});
it('does not leave the exclusive queue stuck after a failed operation', async () => {
  const { run, rules } = fixture();
  let failOnce = true;
  const fw = new GatewayFirewall(async (args) => {
    if (failOnce && args[0] === 'show') {
      failOnce = false;
      throw new Error('transient error');
    }
    return run(args);
  });

  const single = { ...spec, cidrs: [spec.cidrs[0]] };
  const [first, second] = await Promise.allSettled([fw.open(bind, single), fw.open(bind, single)]);
  expect(first.status).toBe('rejected');
  expect(second.status).toBe('fulfilled');
  expect(rules.size).toBe(1);
});
