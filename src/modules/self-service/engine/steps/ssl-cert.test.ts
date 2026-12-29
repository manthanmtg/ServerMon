/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockExecFile, mockMkdir, mockRm } = vi.hoisted(() => ({
  mockExecFile: vi.fn(),
  mockMkdir: vi.fn(),
  mockRm: vi.fn(),
}));

vi.mock('node:child_process', () => ({
  execFile: mockExecFile,
}));

vi.mock('node:fs/promises', () => ({
  mkdir: mockMkdir,
  rm: mockRm,
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import { rollbackSslCert, runSslCertSetup } from './ssl-cert';

type ExecFileCallback = (error: Error | null, result?: { stdout: string; stderr: string }) => void;

function mockExecSuccess(stdout = '', stderr = '') {
  mockExecFile.mockImplementationOnce(
    (_file: string, _args: string[], _opts: unknown, callback: ExecFileCallback) => {
      callback(null, { stdout, stderr });
    }
  );
}

function mockExecFailure(error: Error & { stdout?: string; stderr?: string }) {
  mockExecFile.mockImplementationOnce(
    (_file: string, _args: string[], _opts: unknown, callback: ExecFileCallback) => {
      callback(error);
    }
  );
}

function collectLogs() {
  const lines: string[] = [];
  return {
    lines,
    onLog: (line: string) => lines.push(line),
  };
}

describe('ssl-cert step', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMkdir.mockResolvedValue(undefined);
    mockRm.mockResolvedValue(undefined);
  });

  it('skips provisioning when mode is none even without running commands', async () => {
    const { lines, onLog } = collectLogs();

    const result = await runSslCertSetup('example.com; whoami', 'none', onLog);

    expect(result).toEqual({
      success: true,
      skipped: true,
      logs: ['SSL disabled — skipping certificate provisioning.'],
    });
    expect(lines).toEqual(['SSL disabled — skipping certificate provisioning.']);
    expect(mockExecFile).not.toHaveBeenCalled();
  });

  it.each([
    'example.com; id',
    '$(whoami).example.com',
    '../../etc/passwd',
    '-d',
    '*.example.com',
    'example.com/O=evil',
    '   ',
    `${'a'.repeat(64)}.example.com`,
  ])('rejects invalid or injection-like domain %j before executing commands', async (domain) => {
    const { onLog } = collectLogs();

    const result = await runSslCertSetup(domain, 'letsencrypt', onLog);
    const selfSignedResult = await runSslCertSetup(domain, 'self-signed', onLog);
    await rollbackSslCert(domain, onLog);

    expect(result.success).toBe(false);
    expect(result.error).toBe('Invalid domain name for SSL certificate provisioning.');
    expect(selfSignedResult.success).toBe(false);
    expect(selfSignedResult.error).toBe('Invalid domain name for SSL certificate provisioning.');
    expect(mockExecFile).not.toHaveBeenCalled();
    expect(mockMkdir).not.toHaveBeenCalled();
    expect(mockRm).not.toHaveBeenCalled();
  });

  it('invokes certbot with explicit argv array for normalized valid domain', async () => {
    mockExecSuccess('/usr/bin/certbot\n');
    mockExecSuccess('Certificate issued\n');
    const { lines, onLog } = collectLogs();

    const result = await runSslCertSetup('  App.Example.COM  ', 'letsencrypt', onLog);

    expect(result.success).toBe(true);
    expect(mockExecFile).toHaveBeenNthCalledWith(
      1,
      'which',
      ['certbot'],
      expect.objectContaining({ timeout: 10_000 }),
      expect.any(Function)
    );
    expect(mockExecFile).toHaveBeenNthCalledWith(
      2,
      'certbot',
      [
        '--nginx',
        '-d',
        'app.example.com',
        '--non-interactive',
        '--agree-tos',
        '--register-unsafely-without-email',
      ],
      expect.objectContaining({ timeout: 300_000 }),
      expect.any(Function)
    );
    expect(lines).toContain("SSL certificate provisioned for app.example.com via Let's Encrypt.");
  });

  it('returns failure when certbot is missing', async () => {
    mockExecFailure(new Error('not found'));
    const { onLog } = collectLogs();

    const result = await runSslCertSetup('app.example.com', 'letsencrypt', onLog);

    expect(result.success).toBe(false);
    expect(result.error).toBe("certbot not found — cannot provision Let's Encrypt certificate.");
    expect(mockExecFile).toHaveBeenCalledTimes(1);
  });

  it('creates cert directory and invokes openssl without a shell for self-signed mode', async () => {
    mockExecSuccess('', 'generated\n');
    const { lines, onLog } = collectLogs();

    const result = await runSslCertSetup('localhost', 'self-signed', onLog);

    expect(result.success).toBe(true);
    expect(mockMkdir).toHaveBeenCalledWith('/etc/ssl/self-signed', { recursive: true });
    expect(mockExecFile).toHaveBeenCalledWith(
      'openssl',
      [
        'req',
        '-x509',
        '-nodes',
        '-days',
        '365',
        '-newkey',
        'rsa:2048',
        '-keyout',
        '/etc/ssl/self-signed/localhost.key',
        '-out',
        '/etc/ssl/self-signed/localhost.crt',
        '-subj',
        '/CN=localhost/O=ServerMon Self-Signed',
      ],
      expect.objectContaining({ timeout: 300_000 }),
      expect.any(Function)
    );
    expect(lines).toContain('Self-signed SSL certificate generated for localhost.');
  });

  it('rolls back certbot and self-signed files using explicit argv and fs.rm', async () => {
    mockExecSuccess('/usr/bin/certbot\n');
    mockExecSuccess('Deleted\n');
    const { onLog } = collectLogs();

    await rollbackSslCert('app.example.com', onLog);

    expect(mockExecFile).toHaveBeenNthCalledWith(
      2,
      'certbot',
      ['delete', '--cert-name', 'app.example.com', '--non-interactive'],
      expect.objectContaining({ timeout: 300_000 }),
      expect.any(Function)
    );
    expect(mockRm).toHaveBeenCalledWith('/etc/ssl/self-signed/app.example.com.key', {
      force: true,
    });
    expect(mockRm).toHaveBeenCalledWith('/etc/ssl/self-signed/app.example.com.crt', {
      force: true,
    });
  });

  it('continues removing self-signed files when certbot delete fails during rollback', async () => {
    mockExecSuccess('/usr/bin/certbot\n');
    mockExecFailure(new Error('cert not found'));
    const { onLog } = collectLogs();

    await expect(rollbackSslCert('app.example.com', onLog)).resolves.toBeUndefined();

    expect(mockRm).toHaveBeenCalledWith('/etc/ssl/self-signed/app.example.com.key', {
      force: true,
    });
    expect(mockRm).toHaveBeenCalledWith('/etc/ssl/self-signed/app.example.com.crt', {
      force: true,
    });
  });
});
