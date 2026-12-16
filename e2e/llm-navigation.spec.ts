import type { Dashboard } from '../src/lib/llm/contract';
import { expect, test } from './fixtures';

for (const width of [390, 768]) {
  test(`LLM navigation works in light mode at ${width}px`, async ({ page }) => {
    const dashboard: Dashboard = {
      userId: 'fixture-admin',
      role: 'admin',
      user: 'admin',
      servers: [{ id: 'hub', name: 'Local' }],
      instances: [],
      endpoints: [],
      keys: [],
      jobs: [],
      events: [],
      samples: [],
      presets: [],
      publicUrl: '',
      retention: 30,
      active: {},
      now: Date.now(),
    };
    await page.route('**/api/modules/llm?*', (route) => route.fulfill({ json: dashboard }));
    await page.addInitScript(() => localStorage.setItem('servermon-theme', 'light-default'));
    await page.setViewportSize({ width, height: 870 });
    await page.goto('/llm');
    const nav = page.getByRole('navigation', { name: 'LLM sections' });
    const more = nav.getByRole('button', { name: 'More' });
    for (const name of [
      'Overview',
      'Instances',
      'Models',
      'Endpoints',
      'Playground',
      'Benchmarks',
      'Activity',
      'Settings',
    ]) {
      const secondary = ['Endpoints', 'Benchmarks', 'Activity', 'Settings'].includes(name);
      if (secondary) await more.press('Enter');
      const menu = secondary ? page.getByRole('dialog', { name: 'More sections' }) : nav;
      const link = menu.getByRole('button', {
        name: name === 'Playground' ? 'Chat' : name,
        exact: true,
      });
      await link.press('Enter');
      await expect(secondary ? more : link).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('.ll h2').first()).toHaveText(name);
      await expect
        .poll(() => page.locator('.ll').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), {
          message: name + ' fits at ' + width,
        })
        .toBeTruthy();
      if (process.env.LLM_E2E_SCREENSHOTS && width === 768 && name === 'Instances')
        await page
          .locator('.ll')
          .screenshot({ path: process.env.LLM_E2E_SCREENSHOTS + '/light.png' });
    }
  });
}
