import { spawnSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';
import { AGENT_INSTALLER_BASH, renderInstallSnippet } from './install-script';

const base = {
  hubUrl: 'apps.example.com',
  token: 'tok-ABC-xyz',
  nodeId: 'node-1',
};

describe('renderInstallSnippet', () => {
  it('linux: curl | bash with hub-url/token/node-id flags', () => {
    const out = renderInstallSnippet({ ...base, kind: 'linux' });
    expect(out).toBe(
      "curl -sL https://apps.example.com/api/fleet/public/install-script | bash -s -- --hub-url 'apps.example.com' --token 'tok-ABC-xyz' --node-id 'node-1'"
    );
  });

  it('linux: uses custom installerBaseUrl when provided', () => {
    const out = renderInstallSnippet({
      ...base,
      kind: 'linux',
      installerBaseUrl: 'https://staging.example.com',
    });
    expect(out).toContain('curl -sL https://staging.example.com/api/fleet/public/install-script |');
  });

  it('linux: includes pinned release flags when requested', () => {
    const out = renderInstallSnippet({
      ...base,
      kind: 'linux',
      releaseChannel: 'version',
      versionTarget: 'v0.1.1',
    });
    expect(out).toContain('--version v0.1.1');
  });

  it('linux: includes source build flags when requested', () => {
    const out = renderInstallSnippet({
      ...base,
      kind: 'linux',
      installMode: 'source',
      sourceRef: 'main',
    });
    expect(out).toContain("--build-from-source --source-ref 'main'");
  });

  it('linux: includes custom release base URL when requested', () => {
    const out = renderInstallSnippet({
      ...base,
      kind: 'linux',
      releaseBaseUrl: 'https://mirror.example/releases/v0.1.1',
    });
    expect(out).toContain("--release-base-url 'https://mirror.example/releases/v0.1.1'");
  });

  it('docker: docker run with env vars and default image', () => {
    const out = renderInstallSnippet({ ...base, kind: 'docker' });
    expect(out).toBe(
      "docker run -d --name servermon-agent --restart unless-stopped -e PORT=8918 -e FLEET_AGENT_PTY_PORT=8918 -e FLEET_HUB_URL='apps.example.com' -e FLEET_PAIRING_TOKEN='tok-ABC-xyz' -e FLEET_NODE_ID='node-1' servermon/agent:latest"
    );
  });

  it('docker: uses custom agentImage when provided', () => {
    const out = renderInstallSnippet({
      ...base,
      kind: 'docker',
      agentImage: 'myorg/agent:v2',
    });
    expect(out).toContain(' myorg/agent:v2');
    expect(out).not.toContain('servermon/agent:latest');
  });

  it('macos: curl | bash with --platform macos flag', () => {
    const out = renderInstallSnippet({ ...base, kind: 'macos' });
    expect(out).toBe(
      "curl -sL https://apps.example.com/api/fleet/public/install-script | bash -s -- --hub-url 'apps.example.com' --token 'tok-ABC-xyz' --node-id 'node-1' --platform macos"
    );
  });

  it("escapes single quote in token via '\"'\"' (linux)", () => {
    const out = renderInstallSnippet({
      ...base,
      kind: 'linux',
      token: "it's-a-token",
    });
    expect(out).toContain(`'it'"'"'s-a-token'`);
  });

  it("escapes single quote in token via '\"'\"' (docker)", () => {
    const out = renderInstallSnippet({
      ...base,
      kind: 'docker',
      token: "it's-a-token",
    });
    expect(out).toContain(`FLEET_PAIRING_TOKEN='it'"'"'s-a-token'`);
  });

  it("escapes single quote in token via '\"'\"' (macos)", () => {
    const out = renderInstallSnippet({
      ...base,
      kind: 'macos',
      token: "it's-a-token",
    });
    expect(out).toContain(`--token 'it'"'"'s-a-token'`);
  });

  it('escapes shell metacharacters in base URL, versionTarget, and agentImage', () => {
    const linuxBase = renderInstallSnippet({
      ...base,
      kind: 'linux',
      installerBaseUrl: "https://example.com;id'",
    });
    expect(linuxBase).toContain(
      `curl -sL 'https://example.com;id'"'"'/api/fleet/public/install-script' |`
    );

    const linuxVersion = renderInstallSnippet({
      ...base,
      kind: 'linux',
      releaseChannel: 'version',
      versionTarget: 'v1.0.0$(whoami)',
    });
    expect(linuxVersion).toContain(`--version 'v1.0.0$(whoami)'`);

    const dockerImage = renderInstallSnippet({
      ...base,
      kind: 'docker',
      agentImage: 'myorg/agent:latest && id',
    });
    expect(dockerImage).toContain(`'myorg/agent:latest && id'`);
  });

  it('throws on unknown kind', () => {
    expect(() =>
      renderInstallSnippet({
        ...base,
        kind: 'windows' as unknown as 'linux',
      })
    ).toThrow(/Unknown installer kind/);
  });
});

describe('AGENT_INSTALLER_BASH', () => {
  it('rejects a failed service before announcing readiness', () => {
    const script = AGENT_INSTALLER_BASH;
    expect(spawnSync('bash', ['-n'], { input: script }).status).toBe(0);
    const startup = script.slice(script.indexOf('log_info "Waiting for the local terminal bridge'));
    const harness = [
      'set -eu',
      'PLATFORM_NAME=linux',
      'SUDO=""',
      'NODE_BIN=true',
      'log_info(){ :; }',
      'log_err(){ echo "$1"; exit 1; }',
      'log(){ echo "$1"; }',
      'sleep(){ :; }',
      'systemctl(){ return 1; }',
      startup,
    ].join('\n');
    const run = spawnSync('bash', [], { input: harness, encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('Agent stopped during startup');
    expect(run.stdout).not.toContain('Agent running locally');
  });

  it('installs release artifacts by default with checksum verification', () => {
    expect(AGENT_INSTALLER_BASH).toContain('INSTALL_MODE="release"');
    expect(AGENT_INSTALLER_BASH).toContain('servermon-agent-$PLATFORM_NAME-$ARCH_NAME.tar.gz');
    expect(AGENT_INSTALLER_BASH).toContain('SHA256SUMS');
    expect(AGENT_INSTALLER_BASH).toContain('sha256sum -c');
    expect(AGENT_INSTALLER_BASH).toContain('shasum -a 256 -c');
    expect(AGENT_INSTALLER_BASH).toContain('RELEASE_TMP_DIR="$(mktemp -d)"');
    expect(AGENT_INSTALLER_BASH).toContain('trap \'rm -rf "$RELEASE_TMP_DIR"\' EXIT');
    expect(AGENT_INSTALLER_BASH).not.toContain('trap \'rm -rf "$tmp_dir"\' EXIT');
    expect(AGENT_INSTALLER_BASH).toContain('install_from_release');
    expect(AGENT_INSTALLER_BASH).toContain('write_install_metadata');
  });

  it('keeps explicit source builds available for main-tracking installs', () => {
    expect(AGENT_INSTALLER_BASH).toContain('--build-from-source');
    expect(AGENT_INSTALLER_BASH).toContain('--source-ref');
    expect(AGENT_INSTALLER_BASH).toContain('install_from_source');
    expect(AGENT_INSTALLER_BASH).toContain('pnpm build');
  });

  it('refuses to install on a host configured as a ServerMon Hub', () => {
    const start = AGENT_INSTALLER_BASH.indexOf('ensure_not_hub_host()');
    const end = AGENT_INSTALLER_BASH.indexOf('ensure_core_tools()');
    const fnBody = AGENT_INSTALLER_BASH.slice(start, end);

    const tmpEnv = `/tmp/servermon-hub-test-${Date.now()}.env`;
    const harness = [
      'set -euo pipefail',
      'log_err(){ echo "$1"; exit 1; }',
      `cat <<'ENV' > "${tmpEnv}"`,
      'FRP_SUBDOMAIN_HOST=hub.example.com',
      'ENV',
      `SERVERMON_ENV_FILE="${tmpEnv}"`,
      fnBody,
      'ensure_not_hub_host',
      `rm -f "${tmpEnv}"`,
    ].join('\n');

    const run = spawnSync('bash', [], { input: harness, encoding: 'utf8' });
    spawnSync('rm', ['-f', tmpEnv]);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('already configured as a ServerMon Hub');
  });

  it('supports latest and pinned release selection', () => {
    expect(AGENT_INSTALLER_BASH).toContain('--release');
    expect(AGENT_INSTALLER_BASH).toContain('--version');
    expect(AGENT_INSTALLER_BASH).toContain('/releases/latest/download');
    expect(AGENT_INSTALLER_BASH).toContain('/releases/download/$VERSION_TARGET');
  });
});
