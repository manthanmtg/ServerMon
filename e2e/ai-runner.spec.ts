import { expect, test } from '@playwright/test';
import { config as loadEnv } from 'dotenv';
import { encrypt } from '../src/lib/session-core';

loadEnv({ path: '.env.local' });

const now = new Date().toISOString();
const dates = { createdAt: now, updatedAt: now };
const profile = {
  ...dates,
  _id: 'fixture-profile',
  name: 'Release reviewer',
  slug: 'release-reviewer',
  agentType: 'codex',
  invocationTemplate: 'fixture-review',
  defaultTimeout: 30,
  maxTimeout: 120,
  shell: '/bin/bash',
  requiresTTY: false,
  env: {},
  enabled: true,
  locked: false,
};
const workspace = {
  ...dates,
  _id: 'fixture-workspace',
  name: 'Release workspace',
  path: '/srv/release-workspace',
  blocking: true,
  enabled: true,
};
const prompt = {
  ...dates,
  _id: 'fixture-prompt',
  name: 'Release checklist',
  type: 'inline',
  content: 'Review the deployment.\n\nReport every failed check with its source.',
  tags: ['release', 'review'],
  attachments: [],
};
const run = {
  ...dates,
  _id: 'fixture-run',
  promptId: prompt._id,
  promptContent: prompt.content,
  agentProfileId: profile._id,
  workingDirectory: workspace.path,
  command: 'fixture-review --workspace /srv/release-workspace',
  status: 'completed',
  triggeredBy: 'manual',
  startedAt: now,
  queuedAt: now,
  durationSeconds: 12,
  exitCode: 0,
};
const output = {
  ...run,
  rawOutput: 'Captured result\n' + 'unbroken-output-token'.repeat(150),
  stdout: 'Captured stdout',
  stderr: 'Captured stderr',
};
const schedule = {
  ...dates,
  _id: 'fixture-schedule',
  name: 'Hourly release check',
  promptId: prompt._id,
  agentProfileId: profile._id,
  workspaceId: workspace._id,
  workingDirectory: workspace.path,
  timeout: 30,
  retries: 1,
  cronExpression: '0 * * * *',
  enabled: true,
  nextRunTime: new Date(Date.now() + 90 * 60_000).toISOString(),
};
const flow = {
  ...dates,
  _id: 'fixture-flow',
  name: 'Release pipeline',
  mode: 'sequential',
  status: 'completed',
  currentIndex: 0,
  items: [
    { _id: 'step-one', name: 'Review deployment', status: 'completed', runId: run._id },
    { _id: 'step-two', name: 'Publish report', status: 'skipped' },
  ],
};
const settings = {
  schedulesGloballyEnabled: true,
  autoflowMode: 'sequential',
  artifactBaseDir: '/tmp/fixture',
  maxConcurrentRuns: 3,
  historyRetentionDays: 90,
  mongoRetentionDays: 30,
  artifactRetentionDays: 90,
  defaultArtifactBaseDir: '/tmp/fixture',
  defaultMaxConcurrentRuns: 3,
  defaultHistoryRetentionDays: 90,
  defaultMongoRetentionDays: 30,
  defaultArtifactRetentionDays: 90,
};

function logEntry(id: number, message: string) {
  return {
    id: `fixture-log-${id}`,
    sessionId: 'fixture-session',
    timestamp: new Date(Date.now() + id * 1000).toISOString(),
    level: 'info',
    component: 'worker',
    event: 'run.output',
    message,
    pid: 12,
    data: { workspace: workspace.path },
  };
}

test.beforeEach(async ({ context, page, baseURL }) => {
  const session = await encrypt({
    user: { id: 'admin', username: 'admin', role: 'admin' },
    expires: new Date(Date.now() + 3600_000),
  });
  await context.addCookies([{ name: 'session', value: session, url: baseURL!, httpOnly: true }]);
  await page.addInitScript(() => {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        const style = document.createElement('style');
        style.textContent = 'nextjs-portal { display: none !important; }';
        document.head.append(style);
      },
      { once: true }
    );
    class FixtureEventSource {
      onopen?: () => void;
      onmessage?: (event: MessageEvent) => void;
      onerror?: () => void;
      emit = (event: Event) => {
        this.onmessage?.(
          new MessageEvent('message', { data: JSON.stringify((event as CustomEvent).detail) })
        );
      };
      reconnect = (event: Event) => {
        if ((event as CustomEvent<string>).detail === 'offline') this.onerror?.();
        else this.onopen?.();
      };
      constructor() {
        window.addEventListener('fixture-runner-log', this.emit);
        window.addEventListener('fixture-runner-connection', this.reconnect);
        setTimeout(() => this.onopen?.(), 0);
      }
      close() {
        window.removeEventListener('fixture-runner-log', this.emit);
        window.removeEventListener('fixture-runner-connection', this.reconnect);
      }
    }
    window.EventSource = FixtureEventSource as unknown as typeof EventSource;
  });
  let schedules = [schedule];
  let flows = [flow];
  let workspaceRecord = workspace;
  await context.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const prefix = '/api/modules/ai-runner/';
    const routeName = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
    const method = route.request().method();
    if (routeName === 'autoflows' && method === 'POST') {
      const draft = route.request().postDataJSON();
      flows = [
        {
          ...flow,
          _id: 'created-flow',
          name: draft.name,
          status: draft.startImmediately ? 'running' : 'draft',
          items: draft.items,
        },
        ...flows,
      ];
      return route.fulfill({ json: flows[0] });
    }
    if (routeName === 'schedules/fixture-schedule/toggle') {
      schedules = schedules.map((record) => ({ ...record, enabled: !record.enabled }));
      return route.fulfill({ json: schedules[0] });
    }
    if (routeName === 'schedules/bulk-update') {
      const { updates } = route.request().postDataJSON();
      schedules = schedules.map((record) => ({
        ...record,
        ...updates.find((entry: { id: string }) => entry.id === record._id),
      }));
      return route.fulfill({ json: { schedules, updatedCount: updates.length } });
    }
    if (routeName === 'workspaces/fixture-workspace' && method === 'PUT') {
      workspaceRecord = { ...workspaceRecord, ...route.request().postDataJSON() };
      return route.fulfill({ json: workspaceRecord });
    }
    if (routeName === 'run' || routeName === 'profiles/fixture-profile/test') {
      return route.fulfill({ json: run });
    }
    const responses: Record<string, unknown> = {
      profiles: [profile],
      workspaces: [workspaceRecord],
      prompts: [prompt],
      'prompt-templates': [
        {
          ...dates,
          _id: 'report',
          name: 'Daily report',
          content: 'Summarize <YOUR_PROMPT> for <DATE> and archive under <DATE>',
          tags: [],
        },
      ],
      directories: { directories: [workspace.path] },
      autoflows: flows,
      schedules,
      settings,
      runs: { runs: [run], total: 1 },
      'runs/fixture-run': output,
      'runs/active': [],
      logs: {
        filePath: '/tmp/fixture/runner.jsonl',
        sessionId: 'fixture-session',
        entries: Array.from({ length: 45 }, (_, i) => logEntry(i, `Worker event ${i}`)),
      },
    };
    if (routeName && !(routeName in responses))
      return route.fulfill({ status: 404, json: { error: 'Fixture not found' } });
    if (routeName) return route.fulfill({ json: responses[routeName] });
    if (pathname.endsWith('/diagnostics')) {
      return route.fulfill({
        json: {
          runtime: { kind: 'systemd', scheduleReliability: 'reboot-safe' },
          process: { platform: 'linux' },
        },
      });
    }
    if (pathname.endsWith('/branding'))
      return route.fulfill({ json: { pageTitle: 'ServerMon', logoBase64: '' } });
    return route.fulfill({ json: {} });
  });
});

test('opens mobile run output directly and restores history filters and focus', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile);
  let sendOutput: () => void = () => undefined;
  const holdOutput = new Promise<void>((resolve) => {
    sendOutput = resolve;
  });
  await page.route('**/api/modules/ai-runner/runs/fixture-run', async (route) => {
    await holdOutput;
    return route.fulfill({ json: output });
  });
  await page.goto('/ai-runner');
  await page
    .getByRole('navigation', { name: 'AI Runner', exact: true })
    .getByRole('button', { name: 'Runs' })
    .click();
  await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('completed');
  await page.getByRole('button', { name: 'Show runs' }).click();
  const card = page.getByRole('button', { name: /Release checklist.*completed/i });
  await card.click();
  await expect(page).toHaveURL(/tab=history.*run=fixture-run.*section=output/);
  const reader = page.getByRole('dialog', { name: 'Release checklist' });
  await expect(reader.getByRole('log')).toHaveText('Loading captured output…');
  sendOutput();
  await expect(reader.getByRole('log')).toContainText('Captured result');
  await expect
    .poll(() =>
      reader.evaluate((element) => {
        const frame = element.getBoundingClientRect();
        return [Math.round(frame.left), Math.round(frame.width - window.innerWidth)];
      })
    )
    .toEqual([0, 0]);
  await reader.getByLabel('Output stream').selectOption('stderr');
  await expect(reader.getByRole('log')).toHaveText('Captured stderr');
  await reader.getByLabel('Output actions').click();
  const downloadEvent = page.waitForEvent('download');
  await reader.getByRole('button', { name: 'Download tail' }).click();
  expect((await downloadEvent).suggestedFilename()).toBe('ai-run-fixture-run-stderr.log');
  await reader.getByLabel('Output actions').click();
  await reader.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(reader.getByText(run.command, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/section=command/);
  await reader.getByRole('button', { name: 'Close Release checklist' }).click();
  await expect(page).toHaveURL(/\?tab=history$/);
  await expect(card).toBeFocused();
  await expect(page.getByRole('button', { name: 'Filters (1)' })).toBeVisible();
  await page.goForward();
  await expect(reader.getByText(run.command, { exact: true })).toBeVisible();
});

test('loads a linked run without history and offers a way back from missing output', async ({
  page,
}) => {
  await page.goto('/ai-runner?tab=logs&run=fixture-run&section=output');
  const reader = page.getByRole('dialog', { name: 'Release checklist' });
  await expect(reader.getByRole('log')).toContainText('Captured result');
  await reader.getByRole('button', { name: 'Close Release checklist' }).click();
  await expect(page).toHaveURL(/\?tab=logs$/);
  await page.goto('/ai-runner?tab=history&run=retained-away');
  await expect(page.getByRole('dialog', { name: 'Run unavailable' })).toContainText(
    'no longer available'
  );
});

test('refreshes active output and applies the terminal snapshot', async ({ page }) => {
  let completed = false;
  let snapshots = 0;
  await page.route('**/api/modules/ai-runner/runs/fixture-run', (route) => {
    snapshots += 1;
    return route.fulfill({
      json: {
        ...output,
        status: completed ? 'completed' : 'running',
        rawOutput: completed ? 'Final captured output' : 'Live captured output',
      },
    });
  });
  await page.goto('/ai-runner?tab=history&run=fixture-run&section=output');
  const reader = page.getByRole('dialog', { name: 'Release checklist' });
  await expect(reader.getByRole('log')).toHaveText('Live captured output');
  completed = true;
  await expect(reader.getByRole('log')).toHaveText('Final captured output');
  expect(snapshots).toBeGreaterThanOrEqual(2);
});

test('builds an AutoFlow from a saved prompt and inspects a completed step in place', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile);
  await page.goto('/ai-runner?tab=prompts');
  await page.getByRole('button', { name: 'Release checklist', exact: false }).first().click();
  const preview = page.getByRole('dialog', { name: 'Release checklist' });
  await expect(preview.getByText('Report every failed check', { exact: false })).toBeVisible();
  await preview.getByRole('button', { name: 'Use in AutoFlow' }).click();
  await expect(page.getByLabel('Select saved prompt')).toHaveValue(prompt._id);
  await expect(page.getByLabel('Prompt', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run now' })).toBeInViewport();
  await page.getByRole('button', { name: 'Advanced settings' }).click();
  await page.getByLabel('Flow name').fill('Mobile release review');
  const request = page.waitForRequest(
    (value) => value.url().endsWith('/autoflows') && value.method() === 'POST'
  );
  await page.getByRole('button', { name: 'Run now' }).click();
  expect((await request).postDataJSON()).toMatchObject({
    name: 'Mobile release review',
    startImmediately: true,
    items: [{ promptId: prompt._id }],
  });
  await expect(page.getByRole('heading', { name: 'Mobile release review' })).toBeVisible();
  await page.getByText('Release pipeline', { exact: true }).click();
  await page.getByRole('button', { name: 'Open output for Review deployment' }).click();
  const reader = page.getByRole('dialog', { name: 'Release checklist' });
  await expect(reader.getByRole('log')).toContainText('Captured result');
  await reader.getByRole('button', { name: 'Close Release checklist' }).click();
  await expect(
    page.getByRole('button', { name: 'Open output for Review deployment' })
  ).toBeVisible();
  await expect(page).toHaveURL(/\?tab=autoflow-runs$/);
});

test('holds the system log reading position while new events arrive', async ({ page }) => {
  await page.goto('/ai-runner?tab=logs');
  const viewport = page.getByRole('region', { name: 'System log entries' });
  await expect(viewport.getByText('Worker event 44', { exact: true })).toBeAttached();
  await expect
    .poll(() => viewport.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop))
    .toBeLessThan(4);
  await viewport.evaluate((node) => {
    node.scrollTop = 90;
  });
  await expect(page.getByText('Reading earlier entries')).toBeVisible();
  const previous = await viewport.evaluate((node) => node.scrollTop);
  await page.evaluate(
    (entry) => window.dispatchEvent(new CustomEvent('fixture-runner-log', { detail: entry })),
    logEntry(99, 'Fresh streamed event')
  );
  await expect(viewport.getByText('Fresh streamed event', { exact: true })).toBeAttached();
  expect(await viewport.evaluate((node) => node.scrollTop)).toBeCloseTo(previous, 0);
  await page.getByRole('button', { name: 'Jump to latest' }).click();
  await expect
    .poll(() => viewport.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop))
    .toBeLessThan(4);
});

test('keeps the new system log session when a late tail response carries the old session', async ({
  page,
}) => {
  await page.goto('/ai-runner?tab=logs');
  await expect(page.getByText('Worker event 44', { exact: true })).toBeAttached();
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('fixture-runner-connection', { detail: 'offline' }))
  );
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  await expect(page.getByText('Worker event 44', { exact: true })).toBeAttached();
  const tail = page.waitForResponse((response) => response.url().includes('/logs?limit='));
  await page.evaluate(
    (entry) => {
      window.dispatchEvent(new CustomEvent('fixture-runner-log', { detail: entry }));
    },
    { ...logEntry(100, 'First event after restart'), sessionId: 'new-fixture-session' }
  );
  await tail;
  await expect(page.getByText('First event after restart', { exact: true })).toBeVisible();
  await expect(page.getByText('Worker event 44', { exact: true })).toHaveCount(0);
});

test('saves a template and restores the individual variables when editing the draft', async ({
  page,
}) => {
  await page.goto('/ai-runner');
  await expect(page.getByLabel('Flow name')).toBeHidden();
  await expect(page.getByLabel('Prompt', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run now' })).toBeInViewport();
  await page.getByRole('button', { name: 'Prompt template' }).click();
  await page.getByLabel('Select template').selectOption('report');
  await page.getByLabel('<YOUR_PROMPT>').fill('release notes');
  await expect(page.getByRole('button', { name: 'Run now' })).toBeDisabled();
  await page.getByLabel('<DATE>').fill('today');
  await page.getByText('Preview resolved prompt').click();
  await expect(
    page.getByText('Summarize release notes for today and archive under today')
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Daily report' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await expect(page.getByLabel('<YOUR_PROMPT>')).toHaveValue('release notes');
  await expect(page.getByLabel('<DATE>')).toHaveValue('today');
});

test('edits and reorders steps before saving a draft', async ({ page }) => {
  await page.goto('/ai-runner');
  await page.getByRole('button', { name: 'Advanced settings' }).click();
  await page.getByLabel('Flow name').fill('Multi-step draft');
  await page.getByLabel('Prompt', { exact: true }).fill('First mobile step');
  await page.getByRole('button', { name: 'Add step', exact: true }).click();
  await page.getByLabel('Prompt', { exact: true }).fill('Second mobile step');
  await page.getByRole('button', { name: 'Move step 2 up' }).click();
  await page.getByRole('button', { name: 'Duplicate step 1' }).click();
  await page.getByRole('button', { name: 'Remove step 2' }).click();
  await page.getByRole('button', { name: 'Edit step 1' }).click();
  await expect(page.getByLabel('Prompt', { exact: true })).toHaveValue('Second mobile step');
  await page.getByLabel('Prompt', { exact: true }).fill('Revised second mobile step');
  const request = page.waitForRequest(
    (value) => value.url().endsWith('/autoflows') && value.method() === 'POST'
  );
  await page.getByRole('button', { name: 'Save draft' }).click();
  expect((await request).postDataJSON()).toMatchObject({
    name: 'Multi-step draft',
    startImmediately: false,
    items: [
      { promptContent: 'Revised second mobile step' },
      { promptContent: 'First mobile step' },
    ],
  });
  await expect(page.getByRole('heading', { name: 'Multi-step draft' })).toBeVisible();
});

test('duplicates a profile into an editable create dialog and saves it separately', async ({
  page,
}) => {
  const profiles = [profile];
  await page.route('**/api/modules/ai-runner/profiles', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const created = { ...request.postDataJSON(), ...dates, _id: 'copied-profile', locked: false };
      profiles.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    return route.fulfill({ json: profiles });
  });
  await page.goto('/ai-runner?tab=settings&settings=profiles');
  const duplicate = page.getByRole('button', {
    name: `Duplicate profile ${profile.name}`,
    exact: true,
  });
  await duplicate.click();
  const dialog = page.getByRole('dialog', { name: 'Create profile' });
  await expect(dialog.getByRole('textbox', { name: /^Invocation Template/i })).toHaveValue(
    profile.invocationTemplate
  );
  const name = dialog.getByRole('textbox', { name: /^Name/i });
  await expect(name).toHaveValue('Release reviewer Copy');
  await expect(dialog.getByRole('textbox', { name: /^Slug/i })).toHaveValue(
    'release-reviewer-copy'
  );
  await name.fill('Discarded draft');
  await dialog.getByRole('button', { name: 'Close profile modal' }).click();
  await expect(dialog).toBeHidden();
  expect(profiles).toHaveLength(1);
  await duplicate.click();
  await expect(name).toHaveValue('Release reviewer Copy');
  await name.fill('Review on staging');
  await dialog.getByRole('button', { name: 'Create profile' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Review on staging' })).toBeVisible();
  await expect(page.getByRole('heading', { name: profile.name, exact: true })).toBeVisible();
  expect(profiles).toHaveLength(2);
});

test('opens mobile schedule tools, bulk editing, and profile test output', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile);
  await page.goto('/ai-runner?tab=schedules');
  await expect(page.getByRole('heading', { name: schedule.name })).toBeInViewport();
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 380 });
  await page.getByRole('button', { name: 'New schedule' }).click();
  const scheduleEditor = page.getByRole('dialog', { name: 'Create schedule', exact: true });
  await scheduleEditor.getByLabel('Name', { exact: true }).fill('Short viewport draft');
  await expect(
    scheduleEditor.getByRole('button', { name: 'Create schedule', exact: true })
  ).toBeInViewport();
  await scheduleEditor.getByRole('button', { name: 'Close schedule modal' }).click();
  await page.setViewportSize(size);
  await page.getByRole('button', { name: 'Schedule tools' }).click();
  await page.getByRole('button', { name: 'Bulk edit schedules' }).click();
  const bulk = page.getByRole('dialog', { name: 'Multi Schedule Editor' });
  await bulk.getByText(schedule.name, { exact: true }).click();
  await bulk.getByLabel(`${schedule.name} retries`).fill('3');
  await bulk.getByRole('button', { name: 'Save changes' }).click();
  await expect(bulk).toBeHidden();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Enable', exact: true })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'AI Runner', exact: true })
    .getByRole('button', { name: 'More' })
    .click();
  await page
    .getByRole('dialog', { name: 'More in AI Runner' })
    .getByRole('button', { name: 'Settings' })
    .click();
  await page.getByRole('button', { name: 'Profiles 1 enabled' }).click();
  await expect(page.getByRole('heading', { name: profile.name })).toBeVisible();
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('log')).toContainText('Captured result');
  await page.getByRole('dialog').getByRole('button', { name: 'Close Release checklist' }).click();
  await expect(page).toHaveURL(/tab=settings&settings=profiles$/);
  await page.getByRole('button', { name: 'All settings' }).click();
  await page.getByRole('button', { name: 'Workspaces 1 configured' }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const workspaceEditor = page.getByRole('dialog', { name: 'Edit workspace' });
  await workspaceEditor.getByLabel('Workspace Name').fill('Updated release workspace');
  await workspaceEditor.getByLabel('Run in', { exact: true }).selectOption('copy');
  await expect(workspaceEditor.getByLabel('Blocking workspace')).toBeChecked();
  await workspaceEditor.getByRole('button', { name: 'Save Workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Updated release workspace' })).toBeVisible();
  await expect(page.getByText('Temporary Copy', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(workspaceEditor.getByLabel('Run in', { exact: true })).toHaveValue('copy');
});

test('reflows every mobile tab at 320 and 430 CSS pixels', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const widths = [320, 430];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 664 });
    for (const tab of [
      'autoflows',
      'history',
      'autoflow-runs',
      'prompts',
      'schedules',
      'logs',
      'settings',
    ]) {
      await page.goto(`/ai-runner?tab=${tab}`);
      await expect(page.getByRole('navigation', { name: 'AI Runner', exact: true })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow, `${tab} at ${width}px`).toBeLessThanOrEqual(0);
    }
  }
});

test('reviews a configuration conflict before applying a mobile import', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile);
  const resources = [
    'settings',
    'profiles',
    'workspaces',
    'prompts',
    'promptTemplates',
    'schedules',
  ];
  const conflict = {
    resource: 'prompts',
    key: prompt.name,
    label: prompt.name,
    incomingSummary: 'Updated instructions',
  };
  const preview = {
    valid: true,
    conflicts: [conflict],
    missingReferences: [],
    resources: Object.fromEntries(
      resources.map((resource) => [
        resource,
        { incoming: Number(resource === 'prompts'), conflicts: Number(resource === 'prompts') },
      ])
    ),
  };
  await page.route('**/api/modules/ai-runner/bundle/import?*', (route) => {
    const mode = new URL(route.request().url()).searchParams.get('mode');
    return route.fulfill({
      json:
        mode === 'preview'
          ? preview
          : {
              ...preview,
              imported: Object.fromEntries(
                resources.map((resource) => [
                  resource,
                  { created: 0, updated: Number(resource === 'prompts'), skipped: 0 },
                ])
              ),
            },
    });
  });
  await page.goto('/ai-runner?tab=settings&settings=bundle');
  await page.getByRole('button', { name: 'Import AI Runner', exact: true }).click();
  const importer = page.getByRole('dialog', { name: 'Import AI Runner' });
  await expect(importer.getByRole('button', { name: 'Apply Import' })).toHaveCount(0);
  await importer.getByLabel('Import JSON').fill(
    JSON.stringify({
      kind: 'servermon.ai-runner.bundle',
      version: 1,
      exportedAt: now,
      resources: { prompts: [prompt] },
    })
  );
  await importer.getByRole('button', { name: 'Preview Import' }).click();
  await expect(importer.getByText('Conflict decisions')).toBeVisible();
  await importer.getByRole('button', { name: 'Overwrite' }).click();
  const request = page.waitForRequest((value) => value.url().includes('/bundle/import?mode=apply'));
  await importer.getByRole('button', { name: 'Apply Import' }).click();
  expect((await request).postDataJSON()).toMatchObject({
    decisions: [{ resource: 'prompts', key: prompt.name, overwrite: true }],
  });
  await expect(importer.getByText('Configuration applied')).toBeVisible();
  await expect(importer.getByRole('button', { name: 'Apply Import' })).toBeDisabled();
});

test('keeps the desktop History table and summary-first drawer', async ({ page, isMobile }) => {
  test.skip(isMobile);
  await page.goto('/ai-runner?tab=history');
  const row = page.getByRole('row').filter({ hasText: prompt.name });
  await expect(row).toBeVisible();
  await row.click();
  const reader = page.getByRole('dialog', { name: prompt.name });
  await expect(reader.getByText('Exit code', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/section=summary/);
});
