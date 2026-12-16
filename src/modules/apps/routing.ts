export const DEPLOYED_PREFIX = '/apps/deployed/';
export const DEPLOYMENT_SLUG = /^[a-z0-9](?:[a-z0-9\x2d]{0,61}[a-z0-9])?$/;

export function isCurrentDomain(domain: string): boolean {
  return (
    domain.startsWith(DEPLOYED_PREFIX) && DEPLOYMENT_SLUG.test(domain.slice(DEPLOYED_PREFIX.length))
  );
}

export function suggestedDeploymentSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 63)
    .replace(/^-+|-+$/g, '');
}

export function appHealthPath(app: {
  domain: string;
  templateId?: string;
  healthCheckPath?: string;
}): string {
  const path = app.healthCheckPath || '/';
  return isCurrentDomain(app.domain) && app.templateId === 'nextjs'
    ? app.domain + (path === '/' ? '' : path)
    : path;
}
