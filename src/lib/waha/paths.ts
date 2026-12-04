import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export const WAHA_IMAGE = 'devlikeapro/waha';
export const WAHA_DEFAULT_IMAGE_TAG = 'latest';
export const WAHA_INTERNAL_PORT = 3000;
export const WAHA_DEFAULT_ENGINE = 'WEBJS';
export const WAHA_DEFAULT_BIND_ADDRESS = '127.0.0.1';

export function getWahaRoot(): string {
  return process.env.SERVERMON_WAHA_ROOT || '/var/lib/servermon/waha';
}

export function getWahaDataPath(slug: string, root: string = getWahaRoot()): string {
  return path.join(root, sanitizeWahaSlug(slug), 'sessions');
}

export function sanitizeWahaSlug(input: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return slug || 'waha';
}

export function getWahaContainerName(slug: string): string {
  return `servermon-waha-${sanitizeWahaSlug(slug)}`;
}

export function generateWahaApiKey(): string {
  return randomBytes(24).toString('hex');
}

export interface WahaDockerRunRequest {
  containerName: string;
  image: string;
  args: string[];
  dataPath: string;
  port: number;
}

export function buildWahaDockerRunRequest(input: {
  slug: string;
  port: number;
  apiKey: string;
  imageTag?: string;
  dataPath?: string;
  bindAddress?: string;
}): WahaDockerRunRequest {
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    throw new Error(`Invalid WAHA port: ${input.port}`);
  }
  const containerName = getWahaContainerName(input.slug);
  const image = `${WAHA_IMAGE}:${input.imageTag ?? WAHA_DEFAULT_IMAGE_TAG}`;
  const dataPath = input.dataPath ?? getWahaDataPath(input.slug);
  const bindAddress = input.bindAddress ?? WAHA_DEFAULT_BIND_ADDRESS;
  const args = [
    'run',
    '-d',
    '--name',
    containerName,
    '--restart',
    'unless-stopped',
    '-p',
    `${bindAddress}:${input.port}:${WAHA_INTERNAL_PORT}`,
    '-v',
    `${dataPath}:/app/.sessions`,
    '-e',
    `WHATSAPP_API_KEY=${input.apiKey}`,
    '-e',
    `WHATSAPP_DEFAULT_ENGINE=${WAHA_DEFAULT_ENGINE}`,
    image,
  ];
  return { containerName, image, args, dataPath, port: input.port };
}

const SECRET_ENV_PATTERN = /^(WHATSAPP_API_KEY=|[A-Z0-9_]*(KEY|TOKEN|SECRET|PASSWORD)=)/i;

export function redactDockerArgs(args: string[]): string[] {
  return args.map((arg) => (SECRET_ENV_PATTERN.test(arg) ? `${arg.split('=')[0]}=********` : arg));
}

// Best-effort heuristic: picks the first non-internal IPv4, which may be a
// VPN/tunnel interface on some hosts.
export function getLanBaseUrl(port: number): string {
  const interfaces = os.networkInterfaces();
  for (const addresses of Object.values(interfaces)) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) {
        return `http://${address.address}:${port}`;
      }
    }
  }
  return `http://localhost:${port}`;
}
