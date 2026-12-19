import { isValidPublicHostname } from '../fleet/domain';

// Fleet's default ServerMon route is <node>-servermon.<hub domain>.
export function workspaceHost(host: string) {
  if (
    !isValidPublicHostname(host) ||
    host !== host.trim().toLowerCase() ||
    host.endsWith('.') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host)
  )
    return;
  const [label, ...rest] = host.split('.');
  if (rest.length < 2) return;
  const name = label === 'servermon' ? 'orca' : label.replace(/-servermon$/, '') + '-orca';
  const client = [name, ...rest].join('.');
  return isValidPublicHostname(client) && client !== host ? client : undefined;
}
