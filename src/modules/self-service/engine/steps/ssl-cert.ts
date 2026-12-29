import { execFile } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createLogger } from '@/lib/logger';

const execFileAsync = promisify(execFile);
const log = createLogger('self-service:ssl-cert');

const CERT_DIR = '/etc/ssl/self-signed';
const COMMAND_TIMEOUT_MS = 300_000;
const DETECT_TIMEOUT_MS = 10_000;
const MAX_DOMAIN_LENGTH = 253;
const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

interface SslCertResult {
  success: boolean;
  logs: string[];
  skipped?: boolean;
  error?: string;
}

function normalizeDomain(domain: string): string | null {
  const trimmed = domain.trim();
  if (!trimmed || trimmed.length > MAX_DOMAIN_LENGTH || !DOMAIN_RE.test(trimmed)) {
    return null;
  }
  return trimmed.toLowerCase();
}

function emitOutputLines(output: string, logs: string[], onLog: (line: string) => void): void {
  for (const line of output.split('\n')) {
    if (line.length > 0) {
      logs.push(line);
      onLog(line);
    }
  }
}

async function hasCertbot(): Promise<boolean> {
  try {
    await execFileAsync('which', ['certbot'], { timeout: DETECT_TIMEOUT_MS });
    return true;
  } catch {
    return false;
  }
}

async function runCommand(
  file: string,
  args: string[],
  logs: string[],
  onLog: (line: string) => void
): Promise<{ success: boolean; error?: string }> {
  const display = `$ ${file} ${args.join(' ')}`;
  onLog(display);
  logs.push(display);

  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
    });
    if (stdout) emitOutputLines(stdout, logs, onLog);
    if (stderr) emitOutputLines(stderr, logs, onLog);
    return { success: true };
  } catch (err: unknown) {
    const error = err as { message?: string; stdout?: string; stderr?: string };
    if (error.stdout) emitOutputLines(error.stdout, logs, onLog);
    if (error.stderr) emitOutputLines(error.stderr, logs, onLog);
    const msg = error.message || 'Command failed';
    onLog(`ERROR: ${msg}`);
    logs.push(`ERROR: ${msg}`);
    log.error(`SSL command failed: ${file}`, err);
    return { success: false, error: msg };
  }
}

export async function runSslCertSetup(
  domain: string,
  mode: 'letsencrypt' | 'self-signed' | 'none',
  onLog: (line: string) => void
): Promise<SslCertResult> {
  const logs: string[] = [];

  if (mode === 'none') {
    const msg = 'SSL disabled — skipping certificate provisioning.';
    onLog(msg);
    logs.push(msg);
    return { success: true, logs, skipped: true };
  }

  const safeDomain = normalizeDomain(domain);
  if (!safeDomain) {
    const msg = 'Invalid domain name for SSL certificate provisioning.';
    onLog(msg);
    logs.push(msg);
    log.error(msg);
    return { success: false, logs, error: msg };
  }

  if (mode === 'self-signed') {
    return runSelfSignedCert(safeDomain, onLog);
  }

  return runLetsEncrypt(safeDomain, onLog);
}

async function runLetsEncrypt(
  domain: string,
  onLog: (line: string) => void
): Promise<SslCertResult> {
  const logs: string[] = [];

  onLog("Provisioning SSL certificate via Let's Encrypt...");
  logs.push("Provisioning SSL certificate via Let's Encrypt...");

  if (!(await hasCertbot())) {
    const msg = "certbot not found — cannot provision Let's Encrypt certificate.";
    onLog(msg);
    logs.push(msg);
    log.error(msg);
    return { success: false, logs, error: msg };
  }

  const result = await runCommand(
    'certbot',
    [
      '--nginx',
      '-d',
      domain,
      '--non-interactive',
      '--agree-tos',
      '--register-unsafely-without-email',
    ],
    logs,
    onLog
  );

  if (!result.success) {
    const msg = `Let's Encrypt certificate provisioning failed for ${domain}`;
    onLog(msg);
    logs.push(msg);
    log.error(msg, result.error);
    return { success: false, logs, error: result.error || msg };
  }

  const msg = `SSL certificate provisioned for ${domain} via Let's Encrypt.`;
  onLog(msg);
  logs.push(msg);
  return { success: true, logs };
}

async function runSelfSignedCert(
  domain: string,
  onLog: (line: string) => void
): Promise<SslCertResult> {
  const logs: string[] = [];

  onLog('Generating self-signed SSL certificate...');
  logs.push('Generating self-signed SSL certificate...');

  const keyPath = join(CERT_DIR, `${domain}.key`);
  const certPath = join(CERT_DIR, `${domain}.crt`);

  try {
    await mkdir(CERT_DIR, { recursive: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to create certificate directory.';
    onLog(`ERROR: ${msg}`);
    logs.push(`ERROR: ${msg}`);
    log.error('Self-signed certificate directory creation failed.', err);
    return { success: false, logs, error: msg };
  }

  const result = await runCommand(
    'openssl',
    [
      'req',
      '-x509',
      '-nodes',
      '-days',
      '365',
      '-newkey',
      'rsa:2048',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-subj',
      `/CN=${domain}/O=ServerMon Self-Signed`,
    ],
    logs,
    onLog
  );

  if (!result.success) {
    const msg = 'Self-signed certificate generation failed.';
    onLog(msg);
    logs.push(msg);
    log.error(msg, result.error);
    return { success: false, logs, error: result.error || msg };
  }

  const msg = `Self-signed SSL certificate generated for ${domain}.`;
  onLog(msg);
  logs.push(msg);
  return { success: true, logs };
}

export async function rollbackSslCert(
  domain: string,
  onLog: (line: string) => void
): Promise<void> {
  const safeDomain = normalizeDomain(domain);
  if (!safeDomain) {
    const msg = 'Invalid domain name — skipping SSL certificate rollback.';
    onLog(msg);
    log.warn(msg);
    return;
  }

  onLog(`Rolling back SSL certificate for ${safeDomain}...`);

  if (await hasCertbot()) {
    await runCommand(
      'certbot',
      ['delete', '--cert-name', safeDomain, '--non-interactive'],
      [],
      onLog
    );
  }

  const keyPath = join(CERT_DIR, `${safeDomain}.key`);
  const certPath = join(CERT_DIR, `${safeDomain}.crt`);
  await Promise.all([rm(keyPath, { force: true }), rm(certPath, { force: true })]);
}
