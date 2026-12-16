import { test as base } from '@playwright/test';
import { encrypt } from '../src/lib/session-core';

export { expect } from '@playwright/test';

export const test = base.extend({
  baseURL: async ({}, use) => {
    const url = process.env.SERVERMON_TEST_URL;
    if (!url) throw new Error('Missing URL from the Playwright web server');
    await use(url);
  },
  context: async ({ context, baseURL }, use) => {
    const session = await encrypt({
      user: { id: 'admin', username: 'admin', role: 'admin' },
      expires: new Date(Date.now() + 3600_000),
    });
    await context.addCookies([
      { name: 'session', value: session, url: baseURL!, httpOnly: true, sameSite: 'Lax' },
    ]);
    // Shell requests (including Fleet agent detection) must stay inside the fixture.
    await context.route('**/api/**', (route) => route.fulfill({ json: {} }));
    await use(context);
  },
});
