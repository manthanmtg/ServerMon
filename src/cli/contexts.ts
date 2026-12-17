import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { CLI_TOKEN_PATTERN, CliError } from '../lib/cli/contract';

export const defaultContext = 'default';
const namePattern = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const credentialsSchema = z.strictObject({
  server: z.string(),
  token: z.string(),
});

export type Credentials = z.infer<typeof credentialsSchema> & { databaseNode?: string };

export function validateContext(name: string) {
  if (!namePattern.test(name)) {
    throw new CliError(
      'INVALID_INPUT',
      'Context names use 1–40 lowercase letters, digits, _ or - and start with a letter or digit.'
    );
  }
  return name;
}

function directory() {
  const root = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(root, 'servermon', 'contexts');
}

function contextPath(name: string) {
  return join(directory(), validateContext(name) + '.json');
}

export function validateServer(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CliError('INVALID_INPUT', 'Provide an absolute ServerMon URL.');
  }
  const insecureLocal =
    url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !insecureLocal) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new CliError(
      'INVALID_INPUT',
      'Use an HTTPS server origin, or loopback HTTP for local development.'
    );
  }
  return url.origin;
}

export function validateToken(token: string) {
  if (!CLI_TOKEN_PATTERN.test(token)) {
    throw new CliError(
      'INVALID_TOKEN',
      'Invalid CLI token format. Copy a token from ServerMon Settings → CLI access.'
    );
  }
  return token;
}

async function readContext(name: string) {
  try {
    const credential = credentialsSchema.parse(
      JSON.parse(await readFile(contextPath(name), 'utf8'))
    );
    return { ...credential, server: validateServer(credential.server) };
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw new CliError(
      'INVALID_INPUT',
      'Could not read the saved context. Sign in again to replace it.'
    );
  }
}

function isMissingFile(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
}

export async function resolveCredentials(context?: string) {
  if (context === undefined) {
    const server = process.env.SERVERMON_SERVER;
    const token = process.env.SERVERMON_TOKEN;
    if (server || token) {
      if (!server || !token) {
        throw new CliError('INVALID_TOKEN', 'Set both SERVERMON_SERVER and SERVERMON_TOKEN.');
      }
      return { server: validateServer(server), token: validateToken(token), source: 'environment' };
    }
  }
  const saved = await readContext(context ?? defaultContext);
  if (!saved)
    throw new CliError('INVALID_TOKEN', 'Sign in to this context with servermon auth login.');
  return { ...saved, token: validateToken(saved.token), source: 'context' };
}

export async function saveContext(name: string, credentials: Credentials) {
  const path = contextPath(name);
  const temporary = join(directory(), '.' + randomUUID());
  try {
    await mkdir(directory(), { recursive: true, mode: 0o700 });
    await writeFile(temporary, JSON.stringify(credentials) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } catch {
    throw new CliError('INVALID_INPUT', 'Could not save the local context.');
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

export async function removeContext(name: string) {
  await rm(contextPath(name), { force: true });
}

export async function listContexts() {
  let names: string[];
  try {
    names = await readdir(directory());
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw error;
  }
  const contexts: { name: string; server: string }[] = [];
  for (const file of names.sort()) {
    if (!file.endsWith('.json')) continue;
    const name = file.slice(0, -5);
    if (!namePattern.test(name)) continue;
    const context = await readContext(name);
    if (context) contexts.push({ name, server: context.server });
  }
  return contexts;
}
