import fs from 'node:fs';

export const SYSTEM_PYTHON_DIST_PACKAGES = '/usr/lib/python3/dist-packages';

const CERTBOT_PYTHON_CONFLICT_PATTERNS = [
  /AttributeError:\s*module\s+'lib'\s+has\s+no\s+attribute\s+'GEN_EMAIL'/i,
  /\/OpenSSL\/crypto\.py/i,
  /\/OpenSSL\/__init__\.py/i,
  /(?:ImportError|AttributeError):[^\n]*(?:OpenSSL|cryptography)/i,
];

export function isCertbotPythonConflict(output: string): boolean {
  return CERTBOT_PYTHON_CONFLICT_PATTERNS.some((pattern) => pattern.test(output));
}

export interface CertbotEnvOptions {
  systemDistPackagesDir?: string;
  existsImpl?: (path: string) => boolean;
}

export function buildCertbotSystemPythonEnv(
  baseEnv?: NodeJS.ProcessEnv,
  opts?: CertbotEnvOptions
): NodeJS.ProcessEnv | undefined;
export function buildCertbotSystemPythonEnv<T extends Record<string, string | undefined>>(
  baseEnv: T,
  opts?: CertbotEnvOptions
): (T & { PYTHONPATH: string }) | undefined;
export function buildCertbotSystemPythonEnv(
  baseEnv: Record<string, string | undefined> = process.env,
  opts: CertbotEnvOptions = {}
): Record<string, string | undefined> | undefined {
  const dir = opts.systemDistPackagesDir ?? SYSTEM_PYTHON_DIST_PACKAGES;
  const existsImpl = opts.existsImpl ?? fs.existsSync;
  if (!existsImpl(dir)) {
    return undefined;
  }

  const current = baseEnv.PYTHONPATH ?? '';
  const entries = current.split(':').filter(Boolean);
  if (entries[0] === dir) {
    return undefined;
  }

  const nextEntries = [dir, ...entries.filter((entry) => entry !== dir)];
  return {
    ...baseEnv,
    PYTHONPATH: nextEntries.join(':'),
  };
}

export function buildCertbotShellPrefix(
  opts: {
    systemDistPackagesDir?: string;
    existsImpl?: (path: string) => boolean;
  } = {}
): string | undefined {
  const dir = opts.systemDistPackagesDir ?? SYSTEM_PYTHON_DIST_PACKAGES;
  const existsImpl = opts.existsImpl ?? fs.existsSync;
  if (!existsImpl(dir)) {
    return undefined;
  }
  return `PYTHONPATH=${dir}\${PYTHONPATH:+:$PYTHONPATH}`;
}
