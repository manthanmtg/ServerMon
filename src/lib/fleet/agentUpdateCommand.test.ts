import { describe, expect, it } from 'vitest';
import { buildAgentUpdateShell, parseAgentUpdateShellOptions } from './agentUpdateCommand';

describe('buildAgentUpdateShell', () => {
  it('defaults to metadata-driven auto mode and supports release artifacts', () => {
    const script = buildAgentUpdateShell();

    expect(script).toContain('SERVERMON_AGENT_INSTALL_MODE');
    expect(script).toContain('servermon-agent-$PLATFORM_NAME-$ARCH_NAME.tar.gz');
    expect(script).toContain('SHA256SUMS');
    expect(script).toContain('sha256sum -c');
    expect(script).toContain('shasum -a 256 -c');
    expect(script).toContain('RELEASE_TMP_DIR="$(mktemp -d)"');
    expect(script).toContain('trap \'rm -rf "$RELEASE_TMP_DIR"\' EXIT');
    expect(script).not.toContain('trap \'rm -rf "$tmp_dir"\' EXIT');
    expect(script).toContain('install_from_release');
    expect(script).toContain('install_from_source');
    expect(script).toContain('systemctl restart servermon-agent.service');
  });

  it('can force a pinned release version without building from source', () => {
    const script = buildAgentUpdateShell({
      mode: 'release',
      versionTarget: 'v0.1.1',
      serviceName: 'servermon-agent.service',
    });

    expect(script).toContain('UPDATE_MODE="release"');
    expect(script).toContain('VERSION_TARGET="v0.1.1"');
    expect(script).toContain('/releases/download/$VERSION_TARGET');
    expect(script).toContain('pnpm build');
    expect(script.indexOf('install_from_release')).toBeLessThan(
      script.indexOf('systemctl restart servermon-agent.service')
    );
  });

  it('can force source mode for main-tracking installs', () => {
    const script = buildAgentUpdateShell({
      mode: 'source',
      sourceRef: 'main',
    });

    expect(script).toContain('UPDATE_MODE="source"');
    expect(script).toContain('SOURCE_REF="main"');
    expect(script).toContain('git pull --rebase');
    expect(script).toContain(
      'git clone "https://github.com/manthanmtg/ServerMon.git" "$APP_DIR.next"'
    );
    expect(script).toContain('pnpm build');
  });

  it('treats a version-only remote update as a release update', () => {
    expect(parseAgentUpdateShellOptions({ versionTarget: 'v0.1.1' })).toMatchObject({
      mode: 'release',
      versionTarget: 'v0.1.1',
    });
  });

  it('uses default install paths, service name, and latest release URL', () => {
    const script = buildAgentUpdateShell();

    expect(script).toContain('INSTALL_DIR="/opt/servermon-agent"');
    expect(script).toContain('APP_DIR="/opt/servermon-agent/source"');
    expect(script).toContain('SERVICE_NAME="servermon-agent.service"');
    expect(script).toContain('UPDATE_MODE="auto"');
    expect(script).toContain('VERSION_TARGET="latest"');
    expect(script).toContain('SOURCE_REF="main"');
    expect(script).toContain('https://github.com/manthanmtg/ServerMon/releases/latest/download');
  });

  it('JSON-quotes custom directories and options with spaces or special characters', () => {
    const script = buildAgentUpdateShell({
      mode: 'release',
      versionTarget: 'v1.2.3-rc.1',
      releaseBaseUrl: 'https://downloads.example.com/agent releases',
      sourceRef: 'release/v1.2',
      installDir: '/opt/my "agent"',
      appDir: '/opt/my agent/app',
      serviceName: 'custom-agent.service',
    });

    expect(script).toContain('INSTALL_DIR="/opt/my \\"agent\\""');
    expect(script).toContain('APP_DIR="/opt/my agent/app"');
    expect(script).toContain('SERVICE_NAME="custom-agent.service"');
    expect(script).toContain('REQUESTED_VERSION_TARGET="v1.2.3-rc.1"');
    expect(script).toContain(
      'REQUESTED_RELEASE_BASE_URL="https://downloads.example.com/agent releases"'
    );
    expect(script).toContain('REQUESTED_SOURCE_REF="release/v1.2"');
    expect(script).toContain('systemctl restart custom-agent.service');
    expect(script).toContain('systemctl is-active --quiet custom-agent.service');
  });

  it('verifies checksum and node-pty runtime before replacing APP_DIR in release mode', () => {
    const script = buildAgentUpdateShell({ mode: 'release' });
    const releaseSection = script.slice(
      script.indexOf('install_from_release()'),
      script.indexOf('install_pnpm_deps()')
    );

    const checksumIndex = releaseSection.indexOf('verify_checksum "$checksum_line"');
    const runtimeCheckIndex = releaseSection.indexOf("require('node-pty')");
    const swapIndex = releaseSection.indexOf('mv "$APP_DIR.next" "$APP_DIR"');

    expect(checksumIndex).toBeGreaterThan(-1);
    expect(runtimeCheckIndex).toBeGreaterThan(checksumIndex);
    expect(swapIndex).toBeGreaterThan(runtimeCheckIndex);
    expect(releaseSection).toContain('write_install_metadata "release"');
  });

  it('checks node-pty runtime before replacing APP_DIR during fresh source clone', () => {
    const script = buildAgentUpdateShell({ mode: 'source' });
    const sourceSection = script.slice(
      script.indexOf('install_from_source()'),
      script.indexOf('case "$UPDATE_MODE"')
    );
    const freshCloneSection = sourceSection.slice(sourceSection.indexOf('else'));

    const buildIndex = freshCloneSection.indexOf('pnpm build');
    const runtimeCheckIndex = freshCloneSection.indexOf("require('node-pty')");
    const swapIndex = freshCloneSection.indexOf('mv "$APP_DIR.next" "$APP_DIR"');

    expect(buildIndex).toBeGreaterThan(-1);
    expect(runtimeCheckIndex).toBeGreaterThan(buildIndex);
    expect(swapIndex).toBeGreaterThan(runtimeCheckIndex);
    expect(sourceSection).toContain('write_install_metadata "source"');
  });

  it('passes pnpm allow-build flags only when supported by the installed pnpm version', () => {
    const script = buildAgentUpdateShell({ mode: 'source' });

    expect(script).toContain("pnpm install --help 2>/dev/null | grep -q -- '--allow-build'");
    expect(script).toContain('--allow-build=node-pty');
    expect(script).toContain('--allow-build=argon2');
    expect(script).toContain('pnpm install --frozen-lockfile');
  });
});

describe('parseAgentUpdateShellOptions', () => {
  it('returns an empty object for null, undefined, and non-object inputs', () => {
    expect(parseAgentUpdateShellOptions(null)).toEqual({});
    expect(parseAgentUpdateShellOptions(undefined)).toEqual({});
    expect(parseAgentUpdateShellOptions('release')).toEqual({});
    expect(parseAgentUpdateShellOptions(42)).toEqual({});
  });

  it('infers release mode when only releaseBaseUrl is provided', () => {
    expect(
      parseAgentUpdateShellOptions({ releaseBaseUrl: '  https://example.com/releases  ' })
    ).toEqual({
      mode: 'release',
      versionTarget: undefined,
      releaseBaseUrl: 'https://example.com/releases',
      sourceRef: undefined,
    });
  });

  it('falls back to version alias and prefers versionTarget when both are present', () => {
    expect(parseAgentUpdateShellOptions({ version: '  v2.0.0  ' })).toEqual({
      mode: 'release',
      versionTarget: 'v2.0.0',
      releaseBaseUrl: undefined,
      sourceRef: undefined,
    });
    expect(
      parseAgentUpdateShellOptions({ versionTarget: 'v2.1.0', version: 'v2.0.0' })
    ).toMatchObject({
      mode: 'release',
      versionTarget: 'v2.1.0',
    });
  });

  it('supports mode, installMode, and updateMode aliases with precedence', () => {
    expect(parseAgentUpdateShellOptions({ installMode: 'source' }).mode).toBe('source');
    expect(parseAgentUpdateShellOptions({ updateMode: 'release' }).mode).toBe('release');
    expect(
      parseAgentUpdateShellOptions({
        mode: 'source',
        installMode: 'release',
        updateMode: 'release',
      }).mode
    ).toBe('source');
    expect(
      parseAgentUpdateShellOptions({
        installMode: 'source',
        updateMode: 'release',
      }).mode
    ).toBe('source');
  });

  it('normalizes unknown modes to auto and discards blank or non-string values', () => {
    expect(
      parseAgentUpdateShellOptions({
        mode: 'docker',
        versionTarget: '   ',
        releaseBaseUrl: 123,
        sourceRef: '',
      })
    ).toEqual({
      mode: 'auto',
      versionTarget: undefined,
      releaseBaseUrl: undefined,
      sourceRef: undefined,
    });
  });

  it('preserves explicit source mode even when versionTarget or releaseBaseUrl is provided', () => {
    expect(
      parseAgentUpdateShellOptions({
        mode: 'source',
        versionTarget: 'v1.0.0',
        releaseBaseUrl: 'https://example.com/releases',
        sourceRef: '  release/1.0  ',
      })
    ).toEqual({
      mode: 'source',
      versionTarget: 'v1.0.0',
      releaseBaseUrl: 'https://example.com/releases',
      sourceRef: 'release/1.0',
    });
  });
});
