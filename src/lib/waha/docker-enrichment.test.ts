/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { findWahaContainer, parseDockerPsOutput, DockerCommandRunner } from './docker-enrichment';

const { mockLogWarn } = vi.hoisted(() => ({ mockLogWarn: vi.fn() }));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: mockLogWarn, error: vi.fn(), debug: vi.fn() }),
}));

const PS_OUTPUT = [
  '{"ID":"abc123","Names":"servermon-waha-primary","Image":"devlikeapro/waha:latest","State":"running","Status":"Up 2 hours","Ports":"127.0.0.1:3000->3000/tcp","CreatedAt":"2026-12-01 10:00:00 +0000 UTC"}',
  '{"ID":"def456","Names":"other-app","Image":"nginx:latest","State":"running","Status":"Up 3 days","Ports":"","CreatedAt":"2026-11-01 10:00:00 +0000 UTC"}',
].join('\n');

const NON_WAHA_OUTPUT =
  '{"ID":"def456","Names":"other-app","Image":"nginx:latest","State":"running","Status":"Up 3 days","Ports":"","CreatedAt":"2026-11-01 10:00:00 +0000 UTC"}';

function runner(output: string, code = 0): DockerCommandRunner {
  return { run: async () => ({ code, output }) };
}

describe('parseDockerPsOutput', () => {
  it('parses NDJSON lines and skips garbage', () => {
    const lines = parseDockerPsOutput(`${PS_OUTPUT}\nnot-json`);
    expect(lines).toHaveLength(2);
    expect(lines[0].Names).toBe('servermon-waha-primary');
  });

  it('skips valid JSON lines that do not match the DockerPsLine schema', () => {
    const lines = parseDockerPsOutput(
      ['null', '123', '"hello"', '[]', '{"Names":123,"State":"running"}', NON_WAHA_OUTPUT].join(
        '\n'
      )
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].Names).toBe('other-app');
  });
});

describe('findWahaContainer', () => {
  it('matches by configured container name', async () => {
    const info = await findWahaContainer('servermon-waha-primary', runner(PS_OUTPUT));
    expect(info.containerFound).toBe(true);
    expect(info.state).toBe('running');
    expect(info.status).toBe('Up 2 hours');
  });

  it('falls back to the WAHA image prefix only when no container name is configured', async () => {
    const info = await findWahaContainer(undefined, runner(PS_OUTPUT));
    expect(info.containerFound).toBe(true);
    expect(info.state).toBe('running');
  });

  it('does not misattribute a foreign container when the configured name is missing', async () => {
    const info = await findWahaContainer('does-not-exist', runner(PS_OUTPUT));
    expect(info).toEqual({ containerFound: false });
  });

  it('reports not found when nothing matches', async () => {
    const info = await findWahaContainer(undefined, runner(NON_WAHA_OUTPUT));
    expect(info).toEqual({ containerFound: false });
  });

  it('degrades to not-found and warns when docker fails', async () => {
    const info = await findWahaContainer('x', runner('docker: command not found', 127));
    expect(info.containerFound).toBe(false);
    expect(mockLogWarn).toHaveBeenCalledOnce();
  });
});
