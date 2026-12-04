/** @vitest-environment node */
import { describe, expect, it, afterEach, vi } from 'vitest';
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

afterEach(() => vi.unstubAllEnvs());

describe('paths helpers', () => {
  it('getWahaRoot honors SERVERMON_WAHA_ROOT', () => {
    vi.stubEnv('SERVERMON_WAHA_ROOT', '/opt/waha-data');
    expect(getWahaRoot()).toBe('/opt/waha-data');
  });

  it('getWahaDataPath nests sessions under the root', () => {
    expect(getWahaDataPath('primary', '/opt/waha-data')).toBe('/opt/waha-data/primary/sessions');
  });

  it('sanitizeWahaSlug lowercases and dashes', () => {
    expect(sanitizeWahaSlug('My WAHA Server!')).toBe('my-waha-server');
    expect(sanitizeWahaSlug('   ')).toBe('waha');
  });

  it('getWahaContainerName prefixes with servermon-waha-', () => {
    expect(getWahaContainerName('Primary')).toBe('servermon-waha-primary');
  });

  it('generateWahaApiKey is 48 hex chars', () => {
    expect(generateWahaApiKey()).toMatch(/^[a-f0-9]{48}$/);
  });

  it('buildWahaDockerRunRequest builds the docker run argv', () => {
    const request = buildWahaDockerRunRequest({
      slug: 'primary', port: 3000, apiKey: 'secret', imageTag: 'latest',
      dataPath: '/var/lib/servermon/waha/primary/sessions',
    });
    expect(request.containerName).toBe('servermon-waha-primary');
    expect(request.image).toBe(`${WAHA_IMAGE}:latest`);
    expect(request.args).toEqual([
      'run', '-d',
      '--name', 'servermon-waha-primary',
      '--restart', 'unless-stopped',
      '-p', '127.0.0.1:3000:3000',
      '-v', '/var/lib/servermon/waha/primary/sessions:/app/.sessions',
      '-e', 'WHATSAPP_API_KEY=secret',
      '-e', 'WHATSAPP_DEFAULT_ENGINE=WEBJS',
      `${WAHA_IMAGE}:latest`,
    ]);
  });

  it('buildWahaDockerRunRequest honors 0.0.0.0 bind address', () => {
    const request = buildWahaDockerRunRequest({
      slug: 'primary', port: 3000, apiKey: 'secret', bindAddress: '0.0.0.0',
    });
    expect(request.args).toContain('-p');
    expect(request.args).toContain('0.0.0.0:3000:3000');
  });

  it('redactDockerArgs masks the API key env value', () => {
    const request = buildWahaDockerRunRequest({ slug: 'x', port: 3000, apiKey: 'topsecret' });
    const redacted = redactDockerArgs(request.args);
    expect(redacted.join(' ')).not.toContain('topsecret');
    expect(redacted).toContain('WHATSAPP_API_KEY=********');
  });

  it('getLanBaseUrl falls back to localhost', () => {
    expect(getLanBaseUrl(3000)).toMatch(/^http:\/\/(localhost|[^:]+):3000$/);
  });
});
