import { vi } from 'vitest';
import { GatewayFirewall } from './gatewayFirewall';
export function firewallFixture() {
  const rules = new Map<string, string[]>();
  const run = vi.fn(async (args: string[]) => {
    const tag = args.at(-1)!;
    switch (args[0]) {
      case 'status':
        return 'Status: active\n' + [...rules.keys()].map((t) => 'ALLOW # ' + t).join('\n');
      case 'show':
        return [...rules.keys()].map((t) => "ufw allow comment '" + t + "'").join('\n');
      case '--dry-run':
        return '### tuple ### comment=' + Buffer.from(tag).toString('hex');
      case 'allow':
        rules.set(tag, args);
        return 'Rule added';
      case 'delete':
        rules.delete(tag);
        return 'Rule deleted';
      default:
        throw Error('Unexpected command');
    }
  });
  return { rules, run, fw: new GatewayFirewall(run) };
}
