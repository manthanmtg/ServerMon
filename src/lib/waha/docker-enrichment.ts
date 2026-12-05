import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createLogger } from '@/lib/logger';
import type { WahaContainerInfo } from '@/modules/waha/types';
import { WAHA_IMAGE } from './paths';

const log = createLogger('lib:waha');

const execFileAsync = promisify(execFile);

export interface DockerCommandRunner {
  run(args: string[], timeoutMs?: number): Promise<{ code: number; output: string }>;
}

export const defaultDockerCommandRunner: DockerCommandRunner = {
  run: async (args, timeoutMs = 5_000) => {
    try {
      const { stdout } = await execFileAsync('docker', args, {
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
      });
      return { code: 0, output: stdout };
    } catch (error: unknown) {
      const err = error as { code?: number | null; stdout?: string; stderr?: string };
      return {
        code: typeof err.code === 'number' ? err.code : 1,
        output: `${err.stdout ?? ''}${err.stderr ?? ''}`,
      };
    }
  },
};

interface DockerPsLine {
  ID?: string;
  Names?: string;
  Image?: string;
  State?: string;
  Status?: string;
  Ports?: string;
  CreatedAt?: string;
}

export function parseDockerPsOutput(output: string): DockerPsLine[] {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as DockerPsLine;
      } catch {
        return null;
      }
    })
    .filter((line): line is DockerPsLine => line !== null);
}

export async function findWahaContainer(
  containerName: string | undefined,
  runner: DockerCommandRunner = defaultDockerCommandRunner
): Promise<WahaContainerInfo> {
  const notFound: WahaContainerInfo = { containerFound: false };
  try {
    const result = await runner.run(['ps', '-a', '--format', '{{json .}}']);
    if (result.code !== 0) {
      log.warn(`docker ps failed with code ${result.code}: ${result.output.trim().slice(0, 200)}`);
      return notFound;
    }
    const lines = parseDockerPsOutput(result.output);
    // When a container name is configured, match ONLY by exact name: a
    // named-but-missing container must report not-found, never inherit the
    // state of some other local WAHA container. The image-prefix fallback is
    // only for instances without a configured name.
    const match = containerName
      ? lines.find((line) => line.Names === containerName)
      : lines.find(
          (line) => typeof line.Image === 'string' && line.Image.startsWith(`${WAHA_IMAGE}:`)
        );
    if (!match) return notFound;
    return {
      containerFound: true,
      state: match.State,
      status: match.Status,
      startedAt: match.CreatedAt,
      ports: match.Ports,
    };
  } catch (error: unknown) {
    log.warn(
      `docker ps enrichment failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return notFound;
  }
}
