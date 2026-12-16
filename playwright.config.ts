import { randomUUID } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// Share a run-specific signing key between the server and Playwright workers.
process.env.SERVERMON_TEST_JWT ??= randomUUID();
process.env.JWT_SECRET = process.env.SERVERMON_TEST_JWT;

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './e2e',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : 2,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: 'html',
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },

    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },

    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },

    /* Test against mobile viewports. */
    {
      name: 'Mobile Chrome',
      use: { ...devices['Pixel 5'] },
    },
    {
      name: 'Mobile Safari',
      use: { ...devices['iPhone 12'] },
    },
  ],

  // Run the UI on a free loopback port, without the custom server's host jobs.
  webServer: {
    command: 'node_modules/.bin/next dev -H 127.0.0.1 -p 0',
    wait: { stdout: new RegExp(String.raw`(?<SERVERMON_TEST_URL>http://127\.0\.0\.1:\d+)`) },
    env: {
      NODE_ENV: 'development',
      MONGO_URI: '',
      FLEET_AGENT_MODE: 'false',
      SERVERMON_SKIP_STARTUP_JOBS: '1',
      SERVERMON_BRANDING_MOCK: '1',
    },
  },
});
