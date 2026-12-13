import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  buildInstallServerMonCommand,
  buildUpdateServerMonCommand,
  redactServerMonInstallText,
} from './servermonAgentCommands';

describe('servermonAgentCommands', () => {
  it('checks the installed native terminal module before switching releases', () => {
    const installer = readFileSync('scripts/install.sh', 'utf8');
    expect(installer).toContain('Verifying native terminal module');
    expect(installer.indexOf('Verifying native terminal module')).toBeLessThan(
      installer.indexOf('ln -sfn "$NEW_RELEASE_DIR" "$INSTALL_DIR"')
    );
  });
  it('builds release artifact installer command by default', () => {
    const command = buildInstallServerMonCommand({
      mongoUri: 'mongodb://db/servermon',
      port: 8912,
      skipMongo: true,
      allowRoot: true,
      versionTarget: 'v0.1.1',
      releaseBaseUrl: 'https://mirror.example.com/releases/v0.1.1',
    });

    expect(command[0]).toBe('bash');
    expect(command[1][0]).toBe('-lc');
    expect(command[1][1]).toContain('INSTALL_MODE="release"');
    expect(command[1][1]).toContain('VERSION_TARGET="v0.1.1"');
    expect(command[1][1]).toContain(
      'RELEASE_BASE_URL="https://mirror.example.com/releases/v0.1.1"'
    );
    expect(command[1][1]).toContain('servermon-hub-$PLATFORM_NAME-$ARCH_NAME.tar.gz');
    expect(command[1][1]).toContain('SHA256SUMS');
    expect(command[1][1]).toContain('run_installer release --prebuilt');
    expect(command[1][1]).toContain('verify_native_pty');
    expect(command[1][1].indexOf('verify_native_pty "$RELEASE_TMP_DIR/app"')).toBeLessThan(
      command[1][1].indexOf('run_installer release --prebuilt')
    );
    expect(command[1][1]).toContain('./scripts/install.sh "$@" --unattended');
  });

  it('builds source installer command when requested', () => {
    const command = buildInstallServerMonCommand({
      installMode: 'source',
      mongoUri: 'mongodb://db/servermon',
      port: 8912,
      skipMongo: true,
      allowRoot: true,
      sourceRef: 'main',
      sourceDir: '/opt/servermon-agent/source',
    });

    expect(command[1][1]).toContain('INSTALL_MODE="source"');
    expect(command[1][1]).toContain('SOURCE_REF="main"');
    expect(command[1][1]).toContain("SOURCE_DIR='/opt/servermon-agent/source'");
    expect(command[1][1]).toContain('run_installer source');
    expect(command[1][1]).toContain('./scripts/install.sh "$@" --unattended');
  });

  it('omits skip-mongo and allow-root flags when disabled', () => {
    const command = buildInstallServerMonCommand({
      installMode: 'source',
      mongoUri: 'mongodb://db/servermon',
      port: 8912,
      skipMongo: false,
      allowRoot: false,
    });

    expect(command[1][1]).not.toContain('--skip-mongo');
    expect(command[1][1]).not.toContain('--allow-root');
  });

  it('rejects missing MongoDB URI', () => {
    expect(() =>
      buildInstallServerMonCommand({
        mongoUri: '',
        port: 8912,
        skipMongo: true,
        allowRoot: true,
      })
    ).toThrow(/MongoDB URI/);
  });

  it('redacts MongoDB URI from log text', () => {
    expect(
      redactServerMonInstallText(
        'MongoDB: mongodb://user:pass@db/servermon\nDone',
        'mongodb://user:pass@db/servermon'
      )
    ).toBe('MongoDB: [redacted-mongodb-uri]\nDone');
  });

  it('warns when a release install returns HTTP 401 on /api/health/ping', () => {
    const command = buildInstallServerMonCommand({
      mongoUri: 'mongodb://db/servermon',
      port: 8912,
      skipMongo: true,
      allowRoot: true,
    });
    expect(command[1][1]).toContain('warn_if_health_ping_unauthorized');
    expect(command[1][1]).toContain('/api/health/ping');
    expect(command[1][1]).toContain('returned HTTP 401');
  });

  it('builds update command using existing values in source mode by default', () => {
    const command = buildUpdateServerMonCommand();
    expect(command[0]).toBe('bash');
    expect(command[1][0]).toBe('-lc');
    expect(command[1][1]).toContain('INSTALL_MODE="source"');
    expect(command[1][1]).toContain('SOURCE_REF="main"');
    expect(command[1][1]).toContain('./scripts/install.sh "$@" --unattended --use-existing-values');
  });
});
