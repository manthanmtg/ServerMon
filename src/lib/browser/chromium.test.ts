// @vitest-environment node
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { installChromium } from './chromium';

const { execFile, access } = vi.hoisted(() => ({ execFile: vi.fn(), access: vi.fn() }));
vi.mock('node:child_process', () => ({ execFile }));
vi.mock('node:fs/promises', () => ({ access, stat: async () => ({ isFile: () => true }) }));
vi.mock('playwright-core', () => ({
  chromium: { executablePath: () => '/cache/chromium-123/chrome-linux/chrome' },
}));
describe('Chromium setup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.mockRejectedValue(new Error('missing'));
  });
  it('reuses a working installation', async () => {
    access.mockResolvedValue(undefined);
    await installChromium();
    expect(execFile).not.toHaveBeenCalled();
  });
  it('shares a single download and verifies the installed executable', async () => {
    execFile.mockImplementationOnce((_node, _args, _options, done) => {
      access.mockImplementation(async (path: string) => {
        if (!path.endsWith('/chromium-123/chrome-linux/chrome')) throw new Error('missing');
      });
      done(null);
    });
    await Promise.all([installChromium(), installChromium()]);
    expect(execFile).toHaveBeenCalledOnce();
    expect(execFile.mock.calls[0][1]).toEqual([
      expect.stringMatching(/cli\.js$/),
      'install',
      'chromium',
      '--no-shell',
    ]);
  });
  it('allows another attempt if the installer exits without producing an executable', async () => {
    execFile.mockImplementation((_node, _args, _options, done) => done(null));
    await expect(installChromium()).rejects.toThrow('Chromium was not found');
    await expect(installChromium()).rejects.toThrow('Chromium was not found');
    expect(execFile).toHaveBeenCalledTimes(2);
  });
});

describe('Linux service setup', () => {
  it('uses the provisioned directory when the service user has no home', async () => {
    const { browserCache } = await import('./chromium');
    expect(browserCache('linux', 995, true, undefined)).toBe('/var/lib/servermon/bin/chromium');
    expect(browserCache('linux', 0, true, undefined)).toBe('/var/lib/servermon-browser');
    expect(browserCache('linux', 995, true, '/custom')).toBeUndefined();
    expect(browserCache('linux', 995, false, undefined)).toBeUndefined();
  });
  it.each([
    ['EACCES: permission denied, mkdir', 'permission'],
    ['ENOSPC', 'disk space'],
    ['getaddrinfo ENOTFOUND', 'DNS'],
    ['Download failed: server returned code 403', 'HTTP 403'],
    ['ETIMEDOUT', 'timed out'],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'certificate'],
    ['MODULE_NOT_FOUND', 'playwright-core'],
  ])('diagnoses %s without exposing installer output', async (reason, expected) => {
    const { installationMessage } = await import('./chromium');
    const result = installationMessage(
      Object.assign(new Error('secret header'), { stdout: reason, stderr: 'private path' })
    );
    expect(result).toContain(expected);
    expect(result).not.toMatch(/secret|private/);
  });
});
