import { expect, test } from './fixtures';

const identifier = 'workstation-' + 'abcdef0123456789'.repeat(4);
const snapshot = {
  source: 'live',
  uptime: 1234567,
  os: { hostname: identifier, platform: 'linux', arch: 'x64', kernel: '6.10' },
  system: { manufacturer: 'ServerMon', model: 'Workstation' },
  baseboard: { model: identifier },
  bios: { version: '4.3' },
  cpu: {
    brand: 'Intel Xeon',
    manufacturer: 'Intel',
    cores: 16,
    physicalCores: 8,
    speed: 3,
    cache: { l3: 0 },
  },
  cpuTemperature: { main: 40, cores: [], max: 40 },
  temperatureSensors: [{ label: identifier, value: 40 }],
  memory: { total: 8 * 2 ** 30, used: 2 * 2 ** 30, available: 6 * 2 ** 30 },
  memoryLayout: [0, 1].map((slot) => ({
    bank: `Bank ${slot}`,
    type: 'DDR5',
    size: 4 * 2 ** 30,
    partNum: identifier,
    manufacturer: 'Example',
  })),
  disks: [
    {
      device: '/dev/nvme0n1',
      name: identifier,
      size: 2 ** 40,
      type: 'SSD',
      smartStatus: 'OK',
      interfaceType: 'PCIe',
      temperature: 35,
    },
  ],
  gpus: [{ vendor: 'Example', model: identifier, driver: identifier }],
  usb: [{ name: identifier, bus: 1, type: 'HID' }],
};

test('recovers from an initial error and supports keyboard navigation', async ({ page }) => {
  await page.route('**/api/modules/hardware', (route) => route.fulfill({ status: 503 }));
  await page.goto('/hardware');
  await expect(page.getByText('Could not load hardware data.')).toBeVisible();
  await page.route('**/api/modules/hardware', (route) => route.fulfill({ json: snapshot }));
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.getByRole('tab', { name: 'System' }).press('End');
  await expect(page.getByRole('tab', { name: 'Devices' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tabpanel', { name: 'System' })).toBeVisible();
});

for (const width of [320, 768, 1024, 1440]) {
  test(`hardware tabs fit a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1024 ? 768 : 900 });
    await page.route('**/api/modules/hardware', (route) => route.fulfill({ json: snapshot }));
    await page.goto('/hardware');
    const main = page.getByRole('main');
    const controls = main.locator('button');
    await expect(main.getByRole('tab')).toHaveCount(5);
    expect(
      await controls.evaluateAll((buttons) =>
        buttons.every(
          (b) => b.offsetWidth >= 44 && b.offsetHeight >= 44 && b.scrollWidth <= b.clientWidth
        )
      )
    ).toBe(true);
    for (const name of ['System', 'Sensors', 'Memory', 'Storage', 'Devices']) {
      await main.getByRole('tab', { name }).click();
      const panel = main.getByRole('tabpanel', { name });
      await expect(panel).toBeVisible();
      expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (name === 'Memory') {
        const rows = panel.locator('tbody tr');
        await expect(rows).toHaveCount(2);
        const [first, second] = await rows.evaluateAll((items) =>
          items.map((row) => row.getBoundingClientRect().top)
        );
        expect(first === second).toBe(width === 768 || width === 1024);
      }
    }
  });
}
