import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import type { WahaContainerInfo } from '@/modules/waha/types';
import { WAHA_IMAGE } from './paths';

const log = createLogger('lib:waha');

const execFileAsync = promisify(execFile);

export interface DockerCommandRunner {
  run(args: string[], timeoutMs?: number): Promise<{ code: number; output: string }>;
}

const execErrorSchema = z.object({
  code: z.unknown().optional(),
  stdout: z.string().optional().catch(undefined),
  stderr: z.string().optional().catch(undefined),
});

export const defaultDockerCommandRunner: DockerCommandRunner = {
  run: async (args, timeoutMs = 5_000) => {
    try {
      const { stdout } = await execFileAsync('docker', args, {
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
      });
      return { code: 0, output: stdout };
    } catch (error: unknown) {
      const parsed = execErrorSchema.safeParse(error);
      if (!parsed.success) {
        return { code: 1, output: '' };
      }
      return {
        code: typeof parsed.data.code === 'number' ? parsed.data.code : 1,
        output: `${parsed.data.stdout ?? ''}${parsed.data.stderr ?? ''}`,
      };
    }
  },
};

const dockerPsLineSchema = z.object({
  ID: z.string().optional(),
  Names: z.string().optional(),
  Image: z.string().optional(),
  State: z.string().optional(),
  Status: z.string().optional(),
  Ports: z.string().optional(),
  CreatedAt: z.string().optional(),
});

type DockerPsLine = z.infer<typeof dockerPsLineSchema>;

export function parseDockerPsOutput(output: string): DockerPsLine[] {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        const parsed = dockerPsLineSchema.safeParse(JSON.parse(line));
        return parsed.success ? parsed.data : null;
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
