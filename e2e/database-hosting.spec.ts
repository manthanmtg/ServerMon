import { test, expect } from './fixtures';

for (const width of [1280, 390]) {
  test('enroll a Fleet host and select it for deployment at ' + width, async ({ page }) => {
    const node = {
      _id: 'd'.repeat(24),
      name: 'Private machine',
      slug: 'private',
      status: 'online',
      tunnelStatus: 'connected',
      capabilities: {},
      proxyRules: [],
    };
    const servermon = {
      installed: true,
      serviceName: 'servermon.service',
      serviceState: 'running',
      port: 8912,
      healthStatus: 'healthy',
    };
    const generation = '01234567-1234-4123-a123-123456789abc';
    let enabled = false;
    let bind: string | undefined;
    await page.setViewportSize({ width, height: 850 });
    await page.route('**/api/fleet/**', async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith('database-hosting')) {
        if (req.method() === 'POST') {
          const body = req.postDataJSON();
          if (body.action === 'gateway') {
            expect(body.generation).toBe(generation);
            bind = body.bind;
          } else {
            expect(body).toEqual({ action: 'enable', generation: null });
            enabled = true;
          }
        }
        return route.fulfill({
          json: {
            enabled,
            generation: enabled ? generation : null,
            connected: enabled,
            available: true,
            phase: enabled ? 'ready' : 'disabled',
            interfaces: ['192.0.2.5'],
            bind,
            localBackup: enabled,
            endpointCount: 0,
          },
        });
      }
      if (path.endsWith('/servermon'))
        return route.fulfill({
          json: {
            node,
            servermon,
            route: null,
            defaultRouteIntent: { domain: 'node.example.com' },
          },
        });
      if (path.includes('/by-slug/')) return route.fulfill({ json: node });
      if (path.endsWith(node._id)) return route.fulfill({ json: { node } });
      return route.fulfill({
        json: { events: [], logs: [], routes: [], processes: [], proxies: [] },
      });
    });
    await page.route('**/api/modules/databases**', (route) =>
      route.fulfill({
        json: { targets: [{ id: node._id, name: node.name }], databases: [], gateway: true },
      })
    );
    page.on('dialog', (dialog) => dialog.accept());
    await page.goto('/fleet/private');
    await page.getByRole('tab', { name: 'ServerMon' }).click();
    await page.getByRole('button', { name: 'Enable database hosting' }).click();
    await page.getByLabel('Hub interface').selectOption('192.0.2.5');
    await page.getByRole('button', { name: 'Configure gateway' }).click();
    await expect(page.getByText('Hub interface · 192.0.2.5', { exact: false })).toBeVisible();
    const link = page.getByRole('link', { name: 'Manage databases' });
    expect(await link.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(
      width
    );
    await link.click();
    await expect(page.getByLabel('Deployment host')).toHaveValue(node._id);
    await expect(page.getByRole('button', { name: 'New Database' })).toBeVisible();
  });
}
