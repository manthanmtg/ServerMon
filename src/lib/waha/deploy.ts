import { mkdir } from 'node:fs/promises';
import connectDB from '@/lib/db';
import WahaInstance from '@/models/WahaInstance';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import { resilientFetch } from '@/lib/fetch-utils';
import { DockerCommandRunner, defaultDockerCommandRunner } from './docker-enrichment';
import { buildWahaDockerRunRequest, getWahaDataPath, redactDockerArgs } from './paths';
import { toWahaInstanceDTO } from './service';

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export interface WahaHealthPollOptions {
  attempts?: number;
  intervalMs?: number;
  fetcher?: (url: string, init?: RequestInit) => Promise<Response>;
  sleeper?: (ms: number) => Promise<void>;
}

export async function waitForWahaHealth(
  baseUrl: string,
  options: WahaHealthPollOptions = {}
): Promise<void> {
  const attempts = options.attempts ?? 30;
  const intervalMs = options.intervalMs ?? 1000;
  const fetcher =
    options.fetcher ??
    ((url: string, init?: RequestInit) => resilientFetch(url, { ...init, timeout: 3_000 }));
  const sleeper = options.sleeper ?? sleep;
  const url = `${baseUrl.replace(/\/+$/, '')}/health`;
  let lastError = 'no response';
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetcher(url);
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error: unknown) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < attempts - 1) await sleeper(intervalMs);
  }
  throw new Error(`WAHA did not become healthy at ${url}: ${lastError}`);
}

export interface WahaDeployPollOverrides {
  healthFetcher?: (url: string, init?: RequestInit) => Promise<Response>;
}

// Concurrent-deploy guard, made atomic: a single conditional updateOne claims
// the deploy (two concurrent POSTs — exactly one matches) and re-admits a stale
// stuck 'deploying' (e.g. a crashed process) after the worst-case window of a
// full deploy: 180s pull + 60s run + health poll margin.
const STALE_DEPLOY_MS = 6 * 60_000;

export async function deployWahaInstance(
  id: string,
  runner: DockerCommandRunner = defaultDockerCommandRunner,
  overrides: WahaDeployPollOverrides = {}
): Promise<WahaInstanceDTO> {
  await connectDB();
  const instance = await WahaInstance.findById(id).select('+apiKey');
  if (!instance) throw new Error('WAHA instance not found');
  if (!instance.deployment?.managed) {
    throw new Error('Only managed WAHA instances can be deployed');
  }
  const port = instance.deployment.port;
  if (!port) throw new Error('Deploy port is not configured');
  const logs = [...(instance.deployment.logs ?? [])];
  const log = (message: string) => {
    logs.push(`[${new Date().toISOString()}] ${message}`);
  };
  log('Deployment started');
  const claim = await WahaInstance.updateOne(
    {
      _id: instance._id,
      $or: [
        { 'deployment.status': { $ne: 'deploying' } },
        { updatedAt: { $lt: new Date(Date.now() - STALE_DEPLOY_MS) } },
      ],
    },
    { $set: { 'deployment.status': 'deploying', 'deployment.logs': logs.slice(-200) } }
  );
  if (!claim.matchedCount) {
    throw new Error('A WAHA deploy is already in progress for this instance');
  }
  // Keep the in-memory doc consistent for the returned DTO; persistence below
  // goes through targeted updates so a long deploy never clobbers concurrent
  // admin edits (rename/disable) the way a full doc.save() would.
  instance.deployment.status = 'deploying';
  instance.deployment.logs = logs.slice(-200);

  try {
    const dataPath = instance.deployment.dataPath ?? getWahaDataPath(instance.slug);
    instance.deployment.dataPath = dataPath;
    log(`Preparing data directory ${dataPath}`);
    await mkdir(dataPath, { recursive: true });
    const request = buildWahaDockerRunRequest({
      slug: instance.slug,
      port,
      apiKey: instance.apiKey ?? '',
      imageTag: instance.deployment.imageTag,
      dataPath,
      bindAddress: instance.deployment.bindAddress,
    });
    instance.containerName = request.containerName;
    log(`Removing any previous container ${request.containerName}`);
    const rmResult = await runner.run(['rm', '-f', request.containerName]);
    if (rmResult.code !== 0) log(`Container cleanup returned ${rmResult.code} (ignored)`);
    log(`Pulling image ${request.image}`);
    const pull = await runner.run(['pull', request.image], 180_000);
    if (pull.code !== 0) throw new Error(`docker pull failed: ${pull.output.trim()}`);
    log(`Starting container ${request.containerName}`);
    // Echo the redacted command so docker daemon arg echoes can't leak the
    // WAHA API key into the deployment logs.
    log(`Running: docker ${redactDockerArgs(request.args).join(' ')}`);
    const run = await runner.run(request.args, 60_000);
    if (run.code !== 0) throw new Error(`docker run failed: ${run.output.trim()}`);
    log('Waiting for WAHA health check');
    await waitForWahaHealth(`http://127.0.0.1:${port}`, {
      fetcher: overrides.healthFetcher,
      attempts: 30,
      intervalMs: 1000,
    });
    const now = new Date();
    instance.deployment.status = 'running';
    instance.deployment.deployedAt = now;
    instance.lastHealthy = true;
    instance.lastHealthAt = now;
    instance.lastError = undefined;
    instance.deployment.logs = logs.slice(-200);
    log('WAHA is healthy');
    await WahaInstance.updateOne(
      { _id: instance._id },
      {
        $set: {
          'deployment.status': 'running',
          'deployment.deployedAt': now,
          lastHealthy: true,
          lastHealthAt: now,
          containerName: request.containerName,
          'deployment.dataPath': dataPath,
          'deployment.logs': logs.slice(-200),
        },
        $unset: { lastError: 1 },
      }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Deploy failed';
    log(`Deploy failed: ${message}`);
    instance.deployment.status = 'failed';
    instance.lastError = message;
    instance.deployment.logs = logs.slice(-200);
    await WahaInstance.updateOne(
      { _id: instance._id },
      {
        $set: {
          'deployment.status': 'failed',
          lastError: message,
          'deployment.logs': logs.slice(-200),
        },
      }
    );
  }
  return toWahaInstanceDTO(instance);
}
