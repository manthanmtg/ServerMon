// Opt-in, real-server acceptance test. Never run against a personal profile.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { randomUUID } from 'node:crypto';
import { configuration, entry } from '../src/lib/orca/config';
import { encrypt } from '../src/lib/session-core';
import { inspect } from '../src/lib/orca/runtime';

let phase = 'configuration';
async function smoke() {
  const c = configuration();
  assert(
    c && process.env.ORCA_SMOKE_FIXTURE === '1' && c.profile,
    'Use a disposable ORCA_PROFILE with ORCA_SMOKE_FIXTURE=1.'
  );
  const snapshot = await inspect(c);
  assert.equal(snapshot.status, 'ready');
  const local = process.env.ORCA_SMOKE_LOCAL === '1';
  if (local) assert([c.app, c.client].every((o) => new URL(o).hostname.endsWith('.sm.test')));
  phase = 'browser launch';
  const browser = await chromium.launch({
    args: local ? ['--host-resolver-rules=MAP *.sm.test 127.0.0.1', '--no-proxy-server'] : [],
  });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: local,
      viewport: { width: 1440, height: 960 },
    });
    const page = await context.newPage();
    const cookie = async (role: string) => {
      const value = await encrypt({
        sid: randomUUID(),
        user: { id: c.owner, username: 'fixture', role },
        auth_time: Math.floor(Date.now() / 1000),
      });
      await context.addCookies([
        { url: c.app, name: 'session', value, secure: true, httpOnly: true },
      ]);
    };
    const status = async (url: string) => (await page.goto(url, { waitUntil: 'commit' }))?.status();
    phase = 'anonymous check';
    assert.equal(await status(c.client + entry), 403);
    phase = 'role check';
    await cookie('user');
    assert.equal(await status(c.app + '/api/modules/orca'), 403);
    phase = 'owner and pairing';
    await cookie('admin');
    await page.goto(c.app + '/orca');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const frame = page.frameLocator('iframe[title="Orca workspace"]');
    let pairs = 0;
    let sockets = 0;
    page.on('request', (req) => {
      if (req.url() === c.app + '/api/modules/orca' && req.postDataJSON()?.action === 'pair')
        pairs++;
    });
    page.on('websocket', (socket) => {
      if (socket.url().startsWith(c.client.replace('https:', 'wss:') + '/orca/')) {
        sockets++;
        socket.on('close', () => sockets--);
      }
    });
    const devices = async () => {
      const result = await page.evaluate(async () => {
        const response = await fetch('/api/modules/orca', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'devices' }),
        });
        return (await response.json()).devices as { deviceId: string }[];
      });
      return result.map((d) => d.deviceId);
    };
    const before = await devices();
    await button('Pair browser').click();
    await button('Confirm').click();
    phase = 'project discovery';
    const beacon = frame.getByText('Beacon', { exact: true }).first();
    await beacon.waitFor({ timeout: 45000 });
    phase = 'terminal input';
    await frame.getByText('main', { exact: true }).first().click();
    const terminal = frame.locator('.xterm').first();
    await terminal.click();
    const n = Math.floor(Math.random() * 10000);
    // The pre-created Smoke terminal must contain only a disposable shell.
    await page.keyboard.type('echo BEACON_$((72+' + n + '))');
    await page.keyboard.press('Enter');
    phase = 'terminal output';
    await frame
      .getByText('BEACON_' + (72 + n), { exact: false })
      .first()
      .waitFor({ timeout: 10000 });
    phase = 'native history';
    await frame.getByRole('button', { name: 'Agents', exact: true }).click();
    await frame.getByText('All', { exact: true }).last().click();
    for (const provider of ['Codex', 'Claude', 'Gemini', 'OpenCode', 'Antigravity']) {
      phase = provider + ' history';
      await frame
        .getByText('Beaconfixture synthetic ' + provider + ' conversation', { exact: true })
        .first()
        .waitFor();
    }
    phase = 'reload';
    await button('Diagnostics').click();
    await button('Workspace').click();
    phase = 'offline recovery';
    await context.setOffline(true);
    assert.equal(
      await page.evaluate(async () => {
        try {
          await fetch('/api/modules/orca', { cache: 'no-store' });
          return false;
        } catch {
          return true;
        }
      }),
      true
    );
    await context.setOffline(false);
    const reload = async () => {
      await Promise.all([
        page.waitForEvent('framenavigated', {
          predicate: (f) => f.url().startsWith(c.client + entry),
        }),
        button('Reload').click(),
      ]);
    };
    await reload();
    await beacon.waitFor({ timeout: 45000 });
    assert.equal(pairs, 1);
    phase = 'separate tab';
    const [popup] = await Promise.all([context.waitForEvent('page'), button('New tab').click()]);
    await popup.getByText('Beacon', { exact: true }).first().waitFor({ timeout: 30000 });
    await popup.close();
    assert.equal(pairs, 1);
    phase = 'device revocation';
    const added = (await devices()).filter((id) => !before.includes(id));
    assert.ok(added.length > 0);
    await button('Settings').click();
    await button('List devices').click();
    for (const id of added) {
      await page
        .getByText(id.slice(0, 8), { exact: false })
        .locator('..')
        .getByRole('button', { name: 'Revoke' })
        .click();
      await button('Confirm').click();
      await page.getByText(id.slice(0, 8), { exact: false }).waitFor({ state: 'hidden' });
    }
    await button('Workspace').click();
    await reload();
    await frame.getByText('Connect to Orca', { exact: true }).first().waitFor({ timeout: 30000 });
    assert.equal(await beacon.isVisible(), false);
    phase = 'explicit re-pair';
    await button('Pair browser').click();
    await button('Confirm').click();
    await beacon.waitFor({ timeout: 45000 });
    assert.equal(pairs, 2);
    phase = 'resize';
    await page.setViewportSize({ width: 390, height: 844 });
    await button('Expand').click();
    await button('Exit full screen').click();
    phase = 'logout';
    assert.ok(sockets > 0);
    assert.equal(
      await page.evaluate(async () => (await fetch('/api/auth/logout', { method: 'POST' })).status),
      200
    );
    await page.waitForTimeout(12500);
    assert.equal(sockets, 0);
    assert.equal(await status(c.client + entry), 403);
    process.stdout.write(
      'Orca owner, pairing, terminal, five histories, reconnect, revocation, re-pair, resize and logout checks passed.\n'
    );
  } finally {
    await browser.close();
  }
}
void smoke().catch(() => {
  // Browser errors can include a pairing fragment or a request header.
  process.stderr.write(
    'Orca smoke failed during ' +
      phase +
      '. Check the isolated account, Beacon fixtures and HTTPS routing.\n'
  );
  process.exitCode = 1;
});
