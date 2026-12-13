import { expect, test } from '@playwright/test';

// Deliberately opt-in. Use a disposable Mongo database, a signed admin session
// and a local server with an already installed small chat model.
const state = process.env.LLM_E2E_STATE;
test.skip(!state || !process.env.LLM_E2E_MODEL, 'Requires an isolated LLM test host');
test.describe.configure({ mode: 'serial' });
test.use({ storageState: state, trace: 'off', screenshot: 'off', video: 'off' });
test('register, publish, stream and benchmark a local model', async ({ page, browserName }) => {
  test.setTimeout(150000);
  const model = process.env.LLM_E2E_MODEL!;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const shot = async (name: string) => {
    await page.locator('main').evaluate((m) => (m.scrollTop = 0));
    if (process.env.LLM_E2E_SCREENSHOTS)
      await page
        .locator('.ll')
        .screenshot({ path: process.env.LLM_E2E_SCREENSHOTS + '/' + name + '.png' });
  };
  await page.goto('/llm');
  await expect(page.getByText('Choose a server', { exact: true })).toBeVisible();
  await shot('welcome');
  await button('Add instance').click();
  await page.getByLabel('Loopback port').fill(process.env.LLM_E2E_PORT ?? '11434');
  await button('Test connection').click();
  await expect(page.getByRole('dialog').getByText(/^Ollama \d/)).toBeVisible();
  await button('Register instance').click();
  await expect(page.getByText('Healthy', { exact: true })).toBeVisible();
  await button('Models').click();
  const card = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: model, exact: true }) });
  await expect(card).toBeVisible();
  await shot('models');
  if (await card.getByRole('button', { name: 'Load', exact: true }).isVisible()) {
    await card.getByRole('button', { name: 'Load', exact: true }).click();
    await expect(card.getByText('Loaded', { exact: true })).toBeVisible({ timeout: 60000 });
  }
  await card.getByRole('button', { name: 'New endpoint' }).click();
  await page.getByLabel('Endpoint name').fill('Smoke test');
  for (let n = 0; n < 4; n++) await button('Continue').click();
  await button('Save endpoint').click();
  await page.getByLabel('Key name').fill('Test client');
  await button('Create key').click();
  const secret = await page.getByRole('dialog').locator('pre').textContent();
  await button('Done').click();
  await button('Python').click();
  await expect(page.getByText(/from openai import/)).toBeVisible();
  if (browserName === 'chromium')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await button('Copy URL').click();
  await expect(button('Copied')).toBeVisible();
  const path = '/api/llm/endpoints/smoke-test/v1';
  const headers = { authorization: 'Bearer ' + secret };
  const response = await page.request.get(path + '/models', { headers });
  expect(response.status()).toBe(200);
  expect((await response.json()).data[0].id).toBe('smoke-test');
  const reply = await page.request.post(path + '/chat/completions', {
    headers,
    data: {
      model: 'smoke-test',
      max_tokens: 8,
      messages: [{ role: 'user', content: 'Say hello' }],
    },
  });
  expect((await reply.json()).choices[0].message.content.length).toBeGreaterThan(0);
  const chat = await page.request.post(path + '/chat/completions', {
    headers,
    data: {
      model: 'smoke-test',
      max_tokens: 10,
      stream: true,
      messages: [{ role: 'user', content: 'Say hello' }],
    },
  });
  expect(chat.status()).toBe(200);
  expect(await chat.text()).toContain('data: [DONE]');
  await button('Test inference').click();
  await expect(page.getByText(/Generation completed/)).toBeVisible({ timeout: 60000 });
  await button('Test in playground').click();
  await page.getByLabel('Message', { exact: true }).fill('Reply with only the word Hello.');
  await button('Send').click();
  await expect(page.getByText(/TTFT .*total/)).toBeVisible({ timeout: 60000 });
  await shot('playground');
  await page.getByLabel('Message', { exact: true }).fill('Write a long story.');
  await button('Send').click();
  await button('Stop').click();
  await expect(page.getByText('Generation stopped.')).toBeVisible();
  await button('Benchmarks').click();
  await page
    .getByLabel('Target', { exact: true })
    .selectOption({ label: 'Local Ollama / ' + model });
  await page.getByLabel('Suite', { exact: true }).selectOption('JSON');
  await page.getByLabel(/Repetitions/).fill('1');
  await page.getByText(/Saved suites ·/).click();
  await page.getByLabel('Suite name').fill('Local baseline');
  await button('Save version').click();
  await expect(page.getByText('Local baseline · v1')).toBeVisible();
  await button('Queue benchmark').click();
  await expect(page.getByRole('columnheader', { name: 'TTFT p50 ms' })).toBeVisible({
    timeout: 60000,
  });
  await button('Overview').click();
  await shot('overview');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('mobile');
  await expect
    .poll(() => page.locator('.ll').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    .toBeTruthy();
  await button('Endpoints').click();
  page.on('dialog', (d) => d.accept());
  await button('revoke').click();
  await expect(page.getByText('Revoked', { exact: true })).toBeVisible();
  expect((await page.request.get(path + '/models', { headers })).status()).toBe(401);
});

test('LLM navigation works in light mode on phone and tablet', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('servermon-theme', 'light-default'));
  await page.goto('/llm');
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 870 });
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
      const link = page
        .getByRole('navigation', { name: 'LLM sections' })
        .getByRole('button', { name, exact: true });
      await link.focus();
      await page.keyboard.press('Enter');
      await expect(link).toHaveAttribute('aria-current', 'page');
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
  }
});
