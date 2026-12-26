/** @vitest-environment node */
import os from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WAHA_IMAGE,
  buildWahaDockerRunRequest,
  generateWahaApiKey,
  getLanBaseUrl,
  getWahaContainerName,
  getWahaDataPath,
  getWahaRoot,
  redactDockerArgs,
  sanitizeWahaSlug,
} from './paths';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('paths helpers', () => {
  it('getWahaRoot honors SERVERMON_WAHA_ROOT', () => {
    vi.stubEnv('SERVERMON_WAHA_ROOT', '/opt/waha-data');
    expect(getWahaRoot()).toBe('/opt/waha-data');
  });

  it('getWahaDataPath nests sessions under the root', () => {
    expect(getWahaDataPath('primary', '/opt/waha-data')).toBe('/opt/waha-data/primary/sessions');
  });

  it('getWahaDataPath sanitizes traversal attempts', () => {
    expect(getWahaDataPath('../../etc/passwd', '/opt/waha')).toBe('/opt/waha/etc-passwd/sessions');
  });

  it('sanitizeWahaSlug lowercases and dashes', () => {
    expect(sanitizeWahaSlug('My WAHA Server!')).toBe('my-waha-server');
    expect(sanitizeWahaSlug('   ')).toBe('waha');
  });

  it('sanitizeWahaSlug truncation cannot end with a dash', () => {
    expect(sanitizeWahaSlug('a'.repeat(70) + '-')).toMatch(/[a-z0-9]$/);
    expect(sanitizeWahaSlug('a'.repeat(63) + '-' + 'b'.repeat(10))).not.toMatch(/-$/);
  });

  it('getWahaContainerName prefixes with servermon-waha-', () => {
    expect(getWahaContainerName('Primary')).toBe('servermon-waha-primary');
  });

  it('generateWahaApiKey is 48 hex chars', () => {
    expect(generateWahaApiKey()).toMatch(/^[a-f0-9]{48}$/);
  });

  it('buildWahaDockerRunRequest builds the docker run argv', () => {
    const request = buildWahaDockerRunRequest({
      slug: 'primary',
      port: 3000,
      apiKey: 'secret',
      imageTag: 'latest',
      dataPath: '/var/lib/servermon/waha/primary/sessions',
    });
    expect(request.containerName).toBe('servermon-waha-primary');
    expect(request.image).toBe(`${WAHA_IMAGE}:latest`);
    expect(request.args).toEqual([
      'run',
      '-d',
      '--name',
      'servermon-waha-primary',
      '--restart',
      'unless-stopped',
      '-p',
      '127.0.0.1:3000:3000',
      '-v',
      '/var/lib/servermon/waha/primary/sessions:/app/.sessions',
      '-e',
      'WHATSAPP_API_KEY=secret',
      '-e',
      'WHATSAPP_DEFAULT_ENGINE=WEBJS',
      `${WAHA_IMAGE}:latest`,
    ]);
  });

  it('buildWahaDockerRunRequest honors 0.0.0.0 bind address', () => {
    const request = buildWahaDockerRunRequest({
      slug: 'primary',
      port: 3000,
      apiKey: 'secret',
      bindAddress: '0.0.0.0',
    });
    expect(request.args).toContain('-p');
    expect(request.args).toContain('0.0.0.0:3000:3000');
  });

  it('buildWahaDockerRunRequest rejects out-of-range ports', () => {
    expect(() => buildWahaDockerRunRequest({ slug: 'x', port: 70000, apiKey: 'k' })).toThrow(
      'Invalid WAHA port: 70000'
    );
  });

  it('buildWahaDockerRunRequest rejects non-integer ports', () => {
    expect(() => buildWahaDockerRunRequest({ slug: 'x', port: Number.NaN, apiKey: 'k' })).toThrow(
      'Invalid WAHA port'
    );
  });

  it('redactDockerArgs masks the API key env value', () => {
    const request = buildWahaDockerRunRequest({ slug: 'x', port: 3000, apiKey: 'topsecret' });
    const redacted = redactDockerArgs(request.args);
    expect(redacted.join(' ')).not.toContain('topsecret');
    expect(redacted).toContain('WHATSAPP_API_KEY=********');
  });

  it('redactDockerArgs masks secret-like env vars structurally', () => {
    expect(redactDockerArgs(['-e', 'FOO_TOKEN=hunter2'])).toEqual(['-e', 'FOO_TOKEN=********']);
    expect(redactDockerArgs(['-e', 'MY_DB_PASSWORD=letmein'])).toEqual([
      '-e',
      'MY_DB_PASSWORD=********',
    ]);
  });

  it('redactDockerArgs passes non-secret args through unchanged', () => {
    expect(
      redactDockerArgs(['-p', '127.0.0.1:3000:3000', '-e', 'WHATSAPP_DEFAULT_ENGINE=WEBJS'])
    ).toEqual(['-p', '127.0.0.1:3000:3000', '-e', 'WHATSAPP_DEFAULT_ENGINE=WEBJS']);
  });

  it('getLanBaseUrl picks the first external IPv4 address', () => {
    vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      lo0: [
        {
          address: '127.0.0.1',
          family: 'IPv4',
          internal: true,
          netmask: '255.0.0.0',
          mac: '00:00:00:00:00:00',
          cidr: '127.0.0.1/8',
        },
      ],
      en0: [
        {
          address: 'fe80::1',
          family: 'IPv6',
          internal: false,
          netmask: 'ffff:ffff:ffff:ffff::',
          mac: '00:00:00:00:00:00',
          cidr: 'fe80::1/64',
          scopeid: 0,
        },
        {
          address: '192.168.1.20',
          family: 'IPv4',
          internal: false,
          netmask: '255.255.255.0',
          mac: '00:00:00:00:00:00',
          cidr: '192.168.1.20/24',
        },
        {
          address: 'fe80::2',
          family: 'IPv6',
          internal: false,
          netmask: 'ffff:ffff:ffff:ffff::',
          mac: '00:00:00:00:00:00',
          cidr: 'fe80::2/64',
          scopeid: 0,
        },
      ],
      utun5: [
        {
          address: '10.8.0.2',
          family: 'IPv4',
          internal: false,
          netmask: '255.255.255.0',
          mac: '00:00:00:00:00:00',
          cidr: '10.8.0.2/24',
        },
      ],
    });
    expect(getLanBaseUrl(3000)).toBe('http://192.168.1.20:3000');
  });

  it('getLanBaseUrl falls back to localhost when no external IPv4 exists', () => {
    vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      lo0: [
        {
          address: '127.0.0.1',
          family: 'IPv4',
          internal: true,
          netmask: '255.0.0.0',
          mac: '00:00:00:00:00:00',
          cidr: '127.0.0.1/8',
        },
      ],
      utun5: [
        {
          address: 'fe80::1',
          family: 'IPv6',
          internal: false,
          netmask: 'ffff:ffff:ffff:ffff::',
          mac: '00:00:00:00:00:00',
          cidr: 'fe80::1/64',
          scopeid: 0,
        },
      ],
    });
    expect(getLanBaseUrl(3000)).toBe('http://localhost:3000');
  });

  it('getLanBaseUrl falls back to localhost with empty interfaces', () => {
    vi.spyOn(os, 'networkInterfaces').mockReturnValue({});
    expect(getLanBaseUrl(3000)).toBe('http://localhost:3000');
  });
});
