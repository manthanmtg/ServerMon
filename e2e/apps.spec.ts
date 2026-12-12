import { expect, test } from '@playwright/test';
import { config as loadEnv } from 'dotenv';
import { encrypt } from '../src/lib/session-core';

loadEnv({ path: '.env.local' });

const appFixture = {
  id: 'app-1',
  name: 'Inventory Portal',
  slug: 'inventory-portal',
  templateId: 'nextjs',
  sourceType: 'local',
  sourcePath: '/srv/apps/inventory-portal',
  domain: 'inventory.example.com',
  port: 3010,
  commands: {
    install: 'pnpm install --frozen-lockfile',
    build: 'pnpm build',
    start: 'pnpm start',
  },
  envVars: {
    NEXT_PUBLIC_APP_URL: 'https://inventory.example.com',
  },
  healthCheckPath: '/',
  tlsEnabled: false,
  status: 'running',
  currentReleaseId: 'release-ok',
  releases: [
    {
      id: 'release-old',
      status: 'superseded',
      createdAt: '2026-05-06T20:00:00.000Z',
      activatedAt: '2026-05-06T20:01:00.000Z',
      logs: ['Earlier deployment succeeded'],
    },
    {
      id: 'release-ok',
      status: 'active',
      createdAt: '2026-05-07T00:00:00.000Z',
      activatedAt: '2026-05-07T00:01:00.000Z',
      logs: ['Health check passed'],
    },
    {
      id: 'release-failed',
      status: 'failed',
      createdAt: '2026-05-07T01:00:00.000Z',
      error: 'Command failed: pnpm build',
      logs: ['build failed'],
    },
  ],
};

test.beforeEach(async ({ context, page }) => {
  const session = await encrypt({
    user: { id: 'admin', username: 'admin', role: 'admin' },
    expires: new Date(Date.now() + 60 * 60 * 1000),
  });

  await context.addCookies([
    {
      name: 'session',
      value: session,
      url: 'http://localhost:8912',
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);

  await context.route('**/api/settings/branding/icon', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" />',
    });
  });

  await context.route('**/favicon.ico', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" />',
    });
  });

  await context.route('**/api/settings/branding', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ pageTitle: 'ServerMon', logoBase64: '' }),
    });
  });

  await context.route('**/api/modules/apps', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ apps: [appFixture] }),
    });
  });
});

test('renders the Apps module and opens deployment history', async ({ page }) => {
  await page.goto('/apps');

  await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Registered Apps' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New App' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Inventory Portal' })).toBeVisible();

  await page.getByRole('button', { name: 'New App' }).click();
  const appDialog = page.getByRole('dialog', { name: 'New App' });
  await expect(appDialog).toBeVisible();
  await expect(appDialog.getByLabel('Template')).toHaveValue('nextjs');
  await expect(appDialog.getByLabel('App name')).toBeVisible();
  await expect(appDialog.getByLabel('Source path')).toBeVisible();
  await expect(appDialog.getByLabel('Domain')).toBeVisible();
  await appDialog.getByRole('button', { name: 'Close app form' }).click();
  await expect(appDialog).toBeHidden();

  await page.getByRole('button', { name: 'Actions for Inventory Portal' }).click();
  await page.getByRole('button', { name: 'Deployment history', exact: true }).click();

  const drawer = page.getByRole('dialog', { name: 'Inventory Portal' });
  await expect(drawer.getByRole('tab', { name: 'Deployments' })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  const history = drawer.getByRole('region', { name: 'Deployment history' });
  const releases = history.getByRole('listitem');
  await expect(releases.nth(0)).toContainText('release-failed');
  await expect(releases.nth(1)).toContainText('release-ok');
  await expect(releases.nth(1).getByText('Current', { exact: true })).toBeVisible();
  await expect(history.getByText('Command failed: pnpm build')).toBeVisible();
  await expect(history.getByRole('button', { name: 'Rollback to release-ok' })).toHaveCount(0);
  await expect(history.getByRole('button', { name: 'Rollback to release-old' })).toBeEnabled();
  await expect(history.getByRole('log')).toHaveCount(0);

  await history.getByRole('button', { name: 'View logs for release-failed' }).click();
  await expect(history.getByRole('log')).toHaveText('build failed');
  expect(await history.evaluate((panel) => panel.scrollWidth <= panel.clientWidth)).toBe(true);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await history.getByRole('button', { name: 'View logs for release-ok' }).click();
  await expect(history.getByRole('log')).toHaveText('Health check passed');
  await history.getByRole('button', { name: 'Hide logs for release-ok' }).click();
  await expect(history.getByRole('log')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
});

test('explains overdue automatic checks and opens linked logs on a narrow screen', async ({
  page,
  context,
}) => {
  const automaticApp = {
    ...appFixture,
    sourceType: 'git',
    git: {
      url: 'https://example.com/inventory.git',
      branch: 'main',
      deployedSha: 'abcdef123',
      autoUpdate: {
        enabled: true,
        intervalMinutes: 1440,
        nextRunAt: '2026-09-06T12:00:00Z',
        lastOperationId: 'op_auto',
        lastStatus: 'failed',
        lastError: 'Build failed: missing build prerequisite',
      },
    },
    operations: [
      {
        id: 'update-auto',
        queueOperationId: 'op_auto',
        trigger: 'auto',
        type: 'update',
        status: 'failed',
        title: 'Auto update',
        step: 'Build failed',
        startedAt: '2026-09-06T11:00:00Z',
        logs: ['Build failed: missing build prerequisite'],
      },
    ],
  };
  await context.route('**/api/modules/apps', (route) =>
    route.fulfill({
      json: {
        apps: [automaticApp],
        health: {
          serverTime: '2026-09-06T12:03:00Z',
          worker: { status: 'healthy', lastSeenAt: '2026-09-06T12:03:00Z' },
          scheduler: { status: 'healthy', lastSuccessfulScanAt: '2026-09-06T12:03:00Z' },
        },
      },
    })
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/apps');
  const status = page.getByRole('region', { name: 'Automatic updates' });
  await expect(status.getByText('Overdue', { exact: true })).toBeVisible();
  await expect(status.getByText('Failed', { exact: true })).toBeVisible();
  await expect(status.getByText('abcdef1', { exact: true })).toBeVisible();
  await expect(status.getByText(/No attempt has started/)).toBeVisible();
  const openLogs = status.getByRole('button', { name: 'View latest update logs' });
  await openLogs.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Update logs' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('log')).toContainText('missing build prerequisite');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
});
