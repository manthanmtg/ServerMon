// Only these fields belong to the editor. Runtime status is owned by the agent.
interface Rule {
  name: string;
  type: string;
  localIp: string;
  localPort: number;
  remotePort?: number;
  subdomain?: string;
  customDomains?: readonly string[];
  enabled: boolean;
}

export function proxyConfig(rule: Rule) {
  return {
    name: rule.name,
    type: rule.type,
    localIp: rule.localIp,
    localPort: rule.localPort,
    remotePort: rule.remotePort,
    subdomain: rule.subdomain || undefined,
    customDomains: rule.customDomains ?? [],
    enabled: rule.enabled,
  };
}

export function proxyConfigKey(rules: readonly Rule[]) {
  return JSON.stringify(rules.map(proxyConfig));
}
