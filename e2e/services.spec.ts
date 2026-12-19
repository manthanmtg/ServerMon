import { expect, test } from './fixtures';

const unit = 'worker@' + 'abcdef0123456789'.repeat(4);
const now = new Date().toISOString();
const service = {
  name: unit,
  description: 'Background worker',
  loadState: 'loaded',
  activeState: 'active',
  subState: 'running',
  mainPid: 1234,
  type: 'simple',
  cpuPercent: 27.5,
  memoryBytes: 1536 * 1024 ** 2,
  memoryPercent: 17.3,
  uptimeSeconds: 87654,
  restartCount: 4,
  enabled: true,
  unitFileState: 'enabled',
  fragmentPath: `/etc/systemd/system/${unit}.service`,
  after: ['network.target', 'local-fs.target'],
};
const snapshot = {
  source: 'systemd',
  systemdAvailable: true,
  timestamp: now,
  summary: {
    total: 2,
    running: 1,
    failed: 1,
    exited: 0,
    inactive: 0,
    enabled: 2,
    disabled: 0,
    healthScore: 75,
  },
  services: [
    service,
    {
      ...service,
      name: 'backup',
      description: 'Nightly backup',
      activeState: 'failed',
      subState: 'failed',
      cpuPercent: 0,
      mainPid: 0,
    },
  ],
  timers: [{ name: unit + '.timer', activates: unit + '.service', nextRun: now, lastRun: '' }],
  alerts: [
    {
      id: '1',
      severity: 'critical',
      title: 'Failed to start',
      message: unit,
      service: 'backup',
      firstSeenAt: now,
      lastSeenAt: now,
    },
  ],
  history: [
    {
      timestamp: now,
      services: [
        { name: 'backup', cpuPercent: 9 },
        { name: unit, cpuPercent: 2 },
      ],
    },
    { timestamp: now, services: [service, { name: 'backup', cpuPercent: 0 }] },
  ],
};

test('recovers from unavailable and stale data without losing the current panel', async ({
  page,
}) => {
  let offline = true;
  await page.route('**/api/modules/services', (route) =>
    offline ? route.fulfill({ status: 503 }) : route.fulfill({ json: snapshot })
  );
  await page.goto('/services');
  await expect(page.getByText('Could not load service data.')).toBeVisible();
  offline = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.getByRole('tab', { name: 'Services' }).press('End');
  await expect(page.getByRole('tab', { name: /Alerts/ })).toBeFocused();
  offline = true;
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(page.getByText(/Refresh failed/)).toBeVisible();
  await expect(page.getByText('Failed to start')).toBeVisible();
  offline = false;
  await page.getByRole('button', { name: 'Refresh now' }).click();
  await expect(page.getByText(/Refresh failed/)).toBeHidden();
  await page.getByRole('tab', { name: /Alerts/ }).press('ArrowRight');
  await expect(page.getByRole('tabpanel', { name: 'Services' })).toBeVisible();
});

for (const width of [320, 768, 1024, 1440]) {
  test(`service inventory, details, actions and panels fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/modules/services', (route) => route.fulfill({ json: snapshot }));
    await page.route('**/api/modules/services/*/logs?*', (route) =>
      route.fulfill({
        json: { logs: [{ timestamp: now, priority: 'info', unit, message: 'Ready' }] },
      })
    );
    const actions: string[] = [];
    await page.route('**/api/modules/services/*/action', (route) => {
      actions.push(route.request().postDataJSON().action);
      return route.fulfill({ json: { success: true, message: 'Started' } });
    });
    await page.goto('/services');
    const main = page.getByTestId('services-page');
    const panel = main.getByRole('tabpanel');
    const checkLayout = async () => {
      expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const broken = await main
        .locator('button:visible,select:visible,input:visible')
        .evaluateAll((elements) =>
          elements
            .filter((el) => {
              const rect = el.getBoundingClientRect();
              return (
                rect.width < 44 ||
                rect.height < 44 ||
                rect.right > window.innerWidth + 1 ||
                rect.left < 0 ||
                (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 1)
              );
            })
            .map((el) => [el.getBoundingClientRect().toJSON(), el.outerHTML.slice(0, 160)])
        );
      expect(broken).toEqual([]);
    };
    await expect(main.getByRole('tab')).toHaveCount(4);
    await checkLayout();
    if (width === 1440) await panel.getByRole('button', { name: 'Sort by CPU' }).click();
    else await panel.getByRole('combobox', { name: 'Sort by' }).selectOption('cpu');
    await expect(panel.locator('tbody').first()).toContainText(unit);
    await panel.getByRole('button', { name: 'Start backup', exact: true }).click();
    await expect.poll(() => actions).toEqual(['start']);
    await panel.getByLabel('Search services').fill('worker');
    await panel.getByRole('button', { name: /Expand worker/ }).click();
    await expect(panel.getByRole('log')).toContainText('Ready');
    await checkLayout();
    for (const name of ['Resources', 'Timers', 'Alerts', 'Services']) {
      await main.getByRole('tab', { name }).click();
      await expect(main.getByRole('tabpanel', { name })).toBeVisible();
      await checkLayout();
    }
    await expect(panel.getByLabel('Search services')).toHaveValue('worker');
    await expect(panel.getByRole('log')).toContainText('Ready');
  });
}
