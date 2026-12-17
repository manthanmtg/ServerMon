// @vitest-environment node
import { firewallFixture as fixture } from './gatewayFirewall.fixture';
import { expect, it } from 'vitest';
import { GatewayFirewall } from './gatewayFirewall';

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
