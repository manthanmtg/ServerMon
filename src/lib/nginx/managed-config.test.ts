/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deleteManagedConfig, writeManagedConfig } from './managed-config';

const originalManagedDir = process.env.NGINX_MANAGED_DIR;

afterEach(() => {
  if (originalManagedDir === undefined) {
    delete process.env.NGINX_MANAGED_DIR;
  } else {
    process.env.NGINX_MANAGED_DIR = originalManagedDir;
  }
});

describe('writeManagedConfig', () => {
  it('writes a managed file after a successful nginx config test', async () => {
    const writes: Array<{ path: string; content: string }> = [];
    const result = await writeManagedConfig(
      { fileName: 'app.conf', content: 'server { listen 80; server_name app.example.com; }' },
      {
        managedDir: '/etc/nginx/servermon',
        mkdir: vi.fn(),
        readFile: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' })),
        writeFile: vi.fn(async (path: string, content: string) => {
          writes.push({ path, content });
        }),
        unlink: vi.fn(),
        testConfig: vi.fn(async () => ({ success: true, output: 'syntax is ok' })),
      }
    );

    expect(result.ok).toBe(true);
    expect(result.path).toBe('/etc/nginx/servermon/app.conf');
    expect(writes).toEqual([
      {
        path: '/etc/nginx/servermon/app.conf',
        content: 'server { listen 80; server_name app.example.com; }',
      },
    ]);
  });

  it('rolls back to the previous content when nginx config test fails', async () => {
    const writeFile = vi.fn(async () => undefined);

    const result = await writeManagedConfig(
      { fileName: 'app.conf', content: 'broken config' },
      {
        managedDir: '/etc/nginx/servermon',
        mkdir: vi.fn(),
        readFile: vi.fn(async () => 'previous config'),
        writeFile,
        unlink: vi.fn(),
        testConfig: vi.fn(async () => ({ success: false, output: 'syntax error' })),
      }
    );

    expect(result.ok).toBe(false);
    expect(result.output).toBe('syntax error');
    expect(writeFile).toHaveBeenNthCalledWith(
      1,
      '/etc/nginx/servermon/app.conf',
      'broken config',
      'utf-8'
    );
    expect(writeFile).toHaveBeenNthCalledWith(
      2,
      '/etc/nginx/servermon/app.conf',
      'previous config',
      'utf-8'
    );
  });

  it('unlinks a newly created file when nginx config test fails', async () => {
    const unlink = vi.fn(async () => undefined);
    const writeFile = vi.fn(async () => undefined);

    const result = await writeManagedConfig(
      { fileName: 'new.conf', content: 'broken config' },
      {
        managedDir: '/etc/nginx/servermon',
        mkdir: vi.fn(),
        readFile: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' })),
        writeFile,
        unlink,
        testConfig: vi.fn(async () => ({ success: false, output: 'invalid directive' })),
      }
    );

    expect(result).toEqual({
      ok: false,
      path: '/etc/nginx/servermon/new.conf',
      output: 'invalid directive',
    });
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(unlink).toHaveBeenCalledWith('/etc/nginx/servermon/new.conf');
  });

  it('returns failure even if rollback unlink throws for a newly created file', async () => {
    const unlink = vi.fn().mockRejectedValue(new Error('EACCES'));

    const result = await writeManagedConfig(
      { fileName: 'new.conf', content: 'broken config' },
      {
        managedDir: '/etc/nginx/servermon',
        mkdir: vi.fn(),
        readFile: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' })),
        writeFile: vi.fn(async () => undefined),
        unlink,
        testConfig: vi.fn(async () => ({ success: false, output: 'syntax error' })),
      }
    );

    expect(result).toEqual({
      ok: false,
      path: '/etc/nginx/servermon/new.conf',
      output: 'syntax error',
    });
    expect(unlink).toHaveBeenCalledWith('/etc/nginx/servermon/new.conf');
  });

  it('rethrows non-ENOENT readFile errors without writing or testing config', async () => {
    const permissionError = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const writeFile = vi.fn();
    const testConfig = vi.fn();

    await expect(
      writeManagedConfig(
        { fileName: 'app.conf', content: 'server {}' },
        {
          managedDir: '/etc/nginx/servermon',
          mkdir: vi.fn(),
          readFile: vi.fn().mockRejectedValue(permissionError),
          writeFile,
          testConfig,
        }
      )
    ).rejects.toThrow('permission denied');

    expect(writeFile).not.toHaveBeenCalled();
    expect(testConfig).not.toHaveBeenCalled();
  });

  it('rejects invalid managed config file names before touching the filesystem', async () => {
    const mkdir = vi.fn();
    const writeFile = vi.fn();

    await expect(
      writeManagedConfig(
        { fileName: '../escape.conf', content: 'server {}' },
        { managedDir: '/etc/nginx/servermon', mkdir, writeFile }
      )
    ).rejects.toThrow('Invalid managed config file name');

    expect(mkdir).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('uses NGINX_MANAGED_DIR when managedDir dependency is omitted', async () => {
    process.env.NGINX_MANAGED_DIR = '/tmp/custom-nginx-dir';
    const mkdir = vi.fn();
    const writeFile = vi.fn(async () => undefined);

    const result = await writeManagedConfig(
      { fileName: '  site.conf  ', content: 'server {}' },
      {
        mkdir,
        readFile: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' })),
        writeFile,
        testConfig: vi.fn(async () => ({ success: true, output: 'ok' })),
      }
    );

    expect(mkdir).toHaveBeenCalledWith('/tmp/custom-nginx-dir', { recursive: true });
    expect(writeFile).toHaveBeenCalledWith('/tmp/custom-nginx-dir/site.conf', 'server {}', 'utf-8');
    expect(result).toEqual({
      ok: true,
      path: '/tmp/custom-nginx-dir/site.conf',
      output: 'ok',
    });
  });
});

describe('deleteManagedConfig', () => {
  it('deletes a managed file when nginx config test succeeds', async () => {
    const unlink = vi.fn(async () => undefined);
    const writeFile = vi.fn(async () => undefined);

    const result = await deleteManagedConfig('app.conf', {
      managedDir: '/etc/nginx/servermon',
      readFile: vi.fn(async () => 'existing config'),
      unlink,
      writeFile,
      testConfig: vi.fn(async () => ({ success: true, output: 'syntax is ok' })),
    });

    expect(unlink).toHaveBeenCalledWith('/etc/nginx/servermon/app.conf');
    expect(writeFile).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      path: '/etc/nginx/servermon/app.conf',
      output: 'syntax is ok',
    });
  });

  it('restores the previous file content when nginx config test fails after deletion', async () => {
    const unlink = vi.fn(async () => undefined);
    const writeFile = vi.fn(async () => undefined);

    const result = await deleteManagedConfig('app.conf', {
      managedDir: '/etc/nginx/servermon',
      readFile: vi.fn(async () => 'existing config'),
      unlink,
      writeFile,
      testConfig: vi.fn(async () => ({ success: false, output: 'missing upstream' })),
    });

    expect(unlink).toHaveBeenCalledWith('/etc/nginx/servermon/app.conf');
    expect(writeFile).toHaveBeenCalledWith(
      '/etc/nginx/servermon/app.conf',
      'existing config',
      'utf-8'
    );
    expect(result).toEqual({
      ok: false,
      path: '/etc/nginx/servermon/app.conf',
      output: 'missing upstream',
    });
  });

  it('propagates readFile errors without unlinking or testing config', async () => {
    const unlink = vi.fn();
    const testConfig = vi.fn();

    await expect(
      deleteManagedConfig('missing.conf', {
        managedDir: '/etc/nginx/servermon',
        readFile: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error('not found'), { code: 'ENOENT' })),
        unlink,
        testConfig,
      })
    ).rejects.toThrow('not found');

    expect(unlink).not.toHaveBeenCalled();
    expect(testConfig).not.toHaveBeenCalled();
  });

  it('rejects invalid file names before reading or unlinking', async () => {
    const readFile = vi.fn();
    const unlink = vi.fn();

    await expect(
      deleteManagedConfig('/etc/nginx/bad.conf', {
        managedDir: '/etc/nginx/servermon',
        readFile,
        unlink,
      })
    ).rejects.toThrow('Invalid managed config file name');

    expect(readFile).not.toHaveBeenCalled();
    expect(unlink).not.toHaveBeenCalled();
  });
});
