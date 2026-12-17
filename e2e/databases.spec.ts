import { test, expect } from './fixtures';
for (const width of [390, 1280]) {
  test('private Fleet database controls at ' + width, async ({ page }) => {
    const id = 'a'.repeat(24),
      nodeId = 'b'.repeat(24);
    const instance = {
      id,
      revision: 3,
      name: 'Orders',
      templateId: 'postgres',
      version: '17',
      status: 'running',
      image: 'postgres:17',
      containerId: 'test',
      port: 55432,
      internalPort: 5432,
      bindAddress: '127.0.0.1',
      certificateHost: 'orders.example.com',
      connection: {
        maskedUri: 'postgresql://orders:********@127.0.0.1:55432/orders',
        cli: 'psql -W',
      },
      lastBackupAt: new Date().toISOString(),
      sslMode: 'require',
      explorer: { status: 'stopped' },
      logs: [],
      securityNotes: [],
      dataPath: '/data/orders',
      username: 'orders',
    };
    let published = false;
    let local = false;
    await page.route('**/api/modules/databases**', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (local) {
        expect(req.method()).toBe('GET');
        expect(url.searchParams.get('nodeId')).toBe('hub');
        return route.fulfill({
          json: url.pathname.endsWith('/' + id)
            ? { backups: [{ id: 'backup', completedAt: instance.lastBackupAt, bytes: 2097152 }] }
            : {
                databases: [
                  {
                    ...instance,
                    managedBy: {
                      name: 'Ultron',
                      available: true,
                      url: 'https://ultron.example.com/databases?nodeId=' + nodeId,
                    },
                    backupHours: 6,
                    observed: { cpu: '4%', memory: '256 MiB' },
                    endpoint: {
                      host: 'orders.example.com',
                      port: 15432,
                      status: 'listening',
                      connections: 1,
                      cidrs: [],
                    },
                  },
                ],
              },
        });
      }
      if (url.pathname.endsWith('/action')) {
        expect(url.searchParams.get('nodeId')).toBe(nodeId);
        const data = req.postDataJSON();
        if (data.action === 'publish') {
          expect(data).toMatchObject({
            host: 'orders.example.com',
            port: 15432,
            cidrs: ['192.0.2.1/32'],
            revision: 3,
          });
          published = true;
        } else if (data.action === 'revoke') published = false;
        return route.fulfill({ json: {} });
      }
      if (url.pathname.endsWith('/' + id))
        return route.fulfill({ json: { ca: 'test', backups: [] } });
      return route.fulfill({
        json: {
          targets: [{ id: nodeId, name: 'Private node' }],
          gateway: true,
          defaultDataRoot:
            url.searchParams.get('nodeId') === nodeId ? '/data' : '/var/lib/servermon',
          databases:
            url.searchParams.get('nodeId') === nodeId
              ? [
                  {
                    ...instance,
                    endpoint: published
                      ? {
                          host: 'orders.example.com',
                          port: 15432,
                          status: 'listening',
                          cidrs: ['192.0.2.1/32'],
                          connections: 0,
                        }
                      : undefined,
                  },
                ]
              : [],
        },
      });
    });
    await page.setViewportSize({ width, height: 890 });
    await page.goto('/databases');
    await expect(page.getByLabel('Deployment host')).toHaveValue('all');
    await expect(page.getByText('Orders', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'New Database' }).click();
    await page.getByLabel('Create on').selectOption(nodeId);
    await expect(page.getByLabel('Data directory')).toHaveAttribute('placeholder', '/data');
    await page.getByRole('button', { name: 'Close new database dialog' }).click();
    if (width === 1280) await page.getByLabel('Deployment host').selectOption(nodeId);
    await page.getByRole('button', { name: 'Expand Orders' }).click();
    await page.getByRole('button', { name: 'Network & TLS' }).click();
    await page.getByLabel('Hub TCP port').fill('15432');
    await page.getByLabel('Allowed client CIDRs').fill('192.0.2.1/32');
    await page.getByRole('button', { name: 'Publish through hub' }).click();
    await expect(page.getByText(/orders.example.com:15432/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Disable endpoint' }).click();
    await expect(page.getByRole('button', { name: 'Publish through hub' })).toBeVisible();
    await page.getByRole('button', { name: 'Recovery', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Back up now' })).toBeVisible();
    expect(await page.locator('main').evaluate((m) => m.scrollWidth <= m.clientWidth + 1)).toBe(
      true
    );
    local = true;
    await page.reload();
    await expect(page.getByText('Managed by Ultron')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Manage on Ultron' })).toHaveAttribute(
      'href',
      'https://ultron.example.com/databases?nodeId=' + nodeId
    );
    await expect(page.getByLabel('Deployment host')).toHaveValue('hub');
    await expect(page.getByText(/orders.example.com:15432/)).toBeVisible();
    await expect(page.getByText('/data/orders')).toBeVisible();
    await page.getByRole('button', { name: 'Expand Orders' }).click();
    await expect(page.getByText('256 MiB')).toBeVisible();
    await expect(page.getByText(/2.0 MiB/)).toBeVisible();
    await expect(
      page.getByRole('button', {
        name: /Deploy Orders|Restart|Stop|Explore|Lifecycle|Disable endpoint|Check now/i,
      })
    ).toHaveCount(0);
    expect(await page.locator('main').evaluate((m) => m.scrollWidth <= m.clientWidth + 1)).toBe(
      true
    );
  });
}
