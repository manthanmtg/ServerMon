import { test, expect } from './fixtures';
for (const width of [390, 1280]) {
  test('private Fleet database controls at ' + width, async ({ page }) => {
    const id = 'a'.repeat(24),
      nodeId = 'b'.repeat(24);
    const instance = {
      id,
      revision: 3,
      name: 'Orders',
      databaseName: 'orders',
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
        cli: "PGSSLMODE=verify-full PGSSLROOTCERT=ca.crt psql --host '127.0.0.1' --port 55432 --username 'orders' --dbname 'orders' -W",
      },
      lastBackupAt: new Date().toISOString(),
      sslMode: 'require',
      explorer: { status: 'stopped' },
      logs: [],
      securityNotes: [],
      dataPath: '/data/orders',
      username: 'orders',
    };
    const browserErrors: string[] = [];
    page.on('pageerror', (error) => browserErrors.push(error.message));
    if (width === 390) {
      await page.addInitScript(() => localStorage.setItem('servermon-theme', 'light-default'));
    }
    const actions: string[] = [];
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const checkWidth = async () => {
      expect(await page.locator('main').evaluate((m) => m.scrollWidth <= m.clientWidth + 1)).toBe(
        true
      );
    };
    let published = false;
    let discovery = false;
    let local = false;
    await page.route('**/api/modules/databases**', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname.endsWith('/port')) {
        expect(req.method()).toBe('POST');
        const target = url.searchParams.get('nodeId');
        if (req.postDataJSON().action === 'gateway-port') {
          expect(target).toBe(nodeId);
          expect(req.postDataJSON().hostPort).toBe(57017);
          return route.fulfill({ json: { port: 15432, available: true } });
        }
        const { port = 57654 } = req.postDataJSON();
        return route.fulfill({ json: { port, available: target === 'hub' || port !== 5432 } });
      }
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
                    templateId: 'mongo',
                    image: 'mongo:8',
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
                      srv: { mode: 'manual', state: 'verified' },
                      cidrs: [],
                    },
                  },
                ],
              },
        });
      }
      if (url.pathname.endsWith('/action')) {
        expect(url.searchParams.get('nodeId')).toBe(nodeId);
        expect(req.method()).toBe('POST');
        expect(url.pathname).toBe('/api/modules/databases/' + id + '/action');
        const data = req.postDataJSON();
        if (data.action === 'gateway-port') {
          return route.fulfill({
            json: { port: data.port ?? 15432, available: data.port !== 15431 },
          });
        }
        expect(data.revision).toBe(instance.revision);
        actions.push(data.action);
        if (data.action === 'publish') {
          expect(data).toMatchObject({
            host: 'orders.example.com',
            tlsMode: 'letsencrypt',
            ...(width === 1280 ? { port: 15432 } : {}),
            cidrs: ['192.0.2.1/32'],
            revision: 3,
          });
          if (width === 390) expect(data).not.toHaveProperty('port');
          expect(data.manageFirewall).toBe(true);
          published = true;
        } else if (data.action === 'configure-srv') {
          expect(data.srv).toBe('manual');
          discovery = true;
        } else if (data.action === 'revoke') published = false;
        else if (data.action === 'stop') instance.status = 'stopped';
        else if (data.action === 'start') instance.status = 'running';
        instance.revision++;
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
                          tlsMode: 'letsencrypt',
                          tlsExpiresAt: '2027-02-01T00:00:00.000Z',
                          cidrs: ['192.0.2.1/32'],
                          connections: 0,
                          firewall: 'managed',
                          srv: discovery ? { mode: 'manual', state: 'pending' } : undefined,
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
    const dialog = page.getByRole('dialog', { name: 'New Database' });
    await expect(dialog.getByText(/Port 5432 is available/)).toBeVisible();
    await page.getByLabel('Create on').selectOption(nodeId);
    await expect(page.getByLabel('Data directory')).toHaveAttribute('placeholder', '/data');
    await expect(dialog.getByText(/Port is in use/)).toBeVisible();
    await expect(button('Create Database')).toBeDisabled();
    await button('Get a port').click();
    await expect(page.getByLabel('Host port')).toHaveValue('57654');
    await expect(dialog.getByText(/Port 57654 is available on Private node/)).toBeVisible();
    await expect(button('Create Database')).toBeEnabled();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.getByLabel('Host port').fill('57017');
    await expect(dialog.getByText(/Port 57017 is available/)).toBeVisible();
    await dialog.getByLabel('Publish through hub').check();
    await expect(button('Create and publish')).toBeDisabled();
    await dialog.getByLabel('Endpoint DNS name').fill('db.example.com');
    await dialog.getByLabel('Allowed client CIDRs').fill('192.0.2.10/32');
    await expect(dialog.getByLabel(/Manage the hub firewall/)).toBeChecked();
    await dialog.getByRole('button', { name: 'Get a port' }).last().click();
    await expect(dialog.getByText(/Port 15432 is available on the hub/)).toBeVisible();
    await expect(button('Create and publish')).toBeEnabled();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await dialog.getByLabel('Publish through hub').uncheck();
    await expect(dialog.getByLabel('Hub TCP port')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close new database dialog' }).click();
    if (width === 1280) await page.getByLabel('Deployment host').selectOption(nodeId);
    await page.getByRole('button', { name: 'Expand Orders' }).click();
    await page.getByRole('button', { name: 'Network & TLS' }).click();
    await expect(page.getByRole('heading', { name: 'Public endpoint' })).toBeVisible();
    await expect(page.getByText('Not published')).toBeVisible();
    await expect(page.getByText(instance.connection.cli)).toBeHidden();
    const privateConnection = page.getByText('Private connection', { exact: true });
    await privateConnection.click();
    await expect(
      page.getByText('Run this command on Private node', { exact: false })
    ).toBeVisible();
    await expect(page.getByText(instance.connection.cli)).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Download private CA certificate' })
    ).toHaveAttribute('download', 'ca.crt');
    await expect(button('Copy private command')).toBeVisible();
    await checkWidth();
    await privateConnection.click();
    await expect(button('Renew TLS and restart')).toBeHidden();
    await page.getByText('Private TLS certificate', { exact: true }).click();
    await expect(page.getByLabel('Certificate DNS name')).toHaveValue(instance.certificateHost);
    await expect(button('Renew TLS and restart')).toBeVisible();
    await page.getByText('Private TLS certificate', { exact: true }).click();
    if (width === 1280) {
      await page.getByLabel('Hub TCP port').fill('15431');
      await expect(page.getByText(/Port is in use/)).toBeVisible();
      await button('Get a port').click();
      await expect(page.getByText('Port 15432 is available on the hub.')).toBeVisible();
    }
    await page.getByLabel(/Manage the hub firewall/).check();
    await page.getByLabel('Allowed client CIDRs').fill('192.0.2.1/32');
    await expect(page.getByLabel('Endpoint certificate')).toHaveValue('letsencrypt');
    await page.getByRole('button', { name: 'Publish through hub' }).click();
    await expect(page.getByText(/Let’s Encrypt · expires/)).toBeVisible();
    await expect(page.getByText(/UFW rules active/)).toBeVisible();
    await expect(page.getByText(/No external TCP connection/)).toBeVisible();
    await expect(page.getByLabel('Direct connection')).toHaveValue(/sslrootcert=system/);
    await expect(page.getByText(/orders.example.com:15432/)).toBeVisible();
    for (const name of ['Deploy Orders', 'Restart', 'Stop']) {
      await expect(button(name)).toBeDisabled();
      await expect(button(name)).toHaveAccessibleDescription(/Disable the public endpoint/);
    }
    const explore = page.getByRole('link', { name: 'Explore Orders' });
    await expect(explore).toHaveAttribute('href', '/databases/explore/' + id + '?nodeId=' + nodeId);
    await expect(page.getByText('Explorer auto-stop')).toHaveCount(0);
    await checkWidth();
    await button('Health').click();
    await button('Open Network & TLS for Orders').click();
    await expect(button('Network & TLS')).toBeFocused();
    await button('Collapse Orders').click();
    await button('Open Network & TLS for Orders').click();
    await expect(button('Network & TLS')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('Network & TLS')).toBeInViewport();
    await expect(page.getByLabel('Direct connection')).toHaveValue(
      'postgresql://orders@orders.example.com:15432/orders?sslmode=verify-full&sslrootcert=system&channel_binding=disable'
    );
    await expect(button('Copy public connection string')).toBeVisible();
    await page.getByText('Connect from a terminal').click();
    await expect(button('Copy public command')).toBeVisible();
    await expect(page.locator('code').filter({ hasText: /PGSSLROOTCERT=system/ })).toContainText(
      "--host 'orders.example.com' --port 15432"
    );
    await expect(page.getByRole('link', { name: 'Download pg_service.conf' })).toHaveAttribute(
      'download',
      'pg_service.conf'
    );
    await page.getByText('DNS service discovery', { exact: true }).click();
    await page.getByRole('button', { name: 'Enable SRV' }).click();
    await expect(page.getByText(/_postgresql\._tcp\.srv-orders/)).toBeVisible();
    page.once('dialog', (dialog) => dialog.dismiss());
    await button('Disable endpoint').click();
    await expect(button('Disable endpoint')).toBeVisible();
    expect(actions).not.toContain('revoke');
    page.once('dialog', (dialog) => dialog.accept());
    await button('Disable endpoint').click();
    await expect(page.getByRole('button', { name: 'Publish through hub' })).toBeVisible();
    await expect(button('Open Network & TLS for Orders')).toHaveCount(0);
    await expect(explore).toBeVisible();
    await expect(page.getByLabel('Hub TCP port')).toHaveValue('15432');
    await expect(page.getByLabel('Allowed client CIDRs')).toHaveValue('192.0.2.1/32');
    await expect(page.getByLabel('DNS service discovery')).toHaveValue('manual');
    for (const name of ['Deploy Orders', 'Restart', 'Stop'])
      await expect(button(name)).toBeEnabled();
    await button('Stop').click();
    await button('Start').click();
    await expect(button('Stop')).toBeEnabled();
    await button('Restart').click();
    await expect.poll(() => actions.at(-1)).toBe('restart');
    await button('Deploy Orders').click();
    await expect
      .poll(() => actions)
      .toEqual(['publish', 'configure-srv', 'revoke', 'stop', 'start', 'restart', 'deploy']);
    await page.getByRole('button', { name: 'Recovery', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Back up now' })).toBeVisible();
    await checkWidth();
    await page.route('**/explore/preview**', (route) => {
      const req = route.request();
      expect(new URL(req.url()).searchParams.get('nodeId')).toBe(nodeId);
      const { offset, table } = req.postDataJSON();
      const name = 'order_lines';
      return route.fulfill({
        json: {
          database: 'orders',
          engine: 'postgres',
          tables: table ? [] : [{ namespace: 'public', name }],
          rows: table
            ? [JSON.stringify({ value: offset ? 'second' : '<script>sample</script>' })]
            : [],
          more: !!table && !offset,
        },
      });
    });
    await explore.click();
    await button('public.order_lines').click();
    await expect(page.getByText(/<script>sample/)).toBeVisible();
    await button('Next').click();
    await expect(page.getByText(/second/)).toBeVisible();
    await button('Previous').click();
    await expect(page.getByText(/<script>sample/)).toBeVisible();
    await checkWidth();
    await button('Back to catalog').click();
    await expect(button('public.order_lines')).toBeVisible();
    await page.getByRole('link', { name: 'Databases', exact: true }).last().click();
    await expect(page.getByLabel('Deployment host')).toHaveValue(nodeId);
    // Wait for the Fleet inventory before switching to the node dashboard fixture.
    await expect(page.getByText('Orders', { exact: true })).toBeVisible();
    local = true;
    await page.goto('/databases');
    await expect(page.getByText('Managed by Ultron')).toBeVisible();
    await expect(explore).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Manage on Ultron' })).toHaveAttribute(
      'href',
      'https://ultron.example.com/databases?nodeId=' + nodeId
    );
    await expect(page.getByLabel('Deployment host')).toHaveValue('hub');
    await expect(page.getByText(/orders.example.com:15432/)).toBeVisible();
    await expect(page.getByText('/data/orders')).toBeVisible();
    await page.getByRole('button', { name: 'Expand Orders' }).click();
    await expect(page.getByText('256 MiB')).toBeVisible();
    await expect(page.getByLabel('MongoDB SRV connection')).toHaveValue(
      'mongodb+srv://orders@srv-orders.example.com/orders?authSource=admin&tls=true&tlsCAFile=ca.crt'
    );
    await expect(page.getByRole('button', { name: 'Recheck SRV' })).toHaveCount(0);
    await expect(page.getByText(/2.0 MiB/)).toBeVisible();
    await expect(
      page.getByRole('button', {
        name: /Deploy Orders|Restart|Stop|Explore|Lifecycle|Disable endpoint|Check now/i,
      })
    ).toHaveCount(0);
    await checkWidth();
    expect(browserErrors).toEqual([]);
  });
}
