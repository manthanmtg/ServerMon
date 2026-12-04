# WAHA Instances Module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a ServerMon module that manages multiple WAHA (WhatsApp HTTP API) Docker instances: connect or deploy instances, manage WhatsApp sessions (list/start/stop/restart/logout/QR), monitor health, and open WAHA's dashboard.

**Architecture:** Registry model (`WahaInstance`) + pure WAHA REST client + injectable Docker helpers (deploy/enrichment) + thin admin-guarded API routes + a single client page composed of focused components. Dashboard opens by redirecting through a ServerMon API route to the instance's real dashboard URL (proxied sub-path streaming kept as best-effort fallback because WAHA's Next.js dashboard uses absolute asset paths).

**Tech Stack:** Next.js 16 App Router, TypeScript (no `any`), Mongoose + Zod, Tailwind CSS 4, Vitest (jsdom default; `/** @vitest-environment node */` for route/lib tests), lucide-react icons.

**Spec:** `docs/superpowers/specs/2026-12-04-waha-module-design.md`

**Conventions (apply to every task):**

- Never use `any`, `console.log`, `@ts-ignore`. Use `unknown` + type guards.
- Tests colocated (`*.test.ts(x)`). Route/lib tests start with `/** @vitest-environment node */`.
- Run a single test file with `pnpm vitest run <path>`.
- Commits: imperative subject, only the files the task touched.

---

## File Structure

| File                                    | Responsibility                                                          |
| --------------------------------------- | ----------------------------------------------------------------------- |
| `src/modules/waha/types.ts`             | Shared domain types (session status union, DTOs, snapshots)             |
| `src/models/WahaInstance.ts`            | Mongoose schema + DTO/mask helpers                                      |
| `src/lib/waha/paths.ts`                 | Slug/container-name/data-path/root/api-key/docker-run-args helpers      |
| `src/lib/waha/mock.ts`                  | Deterministic fixtures for `SERVERMON_WAHA_MOCK=1`                      |
| `src/lib/waha/client.ts`                | Pure WAHA REST client (health, sessions, actions, QR)                   |
| `src/lib/waha/docker-enrichment.ts`     | Container lookup via `docker ps` with injectable runner                 |
| `src/lib/waha/deploy.ts`                | Health polling + `deployWahaInstance` orchestration                     |
| `src/lib/waha/service.ts`               | Registry CRUD, DTO mapping, session snapshot/actions, delete cleanup    |
| `src/app/api/modules/waha/instances/**` | Admin-guarded routes (CRUD, test, deploy, sessions, actions, dashboard) |
| `src/modules/waha/module.ts`            | Module definition                                                       |
| `src/modules/waha/ui/WahaPage.tsx`      | Page shell + orchestration                                              |
| `src/modules/waha/ui/components/*.tsx`  | InstanceTable, InstanceFormDialog, CreateInstanceWizard, SessionsPanel  |
| `src/app/waha/page.tsx`                 | App Router page wrapped in `ProShell`                                   |
| `src/components/layout/navigation.ts`   | Nav entry (modify)                                                      |
| `module_ideas/waha.md`, `CLAUDE.md`     | Docs (modify/create)                                                    |

---

# Phase 1 — Model + Lib Foundation

### Task 1: Module domain types

**Files:**

- Create: `src/modules/waha/types.ts`
- Test: `src/modules/waha/types.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { WAHA_SESSION_STATUSES, WahaSession, WahaSessionsSnapshot, WahaInstanceDTO } from './types';

describe('waha types', () => {
  it('exposes the normalized session status union', () => {
    expect(WAHA_SESSION_STATUSES).toEqual([
      'STOPPED',
      'STARTING',
      'SCAN_QR',
      'NEEDS_PASSKEY',
      'WORKING',
      'FAILED',
      'UNKNOWN',
    ]);
  });

  it('WahaSession captures name, status, rawStatus and reason', () => {
    const session: WahaSession = {
      name: 'default',
      status: 'SCAN_QR',
      rawStatus: 'SCAN_QR_CODE',
    };
    expect(session.name).toBe('default');
    expect(session.status).toBe('SCAN_QR');
    expect(session.rawStatus).toBe('SCAN_QR_CODE');
    expect(session.reason).toBeUndefined();
  });

  it('WahaSessionsSnapshot aggregates instance, sessions, container and health', () => {
    const snapshot: WahaSessionsSnapshot = {
      instanceId: '507f1f77bcf86cd799439011',
      instanceName: 'Primary',
      baseUrl: 'http://127.0.0.1:3000',
      sessions: [{ name: 'default', status: 'WORKING' }],
      container: { containerFound: true, state: 'running', status: 'Up 2 hours' },
      healthy: true,
      checkedAt: '2026-12-04T00:00:00.000Z',
    };
    expect(snapshot.sessions).toHaveLength(1);
    expect(snapshot.container.containerFound).toBe(true);
    expect(snapshot.error).toBeUndefined();
  });

  it('WahaInstanceDTO masks the API key', () => {
    const dto: WahaInstanceDTO = {
      id: '1',
      name: 'Primary',
      slug: 'primary',
      baseUrl: 'http://127.0.0.1:3000',
      apiKeyMasked: '••••ab12',
      enabled: true,
      deployment: null,
      lastHealthAt: null,
      lastHealthy: null,
      lastError: null,
      createdAt: '2026-12-04T00:00:00.000Z',
      updatedAt: '2026-12-04T00:00:00.000Z',
    };
    expect(Object.keys(dto)).not.toContain('apiKey');
    expect(dto.apiKeyMasked).toBe('••••ab12');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/modules/waha/types.test.ts`
Expected: FAIL (cannot resolve `./types`)

- [ ] **Step 3: Write the implementation**

```ts
// src/modules/waha/types.ts

export const WAHA_SESSION_STATUSES = [
  'STOPPED',
  'STARTING',
  'SCAN_QR',
  'NEEDS_PASSKEY',
  'WORKING',
  'FAILED',
  'UNKNOWN',
] as const;

export type WahaSessionStatus = (typeof WAHA_SESSION_STATUSES)[number];

export interface WahaSession {
  name: string;
  status: WahaSessionStatus;
  rawStatus?: string;
  reason?: string;
}

export interface WahaContainerInfo {
  containerFound: boolean;
  state?: string;
  status?: string;
  startedAt?: string;
  ports?: string;
}

export interface WahaSessionsSnapshot {
  instanceId: string;
  instanceName: string;
  baseUrl: string;
  sessions: WahaSession[];
  container: WahaContainerInfo;
  healthy: boolean;
  checkedAt: string;
  error?: string;
}

export type WahaSessionAction = 'start' | 'stop' | 'restart' | 'logout' | 'qr';

export interface WahaDeploymentDTO {
  managed: boolean;
  bindAddress?: string;
  port?: number;
  imageTag?: string;
  dataPath?: string;
  status?: 'pending' | 'deploying' | 'running' | 'failed';
  logs?: string[];
  deployedAt?: string | null;
}

export interface WahaInstanceDTO {
  id: string;
  name: string;
  slug: string;
  baseUrl: string;
  apiKeyMasked: string;
  enabled: boolean;
  notes?: string;
  containerName?: string;
  deployment?: WahaDeploymentDTO | null;
  lastHealthAt?: string | null;
  lastHealthy?: boolean | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/modules/waha/types.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/waha/types.ts src/modules/waha/types.test.ts
git commit -m "Add WAHA module domain types"
```

---

### Task 2: WahaInstance model

**Files:**

- Create: `src/models/WahaInstance.ts`
- Test: `src/models/WahaInstance.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { WahaInstanceZodSchema, maskApiKey } from './WahaInstance';

describe('WahaInstanceZodSchema', () => {
  it('accepts a valid connect-mode instance', () => {
    const parsed = WahaInstanceZodSchema.parse({
      name: 'Primary',
      slug: 'primary',
      baseUrl: 'http://127.0.0.1:3000',
      apiKey: 'secret',
    });
    expect(parsed.enabled).toBe(true);
    expect(parsed.slug).toBe('primary');
  });

  it('rejects an invalid slug and missing apiKey', () => {
    expect(() =>
      WahaInstanceZodSchema.parse({ name: 'x', slug: 'Bad Slug!', baseUrl: 'http://x', apiKey: '' })
    ).toThrow();
  });

  it('accepts a managed deployment sub-document', () => {
    const parsed = WahaInstanceZodSchema.parse({
      name: 'Deployed',
      slug: 'deployed',
      baseUrl: 'http://127.0.0.1:3001',
      apiKey: 'k',
      deployment: { managed: true, port: 3001, status: 'pending', logs: [] },
    });
    expect(parsed.deployment?.managed).toBe(true);
    expect(parsed.deployment?.status).toBe('pending');
  });
});

describe('maskApiKey', () => {
  it('keeps only the last 4 characters', () => {
    expect(maskApiKey('abcdefgh')).toBe('••••efgh');
  });
  it('masks short keys fully', () => {
    expect(maskApiKey('abc')).toBe('••••');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/models/WahaInstance.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Write the implementation**

```ts
// src/models/WahaInstance.ts
import mongoose, { Schema, Document, Model } from 'mongoose';
import { z } from 'zod';

export const WAHA_DEPLOYMENT_STATUSES = ['pending', 'deploying', 'running', 'failed'] as const;

export const WahaDeploymentZodSchema = z.object({
  managed: z.boolean().default(true),
  bindAddress: z.enum(['127.0.0.1', '0.0.0.0']).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  imageTag: z.string().max(120).optional(),
  dataPath: z.string().max(500).optional(),
  status: z.enum(WAHA_DEPLOYMENT_STATUSES).optional(),
  logs: z.array(z.string()).max(200).default([]),
  deployedAt: z.date().optional(),
});

export const WahaInstanceZodSchema = z.object({
  name: z.string().min(1).max(120).trim(),
  slug: z
    .string()
    .min(1)
    .max(120)
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  baseUrl: z.string().min(1).max(500),
  apiKey: z.string().min(1).max(500),
  enabled: z.boolean().default(true),
  notes: z.string().max(500).optional(),
  containerName: z.string().max(120).optional(),
  deployment: WahaDeploymentZodSchema.optional(),
  lastHealthAt: z.date().optional(),
  lastHealthy: z.boolean().optional(),
  lastError: z.string().max(1000).optional(),
});

export interface IWahaInstanceDeployment {
  managed: boolean;
  bindAddress?: string;
  port?: number;
  imageTag?: string;
  dataPath?: string;
  status?: (typeof WAHA_DEPLOYMENT_STATUSES)[number];
  logs?: string[];
  deployedAt?: Date;
}

export interface IWahaInstance extends Document {
  name: string;
  slug: string;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  notes?: string;
  containerName?: string;
  deployment?: IWahaInstanceDeployment;
  lastHealthAt?: Date;
  lastHealthy?: boolean;
  lastError?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const WahaInstanceSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, index: true, trim: true },
    baseUrl: { type: String, required: true, maxlength: 500 },
    apiKey: { type: String, required: true, maxlength: 500 },
    enabled: { type: Boolean, default: true },
    notes: { type: String, maxlength: 500 },
    containerName: { type: String, maxlength: 120 },
    deployment: {
      type: {
        managed: { type: Boolean, default: true },
        bindAddress: { type: String, enum: ['127.0.0.1', '0.0.0.0'] },
        port: { type: Number },
        imageTag: { type: String, maxlength: 120 },
        dataPath: { type: String, maxlength: 500 },
        status: { type: String, enum: WAHA_DEPLOYMENT_STATUSES },
        logs: { type: [String], default: [] },
        deployedAt: { type: Date },
      },
      default: undefined,
    },
    lastHealthAt: { type: Date },
    lastHealthy: { type: Boolean },
    lastError: { type: String, maxlength: 1000 },
  },
  { timestamps: true }
);

const WahaInstance: Model<IWahaInstance> =
  (mongoose.models.WahaInstance as Model<IWahaInstance>) ||
  mongoose.model<IWahaInstance>('WahaInstance', WahaInstanceSchema);

export function maskApiKey(apiKey: string): string {
  if (apiKey.length <= 4) return '••••';
  return `••••${apiKey.slice(-4)}`;
}

export default WahaInstance;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/models/WahaInstance.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add src/models/WahaInstance.ts src/models/WahaInstance.test.ts
git commit -m "Add WahaInstance model with deployment sub-document"
```

---

### Task 3: Path/deploy-request helpers (`paths.ts`)

**Files:**

- Create: `src/lib/waha/paths.ts`
- Test: `src/lib/waha/paths.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { describe, expect, it, afterEach, vi } from 'vitest';
import {
  WAHA_IMAGE,
  buildWahaDockerRunRequest,
  generateWahaApiKey,
  getLanBaseUrl,
  getWahaContainerName,
  getWahaDataPath,
  getWahaRoot,
  redactDockerArgs,
  sanitizeWahaSlug,
} from './paths';

afterEach(() => vi.unstubAllEnvs());

describe('paths helpers', () => {
  it('getWahaRoot honors SERVERMON_WAHA_ROOT', () => {
    vi.stubEnv('SERVERMON_WAHA_ROOT', '/opt/waha-data');
    expect(getWahaRoot()).toBe('/opt/waha-data');
  });

  it('getWahaDataPath nests sessions under the root', () => {
    expect(getWahaDataPath('primary', '/opt/waha-data')).toBe('/opt/waha-data/primary/sessions');
  });

  it('sanitizeWahaSlug lowercases and dashes', () => {
    expect(sanitizeWahaSlug('My WAHA Server!')).toBe('my-waha-server');
    expect(sanitizeWahaSlug('   ')).toBe('waha');
  });

  it('getWahaContainerName prefixes with servermon-waha-', () => {
    expect(getWahaContainerName('Primary')).toBe('servermon-waha-primary');
  });

  it('generateWahaApiKey is 48 hex chars', () => {
    expect(generateWahaApiKey()).toMatch(/^[a-f0-9]{48}$/);
  });

  it('buildWahaDockerRunRequest builds the docker run argv', () => {
    const request = buildWahaDockerRunRequest({
      slug: 'primary',
      port: 3000,
      apiKey: 'secret',
      imageTag: 'latest',
      dataPath: '/var/lib/servermon/waha/primary/sessions',
    });
    expect(request.containerName).toBe('servermon-waha-primary');
    expect(request.image).toBe(`${WAHA_IMAGE}:latest`);
    expect(request.args).toEqual([
      'run',
      '-d',
      '--name',
      'servermon-waha-primary',
      '--restart',
      'unless-stopped',
      '-p',
      '127.0.0.1:3000:3000',
      '-v',
      '/var/lib/servermon/waha/primary/sessions:/app/.sessions',
      '-e',
      'WHATSAPP_API_KEY=secret',
      '-e',
      'WHATSAPP_DEFAULT_ENGINE=WEBJS',
      `${WAHA_IMAGE}:latest`,
    ]);
  });

  it('buildWahaDockerRunRequest honors 0.0.0.0 bind address', () => {
    const request = buildWahaDockerRunRequest({
      slug: 'primary',
      port: 3000,
      apiKey: 'secret',
      bindAddress: '0.0.0.0',
    });
    expect(request.args).toContain('-p');
    expect(request.args).toContain('0.0.0.0:3000:3000');
  });

  it('redactDockerArgs masks the API key env value', () => {
    const request = buildWahaDockerRunRequest({ slug: 'x', port: 3000, apiKey: 'topsecret' });
    const redacted = redactDockerArgs(request.args);
    expect(redacted.join(' ')).not.toContain('topsecret');
    expect(redacted).toContain('WHATSAPP_API_KEY=********');
  });

  it('getLanBaseUrl falls back to localhost', () => {
    expect(getLanBaseUrl(3000)).toMatch(/^http:\/\/(localhost|[^:]+):3000$/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/lib/waha/paths.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/waha/paths.ts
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
  return path.join(root, slug, 'sessions');
}

export function sanitizeWahaSlug(input: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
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
  const containerName = getWahaContainerName(input.slug);
  const image = `${WAHA_IMAGE}:${input.imageTag ?? WAHA_DEFAULT_IMAGE_TAG}`;
  const dataPath = input.dataPath ?? getWahaDataPath(sanitizeWahaSlug(input.slug));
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

export function redactDockerArgs(args: string[]): string[] {
  return args.map((arg) => (/^WHATSAPP_API_KEY=/.test(arg) ? 'WHATSAPP_API_KEY=********' : arg));
}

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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/lib/waha/paths.test.ts`
Expected: PASS (9 tests)

- [ ] **Step 5: Commit**

```bash
git add src/lib/waha/paths.ts src/lib/waha/paths.test.ts
git commit -m "Add WAHA path and docker run request helpers"
```

---

### Task 4: WAHA mock fixtures (`mock.ts`)

**Files:**

- Create: `src/lib/waha/mock.ts`

- [ ] **Step 1: Write the implementation** (pure fixtures; covered indirectly by client mock-mode tests)

```ts
// src/lib/waha/mock.ts
import type { WahaSession, WahaSessionAction } from '@/modules/waha/types';

const MOCK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const mockSessions: WahaSession[] = [
  { name: 'default', status: 'WORKING', rawStatus: 'WORKING' },
  { name: 'sandbox', status: 'SCAN_QR', rawStatus: 'SCAN_QR_CODE' },
  { name: 'broken', status: 'FAILED', rawStatus: 'FAILED', reason: 'Mocked failure' },
];

export function mockWahaHealth(): boolean {
  return true;
}

export function mockWahaListSessions(): WahaSession[] {
  return mockSessions;
}

export function mockWahaSessionAction(session: string, action: WahaSessionAction): void {
  if (session === 'missing') {
    throw new Error(`WAHA session not found: missing (${action})`);
  }
}

export function mockWahaQrImage(): Uint8Array {
  return new Uint8Array(Buffer.from(MOCK_PNG_BASE64, 'base64'));
}
```

- [ ] **Step 2: Commit**

```bash
git add src/lib/waha/mock.ts
git commit -m "Add WAHA mock fixtures for SERVERMON_WAHA_MOCK"
```

---

### Task 5: WAHA REST client (`client.ts`)

**Files:**

- Create: `src/lib/waha/client.ts`
- Test: `src/lib/waha/client.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WahaHttpError,
  normalizeWahaSession,
  wahaHealth,
  wahaListSessions,
  wahaQrImage,
  wahaSessionAction,
} from './client';

const opts = { baseUrl: 'http://127.0.0.1:3000/', apiKey: 'test-key' };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('normalizeWahaSession', () => {
  it('maps WAHA statuses to normalized union', () => {
    expect(normalizeWahaSession({ name: 'a', status: 'SCAN_QR_CODE' }).status).toBe('SCAN_QR');
    expect(normalizeWahaSession({ name: 'a', status: 'WORKING' }).status).toBe('WORKING');
    expect(normalizeWahaSession({ name: 'a', status: 'PASSKEY_REQUIRED' }).status).toBe(
      'NEEDS_PASSKEY'
    );
  });

  it('passes through unknown statuses and setError reason', () => {
    const normalized = normalizeWahaSession({
      name: 'a',
      status: 'FUTURE_STATUS',
      setError: 'banned',
    });
    expect(normalized.status).toBe('UNKNOWN');
    expect(normalized.rawStatus).toBe('FUTURE_STATUS');
    expect(normalized.reason).toBe('banned');
  });
});

describe('wahaHealth', () => {
  it('requests /health with the API key header and trims the base URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(wahaHealth(opts)).resolves.toBe(true);
    expect(String(fetchMock.mock.calls[0][0])).toBe('http://127.0.0.1:3000/health');
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toEqual({
      'X-Api-Key': 'test-key',
    });
  });

  it('returns false on 503', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await expect(wahaHealth(opts)).resolves.toBe(false);
  });
});

describe('wahaListSessions', () => {
  it('normalizes the sessions payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify([{ name: 'default', status: 'SCAN_QR_CODE' }]), {
          status: 200,
        })
      )
    );
    const sessions = await wahaListSessions(opts);
    expect(sessions).toEqual([{ name: 'default', status: 'SCAN_QR', rawStatus: 'SCAN_QR_CODE' }]);
  });

  it('throws WahaHttpError on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"message":"nope"}', { status: 401 }))
    );
    await expect(wahaListSessions(opts)).rejects.toBeInstanceOf(WahaHttpError);
  });

  it('throws on a non-array payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"x":1}', { status: 200 })));
    await expect(wahaListSessions(opts)).rejects.toThrow(/invalid response/i);
  });
});

describe('wahaSessionAction', () => {
  it('POSTs to the session action endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await wahaSessionAction(opts, 'default', 'start');
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'http://127.0.0.1:3000/api/sessions/default/start'
    );
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('POST');
  });
});

describe('wahaQrImage', () => {
  it('fetches the QR as PNG bytes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
    );
    const bytes = await wahaQrImage(opts, 'default');
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain(
      '/api/default/auth/qr?format=image'
    );
  });
});

describe('mock mode', () => {
  it('never touches the network when SERVERMON_WAHA_MOCK=1', async () => {
    vi.stubEnv('SERVERMON_WAHA_MOCK', '1');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(wahaHealth(opts)).resolves.toBe(true);
    await expect(wahaListSessions(opts)).resolves.toHaveLength(3);
    await expect(wahaQrImage(opts, 'default')).resolves.toBeInstanceOf(Uint8Array);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/lib/waha/client.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/waha/client.ts
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { WahaSession, WahaSessionAction, WahaSessionStatus } from '@/modules/waha/types';
import {
  mockWahaHealth,
  mockWahaListSessions,
  mockWahaQrImage,
  mockWahaSessionAction,
} from './mock';

export interface WahaClientOptions {
  baseUrl: string;
  apiKey: string;
  timeout?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export class WahaHttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'WahaHttpError';
    this.statusCode = statusCode;
  }
}

interface WahaApiSession {
  name: string;
  status: string;
  setError?: string | null;
}

const STATUS_MAP: Record<string, WahaSessionStatus> = {
  STOPPED: 'STOPPED',
  STARTING: 'STARTING',
  SCAN_QR_CODE: 'SCAN_QR',
  PASSKEY_REQUIRED: 'NEEDS_PASSKEY',
  PASSKEY_CONFIRMATION_REQUIRED: 'NEEDS_PASSKEY',
  WORKING: 'WORKING',
  FAILED: 'FAILED',
};

export function normalizeWahaSession(session: WahaApiSession): WahaSession {
  return {
    name: session.name,
    status: STATUS_MAP[session.status] ?? 'UNKNOWN',
    rawStatus: session.status,
    reason: typeof session.setError === 'string' && session.setError ? session.setError : undefined,
  };
}

export function isWahaMockMode(): boolean {
  return process.env.SERVERMON_WAHA_MOCK === '1';
}

export function normalizeWahaBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function buildHeaders(apiKey: string): Record<string, string> {
  return { 'X-Api-Key': apiKey };
}

async function wahaRequestJson<T>(
  opts: WahaClientOptions,
  path: string,
  init: { method?: string; body?: unknown } = {}
): Promise<T> {
  const base = normalizeWahaBaseUrl(opts.baseUrl);
  const response = await resilientFetch(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...buildHeaders(opts.apiKey),
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    timeout: opts.timeout ?? DEFAULT_TIMEOUT_MS,
  });
  if (!response.ok) {
    const payload = await safeJson<{ message?: string; error?: string }>(response);
    const detail = payload?.message || payload?.error || `HTTP ${response.status}`;
    throw new WahaHttpError(response.status, `WAHA ${path} failed: ${detail}`);
  }
  const data = await safeJson<T>(response);
  if (data === null) {
    throw new WahaHttpError(response.status, `WAHA ${path} returned an invalid response`);
  }
  return data;
}

export async function wahaHealth(opts: WahaClientOptions): Promise<boolean> {
  if (isWahaMockMode()) return mockWahaHealth();
  const base = normalizeWahaBaseUrl(opts.baseUrl);
  const response = await resilientFetch(`${base}/health`, {
    headers: buildHeaders(opts.apiKey),
    timeout: opts.timeout ?? DEFAULT_TIMEOUT_MS,
  });
  return response.ok;
}

export async function wahaListSessions(opts: WahaClientOptions): Promise<WahaSession[]> {
  if (isWahaMockMode()) return mockWahaListSessions();
  const data = await wahaRequestJson<WahaApiSession[]>(opts, '/api/sessions');
  if (!Array.isArray(data)) {
    throw new WahaHttpError(200, 'WAHA /api/sessions returned an invalid response');
  }
  return data.map(normalizeWahaSession);
}

export async function wahaSessionAction(
  opts: WahaClientOptions,
  session: string,
  action: Exclude<WahaSessionAction, 'qr'>
): Promise<void> {
  if (isWahaMockMode()) return mockWahaSessionAction(session, action);
  await wahaRequestJson(opts, `/api/sessions/${encodeURIComponent(session)}/${action}`, {
    method: 'POST',
    body: {},
  });
}

export async function wahaQrImage(opts: WahaClientOptions, session: string): Promise<Uint8Array> {
  if (isWahaMockMode()) return mockWahaQrImage();
  const base = normalizeWahaBaseUrl(opts.baseUrl);
  const response = await resilientFetch(
    `${base}/api/${encodeURIComponent(session)}/auth/qr?format=image`,
    { headers: buildHeaders(opts.apiKey), timeout: opts.timeout ?? DEFAULT_TIMEOUT_MS }
  );
  if (!response.ok) {
    throw new WahaHttpError(
      response.status,
      `WAHA QR for session ${session} failed: HTTP ${response.status}`
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/lib/waha/client.test.ts`
Expected: PASS (11 tests)

- [ ] **Step 5: Commit**

```bash
git add src/lib/waha/client.ts src/lib/waha/client.test.ts
git commit -m "Add WAHA REST client with mock mode"
```

---

### Task 6: Docker enrichment (`docker-enrichment.ts`)

**Files:**

- Create: `src/lib/waha/docker-enrichment.ts`
- Test: `src/lib/waha/docker-enrichment.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { findWahaContainer, parseDockerPsOutput, DockerCommandRunner } from './docker-enrichment';

const PS_OUTPUT = [
  '{"ID":"abc123","Names":"servermon-waha-primary","Image":"devlikeapro/waha:latest","State":"running","Status":"Up 2 hours","Ports":"127.0.0.1:3000->3000/tcp","CreatedAt":"2026-12-01 10:00:00 +0000 UTC"}',
  '{"ID":"def456","Names":"other-app","Image":"nginx:latest","State":"running","Status":"Up 3 days","Ports":"","CreatedAt":"2026-11-01 10:00:00 +0000 UTC"}',
].join('\n');

function runner(output: string, code = 0): DockerCommandRunner {
  return { run: async () => ({ code, output }) };
}

describe('parseDockerPsOutput', () => {
  it('parses NDJSON lines and skips garbage', () => {
    const lines = parseDockerPsOutput(`${PS_OUTPUT}\nnot-json`);
    expect(lines).toHaveLength(2);
    expect(lines[0].Names).toBe('servermon-waha-primary');
  });
});

describe('findWahaContainer', () => {
  it('matches by configured container name', async () => {
    const info = await findWahaContainer('servermon-waha-primary', runner(PS_OUTPUT));
    expect(info.containerFound).toBe(true);
    expect(info.state).toBe('running');
    expect(info.status).toBe('Up 2 hours');
  });

  it('falls back to the WAHA image prefix', async () => {
    const info = await findWahaContainer('does-not-exist', runner(PS_OUTPUT));
    expect(info.containerFound).toBe(true);
    expect(info.state).toBe('running');
  });

  it('reports not found when nothing matches', async () => {
    const info = await findWahaContainer(undefined, runner(PS_OUTPUT));
    expect(info).toEqual({ containerFound: false });
  });

  it('degrades to not-found when docker fails', async () => {
    const info = await findWahaContainer('x', runner('docker: command not found', 127));
    expect(info.containerFound).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/lib/waha/docker-enrichment.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/waha/docker-enrichment.ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { WahaContainerInfo } from '@/modules/waha/types';
import { WAHA_IMAGE } from './paths';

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
    if (result.code !== 0) return notFound;
    const lines = parseDockerPsOutput(result.output);
    const match =
      (containerName ? lines.find((line) => line.Names === containerName) : undefined) ??
      lines.find(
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
  } catch {
    return notFound;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/lib/waha/docker-enrichment.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add src/lib/waha/docker-enrichment.ts src/lib/waha/docker-enrichment.test.ts
git commit -m "Add WAHA docker container enrichment"
```

---

### Task 7: Registry service (`service.ts`)

**Files:**

- Create: `src/lib/waha/service.ts`
- Test: `src/lib/waha/service.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IWahaInstance } from '@/models/WahaInstance';

const { mockFindOne, mockFindById, mockCreate, mockRm, mockMkdir, mockHealth } = vi.hoisted(() => ({
  mockFindOne: vi.fn(),
  mockFindById: vi.fn(),
  mockCreate: vi.fn(),
  mockRm: vi.fn(),
  mockMkdir: vi.fn(),
  mockHealth: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock('node:fs/promises', () => ({ rm: mockRm, mkdir: mockMkdir }));
vi.mock('@/lib/waha/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/waha/client')>();
  return { ...actual, wahaHealth: mockHealth };
});

vi.mock('@/models/WahaInstance', () => ({
  default: { findOne: mockFindOne, findById: mockFindById, create: mockCreate },
  maskApiKey: (key: string) => (key.length <= 4 ? '••••' : `••••${key.slice(-4)}`),
}));

import {
  WahaCreateSchema,
  checkWahaInstanceHealth,
  createWahaInstance,
  deleteWahaInstance,
  listWahaInstances,
  updateWahaInstance,
} from './service';
import type { DockerCommandRunner } from './docker-enrichment';

function makeDoc(overrides: Partial<IWahaInstance> = {}): IWahaInstance {
  return {
    _id: { toString: () => 'inst-1' },
    name: 'Primary',
    slug: 'primary',
    baseUrl: 'http://127.0.0.1:3000',
    apiKey: 'secret-key-1234',
    enabled: true,
    notes: undefined,
    containerName: undefined,
    deployment: undefined,
    lastHealthAt: undefined,
    lastHealthy: undefined,
    lastError: undefined,
    createdAt: new Date('2026-12-04T00:00:00Z'),
    updatedAt: new Date('2026-12-04T00:00:00Z'),
    ...overrides,
  } as unknown as IWahaInstance;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFindOne.mockResolvedValue(null);
  mockRm.mockResolvedValue(undefined);
  mockMkdir.mockResolvedValue(undefined);
});

describe('WahaCreateSchema', () => {
  it('accepts connect and deploy modes', () => {
    expect(
      WahaCreateSchema.parse({ mode: 'connect', name: 'A', baseUrl: 'http://x', apiKey: 'k' }).mode
    ).toBe('connect');
    expect(WahaCreateSchema.parse({ mode: 'deploy', name: 'A', port: 3000 }).mode).toBe('deploy');
  });
  it('rejects unknown modes and bad ports', () => {
    expect(() => WahaCreateSchema.parse({ mode: 'other', name: 'A' })).toThrow();
    expect(() => WahaCreateSchema.parse({ mode: 'deploy', name: 'A', port: 99999 })).toThrow();
  });
});

describe('createWahaInstance (connect)', () => {
  it('creates a connected instance and masks the key in the DTO', async () => {
    mockCreate.mockResolvedValue(makeDoc());
    const dto = await createWahaInstance({
      mode: 'connect',
      name: 'Primary',
      baseUrl: 'http://127.0.0.1:3000',
      apiKey: 'secret-key-1234',
    });
    expect(dto.apiKeyMasked).toBe('••••1234');
    expect(dto).not.toHaveProperty('apiKey');
    expect(dto.slug).toBe('primary');
  });
});

describe('createWahaInstance (deploy)', () => {
  it('generates an API key, stores deployment, returns the key exactly once', async () => {
    let stored: Record<string, unknown> | undefined;
    mockCreate.mockImplementation(async (input: Record<string, unknown>) => {
      stored = input;
      return makeDoc({ slug: 'waha', apiKey: (input as { apiKey: string }).apiKey });
    });
    const dto = await createWahaInstance({ mode: 'deploy', name: 'Waha', port: 3000 });
    const deployment = stored?.deployment as { managed: boolean; port: number; status: string };
    expect(deployment).toMatchObject({
      managed: true,
      port: 3000,
      status: 'pending',
      bindAddress: '127.0.0.1',
    });
    expect((stored as { baseUrl: string }).baseUrl).toBe('http://127.0.0.1:3000');
    expect(dto.apiKey).toMatch(/^[a-f0-9]{48}$/);
  });
});

describe('updateWahaInstance', () => {
  it('applies partial updates and saves', async () => {
    const doc = makeDoc();
    doc.save = vi.fn().mockResolvedValue(doc);
    mockFindById.mockResolvedValue(doc);
    const dto = await updateWahaInstance('inst-1', { enabled: false, notes: 'hi' });
    expect(doc.enabled).toBe(false);
    expect(doc.notes).toBe('hi');
    expect(doc.save).toHaveBeenCalledOnce();
    expect(dto.enabled).toBe(false);
  });
  it('throws when the instance does not exist', async () => {
    mockFindById.mockResolvedValue(null);
    await expect(updateWahaInstance('missing', {})).rejects.toThrow('not found');
  });
});

describe('listWahaInstances', () => {
  it('returns DTOs with masked keys', async () => {
    mockFindOne; // not used here
    const { default: model } = await import('@/models/WahaInstance');
    vi.mocked(model.find as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      sort: vi.fn().mockResolvedValue([makeDoc()]),
    });
    const list = await listWahaInstances();
    expect(list).toHaveLength(1);
    expect(list[0].apiKeyMasked).toBe('••••1234');
  });
});

describe('deleteWahaInstance', () => {
  it('removes only the registry entry for connected instances', async () => {
    const doc = makeDoc();
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    mockFindById.mockResolvedValue(doc);
    const runner: DockerCommandRunner = { run: vi.fn() };
    const result = await deleteWahaInstance('inst-1', runner);
    expect((runner.run as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    expect(mockRm).not.toHaveBeenCalled();
    expect(doc.deleteOne).toHaveBeenCalledOnce();
    expect(result.message).toContain('Primary');
  });

  it('removes container and data for managed instances', async () => {
    const doc = makeDoc({
      containerName: 'servermon-waha-primary',
      deployment: {
        managed: true,
        port: 3000,
        status: 'running',
        dataPath: '/var/lib/servermon/waha/primary/sessions',
      },
    });
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    mockFindById.mockResolvedValue(doc);
    const runMock = vi.fn().mockResolvedValue({ code: 0, output: '' });
    const result = await deleteWahaInstance('inst-1', { run: runMock });
    expect(runMock).toHaveBeenCalledWith(['rm', '-f', 'servermon-waha-primary']);
    expect(mockRm).toHaveBeenCalledWith('/var/lib/servermon/waha/primary/sessions', {
      recursive: true,
      force: true,
    });
    expect(result.message).toContain('container');
  });

  it('refuses to delete data paths outside the WAHA root', async () => {
    const doc = makeDoc({
      deployment: { managed: true, dataPath: '/etc/passwd' },
    });
    doc.deleteOne = vi.fn().mockResolvedValue(doc);
    mockFindById.mockResolvedValue(doc);
    await deleteWahaInstance('inst-1', { run: vi.fn() });
    expect(mockRm).not.toHaveBeenCalled();
  });
});

describe('checkWahaInstanceHealth', () => {
  it('records healthy state', async () => {
    const doc = makeDoc();
    doc.save = vi.fn().mockResolvedValue(doc);
    mockFindById.mockResolvedValue(doc);
    mockHealth.mockResolvedValue(true);
    const result = await checkWahaInstanceHealth('inst-1');
    expect(result.healthy).toBe(true);
    expect(doc.lastHealthy).toBe(true);
    expect(doc.save).toHaveBeenCalledOnce();
  });

  it('records the error message on failure', async () => {
    const doc = makeDoc();
    doc.save = vi.fn().mockResolvedValue(doc);
    mockFindById.mockResolvedValue(doc);
    mockHealth.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const result = await checkWahaInstanceHealth('inst-1');
    expect(result.healthy).toBe(false);
    expect(result.error).toContain('ECONNREFUSED');
    expect(doc.lastError).toContain('ECONNREFUSED');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/lib/waha/service.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/waha/service.ts
import { rm } from 'node:fs/promises';
import { z } from 'zod';
import { connectDB } from '@/lib/db';
import WahaInstance, { IWahaInstance, maskApiKey } from '@/models/WahaInstance';
import type {
  WahaInstanceDTO,
  WahaSession,
  WahaSessionAction,
  WahaSessionsSnapshot,
} from '@/modules/waha/types';
import { wahaHealth, wahaListSessions, wahaQrImage, wahaSessionAction } from './client';
import {
  DockerCommandRunner,
  defaultDockerCommandRunner,
  findWahaContainer,
} from './docker-enrichment';
import {
  generateWahaApiKey,
  getLanBaseUrl,
  getWahaContainerName,
  getWahaDataPath,
  getWahaRoot,
  sanitizeWahaSlug,
} from './paths';

const ConnectSchema = z.object({
  mode: z.literal('connect'),
  name: z.string().min(1).max(120).trim(),
  baseUrl: z.string().url().max(500),
  apiKey: z.string().min(1).max(500),
  notes: z.string().max(500).optional(),
  containerName: z.string().max(120).optional(),
});

const DeploySchema = z.object({
  mode: z.literal('deploy'),
  name: z.string().min(1).max(120).trim(),
  port: z.coerce.number().int().min(1).max(65535),
  bindAll: z.boolean().default(false),
  imageTag: z
    .string()
    .regex(/^[A-Za-z0-9._-]+$/)
    .max(120)
    .optional(),
  notes: z.string().max(500).optional(),
});

export const WahaCreateSchema = z.discriminatedUnion('mode', [ConnectSchema, DeploySchema]);

export const WahaUpdateSchema = z.object({
  name: z.string().min(1).max(120).trim().optional(),
  baseUrl: z.string().url().max(500).optional(),
  apiKey: z.string().min(1).max(500).optional(),
  enabled: z.boolean().optional(),
  notes: z.string().max(500).nullable().optional(),
  containerName: z.string().max(120).nullable().optional(),
});

export function toWahaInstanceDTO(
  doc: IWahaInstance,
  options: { includeApiKey?: boolean } = {}
): WahaInstanceDTO & { apiKey?: string } {
  const deployment = doc.deployment;
  const dto: WahaInstanceDTO & { apiKey?: string } = {
    id: String(doc._id),
    name: doc.name,
    slug: doc.slug,
    baseUrl: doc.baseUrl,
    apiKeyMasked: maskApiKey(doc.apiKey),
    enabled: doc.enabled,
    notes: doc.notes,
    containerName: doc.containerName,
    deployment: deployment
      ? {
          managed: deployment.managed,
          bindAddress: deployment.bindAddress,
          port: deployment.port,
          imageTag: deployment.imageTag,
          dataPath: deployment.dataPath,
          status: deployment.status,
          logs: deployment.logs ?? [],
          deployedAt: deployment.deployedAt ? deployment.deployedAt.toISOString() : null,
        }
      : null,
    lastHealthAt: doc.lastHealthAt ? doc.lastHealthAt.toISOString() : null,
    lastHealthy: doc.lastHealthy ?? null,
    lastError: doc.lastError ?? null,
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : new Date().toISOString(),
  };
  if (options.includeApiKey) dto.apiKey = doc.apiKey;
  return dto;
}

async function uniqueWahaSlug(base: string): Promise<string> {
  let candidate = base;
  for (let attempt = 2; attempt < 100; attempt += 1) {
    const existing = await WahaInstance.findOne({ slug: candidate }).lean();
    if (!existing) return candidate;
    candidate = `${base}-${attempt}`;
  }
  return `${base}-${Date.now()}`;
}

export async function listWahaInstances(): Promise<WahaInstanceDTO[]> {
  await connectDB();
  const docs = await WahaInstance.find().sort({ createdAt: 1 }).lean<IWahaInstance[]>();
  return docs.map((doc) => toWahaInstanceDTO(doc));
}

export async function createWahaInstance(
  input: z.infer<typeof WahaCreateSchema>
): Promise<WahaInstanceDTO & { apiKey?: string }> {
  await connectDB();
  if (input.mode === 'connect') {
    const slug = await uniqueWahaSlug(sanitizeWahaSlug(input.name));
    const doc = await WahaInstance.create({
      name: input.name,
      slug,
      baseUrl: input.baseUrl,
      apiKey: input.apiKey,
      notes: input.notes,
      containerName: input.containerName,
    });
    return toWahaInstanceDTO(doc as IWahaInstance);
  }
  const slug = await uniqueWahaSlug(sanitizeWahaSlug(input.name));
  const bindAddress = input.bindAll ? '0.0.0.0' : '127.0.0.1';
  const apiKey = generateWahaApiKey();
  const doc = await WahaInstance.create({
    name: input.name,
    slug,
    baseUrl:
      bindAddress === '0.0.0.0' ? getLanBaseUrl(input.port) : `http://127.0.0.1:${input.port}`,
    apiKey,
    notes: input.notes,
    deployment: {
      managed: true,
      bindAddress,
      port: input.port,
      imageTag: input.imageTag,
      status: 'pending',
      logs: [],
    },
  });
  return toWahaInstanceDTO(doc as IWahaInstance, { includeApiKey: true });
}

export async function updateWahaInstance(
  id: string,
  input: z.infer<typeof WahaUpdateSchema>
): Promise<WahaInstanceDTO> {
  await connectDB();
  const doc = await WahaInstance.findById(id);
  if (!doc) throw new Error('WAHA instance not found');
  if (input.name !== undefined) doc.name = input.name;
  if (input.baseUrl !== undefined) doc.baseUrl = input.baseUrl;
  if (input.apiKey !== undefined) doc.apiKey = input.apiKey;
  if (input.enabled !== undefined) doc.enabled = input.enabled;
  if (input.notes !== undefined) doc.notes = input.notes ?? undefined;
  if (input.containerName !== undefined) doc.containerName = input.containerName ?? undefined;
  await doc.save();
  return toWahaInstanceDTO(doc);
}

export async function deleteWahaInstance(
  id: string,
  runner: DockerCommandRunner = defaultDockerCommandRunner
): Promise<{ message: string }> {
  await connectDB();
  const doc = await WahaInstance.findById(id);
  if (!doc) throw new Error('WAHA instance not found');
  let message = `Removed WAHA instance ${doc.name}`;
  if (doc.deployment?.managed) {
    const containerName = doc.containerName ?? getWahaContainerName(doc.slug);
    await runner.run(['rm', '-f', containerName]);
    message += ` and container ${containerName}`;
    const dataPath = doc.deployment.dataPath ?? getWahaDataPath(doc.slug);
    if (dataPath.startsWith(getWahaRoot())) {
      await rm(dataPath, { recursive: true, force: true });
      message += ' and data';
    }
  }
  await doc.deleteOne();
  return { message };
}

export async function checkWahaInstanceHealth(
  id: string
): Promise<{ healthy: boolean; error?: string }> {
  await connectDB();
  const doc = await WahaInstance.findById(id);
  if (!doc) throw new Error('WAHA instance not found');
  try {
    const healthy = await wahaHealth({ baseUrl: doc.baseUrl, apiKey: doc.apiKey });
    doc.lastHealthy = healthy;
    doc.lastHealthAt = new Date();
    doc.lastError = healthy ? undefined : 'WAHA /health did not respond with 200';
    await doc.save();
    return { healthy };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    doc.lastHealthy = false;
    doc.lastHealthAt = new Date();
    doc.lastError = message;
    await doc.save();
    return { healthy: false, error: message };
  }
}

export async function getWahaInstanceSessions(id: string): Promise<WahaSessionsSnapshot> {
  await connectDB();
  const doc = await WahaInstance.findById(id);
  if (!doc) throw new Error('WAHA instance not found');
  let sessions: WahaSession[] = [];
  let healthy = false;
  let error: string | undefined;
  try {
    sessions = await wahaListSessions({ baseUrl: doc.baseUrl, apiKey: doc.apiKey });
    healthy = true;
  } catch (err: unknown) {
    error = err instanceof Error ? err.message : String(err);
  }
  const container = await findWahaContainer(doc.containerName);
  doc.lastHealthy = healthy;
  doc.lastHealthAt = new Date();
  doc.lastError = error;
  await doc.save();
  return {
    instanceId: String(doc._id),
    instanceName: doc.name,
    baseUrl: doc.baseUrl,
    sessions,
    container,
    healthy,
    error,
    checkedAt: new Date().toISOString(),
  };
}

export async function runWahaSessionAction(
  id: string,
  session: string,
  action: WahaSessionAction
): Promise<{ qr?: string }> {
  await connectDB();
  const doc = await WahaInstance.findById(id);
  if (!doc) throw new Error('WAHA instance not found');
  const clientOptions = { baseUrl: doc.baseUrl, apiKey: doc.apiKey };
  if (action === 'qr') {
    const bytes = await wahaQrImage(clientOptions, session);
    return { qr: `data:image/png;base64,${Buffer.from(bytes).toString('base64')}` };
  }
  await wahaSessionAction(clientOptions, session, action);
  return {};
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/lib/waha/service.test.ts`
Expected: PASS (12 tests)

- [ ] **Step 5: Commit**

```bash
git add src/lib/waha/service.ts src/lib/waha/service.test.ts
git commit -m "Add WAHA instance registry service"
```

---

### Task 8: Deploy orchestration (`deploy.ts`)

**Files:**

- Create: `src/lib/waha/deploy.ts`
- Test: `src/lib/waha/deploy.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IWahaInstance } from '@/models/WahaInstance';
import { DockerCommandRunner } from './docker-enrichment';

const { mockFindById, mockMkdir, mockToDTO } = vi.hoisted(() => ({
  mockFindById: vi.fn(),
  mockMkdir: vi.fn(),
  mockToDTO: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock('node:fs/promises', () => ({ mkdir: mockMkdir }));
vi.mock('@/models/WahaInstance', () => ({
  default: { findById: mockFindById },
  maskApiKey: (key: string) => (key.length <= 4 ? '••••' : `••••${key.slice(-4)}`),
}));
vi.mock('./service', () => ({ toWahaInstanceDTO: mockToDTO }));

import { waitForWahaHealth, deployWahaInstance } from './deploy';

function makeDoc(overrides: Partial<IWahaInstance> = {}): IWahaInstance {
  return {
    _id: { toString: () => 'inst-1' },
    name: 'Primary',
    slug: 'primary',
    baseUrl: 'http://127.0.0.1:3000',
    apiKey: 'secret-key-1234',
    enabled: true,
    containerName: undefined,
    deployment: undefined,
    lastHealthAt: undefined,
    lastHealthy: undefined,
    lastError: undefined,
    createdAt: new Date(),
    updatedAt: new Date(),
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as IWahaInstance;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockMkdir.mockResolvedValue(undefined);
  mockToDTO.mockImplementation((doc: IWahaInstance) => ({ id: String(doc._id) }));
});

describe('waitForWahaHealth', () => {
  it('returns as soon as the endpoint responds ok', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const sleeper = vi.fn().mockResolvedValue(undefined);
    await waitForWahaHealth('http://127.0.0.1:3000', { fetcher, sleeper, attempts: 3 });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(sleeper).not.toHaveBeenCalled();
  });

  it('retries until the deadline then throws', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const sleeper = vi.fn().mockResolvedValue(undefined);
    await expect(
      waitForWahaHealth('http://127.0.0.1:3000', { fetcher, sleeper, attempts: 3 })
    ).rejects.toThrow(/did not become healthy/);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe('deployWahaInstance', () => {
  it('pulls, runs and waits for health, then marks running', async () => {
    const doc = makeDoc({
      containerName: 'servermon-waha-primary',
      deployment: { managed: true, port: 3000, status: 'pending', logs: [] },
    });
    mockFindById.mockResolvedValue(doc);
    const runMock = vi.fn().mockResolvedValue({ code: 0, output: 'container-id\n' });
    const runner: DockerCommandRunner = { run: runMock };
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const result = await deployWahaInstance('inst-1', runner, { healthFetcher: fetcher });
    const args = runMock.mock.calls.map((call) => call[0]);
    expect(args.some((a) => a[0] === 'pull')).toBe(true);
    expect(args.some((a) => a[0] === 'rm')).toBe(true);
    const runArgs = args.find((a) => a[0] === 'run');
    expect(runArgs).toContain('servermon-waha-primary');
    expect(mockMkdir).toHaveBeenCalled();
    expect(doc.deployment?.status).toBe('running');
    expect(doc.deployment?.logs?.join('\n')).not.toContain('secret-key-1234');
    expect(result).toEqual({ id: 'inst-1' });
  });

  it('marks the deployment failed when docker run fails', async () => {
    const doc = makeDoc({
      deployment: { managed: true, port: 3000, status: 'pending', logs: [] },
    });
    mockFindById.mockResolvedValue(doc);
    let call = 0;
    const runner: DockerCommandRunner = {
      run: vi.fn().mockImplementation(async (cmdArgs: string[]) => {
        call += 1;
        if (cmdArgs[0] === 'run') return { code: 125, output: 'port already in use' };
        return { code: 0, output: '' };
      }),
    };
    await deployWahaInstance('inst-1', runner);
    expect(doc.deployment?.status).toBe('failed');
    expect(doc.lastError).toContain('port already in use');
  });

  it('rejects deploying a connected (non-managed) instance', async () => {
    mockFindById.mockResolvedValue(makeDoc({ deployment: undefined }));
    await expect(deployWahaInstance('inst-1', { run: vi.fn() })).rejects.toThrow(/managed/i);
  });

  it('rejects deploying an instance without a port', async () => {
    mockFindById.mockResolvedValue(
      makeDoc({ deployment: { managed: true, status: 'pending', logs: [] } })
    );
    await expect(deployWahaInstance('inst-1', { run: vi.fn() })).rejects.toThrow(/port/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/lib/waha/deploy.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/waha/deploy.ts
import { mkdir } from 'node:fs/promises';
import { connectDB } from '@/lib/db';
import WahaInstance, { IWahaInstance } from '@/models/WahaInstance';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import { resilientFetch } from '@/lib/fetch-utils';
import { DockerCommandRunner, defaultDockerCommandRunner } from './docker-enrichment';
import { buildWahaDockerRunRequest, getWahaDataPath } from './paths';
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

export async function deployWahaInstance(
  id: string,
  runner: DockerCommandRunner = defaultDockerCommandRunner,
  overrides: WahaDeployPollOverrides = {}
): Promise<WahaInstanceDTO> {
  await connectDB();
  const instance = await WahaInstance.findById(id);
  if (!instance) throw new Error('WAHA instance not found');
  if (!instance.deployment?.managed) {
    throw new Error('Only managed WAHA instances can be deployed');
  }
  const logs = [...(instance.deployment.logs ?? [])];
  const log = (message: string) => {
    logs.push(`[${new Date().toISOString()}] ${message}`);
  };
  instance.deployment.status = 'deploying';
  instance.deployment.logs = logs.slice(-200);
  await instance.save();

  try {
    const port = instance.deployment.port;
    if (!port) throw new Error('Deploy port is not configured');
    const dataPath = instance.deployment.dataPath ?? getWahaDataPath(instance.slug);
    instance.deployment.dataPath = dataPath;
    log(`Preparing data directory ${dataPath}`);
    await mkdir(dataPath, { recursive: true });
    const request = buildWahaDockerRunRequest({
      slug: instance.slug,
      port,
      apiKey: instance.apiKey,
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
    const run = await runner.run(request.args, 60_000);
    if (run.code !== 0) throw new Error(`docker run failed: ${run.output.trim()}`);
    log('Waiting for WAHA health check');
    await waitForWahaHealth(`http://127.0.0.1:${port}`, {
      fetcher: overrides.healthFetcher,
      attempts: 30,
      intervalMs: 1000,
    });
    instance.deployment.status = 'running';
    instance.deployment.deployedAt = new Date();
    instance.lastHealthy = true;
    instance.lastHealthAt = new Date();
    instance.lastError = undefined;
    log('WAHA is healthy');
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Deploy failed';
    log(`Deploy failed: ${message}`);
    instance.deployment.status = 'failed';
    instance.lastError = message;
  }
  instance.deployment.logs = logs.slice(-200);
  await instance.save();
  return toWahaInstanceDTO(instance);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/lib/waha/deploy.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add src/lib/waha/deploy.ts src/lib/waha/deploy.test.ts
git commit -m "Add WAHA container deploy orchestration"
```

---

# Phase 2 — API Routes

Route conventions for all tasks in this phase: `export const dynamic = 'force-dynamic'`, `createLogger('api:waha:<name>')`, `requireAdmin()` helper (same shape as `src/app/api/modules/databases/route.ts`), try/catch with `{ error }` JSON, Zod `safeParse` → 400 with `details`, `ZodError` from service → 400.

### Task 9: Instances list + create route

**Files:**

- Create: `src/app/api/modules/waha/instances/route.ts`
- Test: `src/app/api/modules/waha/instances/route.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockList, mockCreate } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockList: vi.fn(),
  mockCreate: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/waha/service')>();
  return {
    ...actual,
    listWahaInstances: mockList,
    createWahaInstance: mockCreate,
  };
});

import { GET, POST } from './route';

function makeRequest(body?: unknown): Request {
  return new Request('http://localhost/api/modules/waha/instances', {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

describe('GET /api/modules/waha/instances', () => {
  it('returns 401 without an admin session', async () => {
    mockGetSession.mockResolvedValue({ user: { role: 'user' } });
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('returns instances', async () => {
    mockList.mockResolvedValue([{ id: '1', apiKeyMasked: '••••1234' }]);
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.instances).toHaveLength(1);
    expect(JSON.stringify(json)).not.toContain('apiKey');
  });

  it('returns 500 on service failure', async () => {
    mockList.mockRejectedValue(new Error('db down'));
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

describe('POST /api/modules/waha/instances', () => {
  it('creates a connect-mode instance', async () => {
    mockCreate.mockResolvedValue({ id: '1', apiKeyMasked: '••••1234' });
    const res = await POST(
      makeRequest({ mode: 'connect', name: 'A', baseUrl: 'http://127.0.0.1:3000', apiKey: 'k' })
    );
    expect(res.status).toBe(201);
    expect(mockCreate).toHaveBeenCalledOnce();
  });

  it('returns 400 on validation failure', async () => {
    const res = await POST(makeRequest({ mode: 'deploy', name: 'A', port: 99999 }));
    expect(res.status).toBe(400);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('returns 401 without an admin session', async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(
      makeRequest({ mode: 'connect', name: 'A', baseUrl: 'http://x', apiKey: 'k' })
    );
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/app/api/modules/waha/instances/route.test.ts`
Expected: FAIL (route not found)

- [ ] **Step 3: Write the implementation**

```ts
// src/app/api/modules/waha/instances/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
import { WahaCreateSchema, createWahaInstance, listWahaInstances } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:instances');

export async function requireAdmin(): Promise<boolean> {
  const session = (await getSession()) as { user?: { role?: string } } | null;
  return Boolean(session?.user?.role === 'admin');
}

export async function GET() {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const instances = await listWahaInstances();
    return NextResponse.json({ instances });
  } catch (error) {
    log.error('Failed to list WAHA instances', error);
    return NextResponse.json({ error: 'Failed to list WAHA instances' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const body = await request.json();
    const parsed = WahaCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const instance = await createWahaInstance(parsed.data);
    return NextResponse.json({ instance }, { status: 201 });
  } catch (error) {
    log.error('Failed to create WAHA instance', error);
    const message = error instanceof Error ? error.message : 'Failed to create WAHA instance';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/app/api/modules/waha/instances/route.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add src/app/api/modules/waha/instances/route.ts src/app/api/modules/waha/instances/route.test.ts
git commit -m "Add WAHA instances list and create routes"
```

---

### Task 10: Instance update + delete route

**Files:**

- Create: `src/app/api/modules/waha/instances/[id]/route.ts`
- Test: `src/app/api/modules/waha/instances/[id]/route.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockUpdate, mockDelete } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockUpdate: vi.fn(),
  mockDelete: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', () => ({
  WahaUpdateSchema: {
    safeParse: vi.fn((input: unknown) =>
      input && typeof input === 'object'
        ? { success: true, data: input }
        : { success: false, error: { flatten: () => ({ fieldErrors: {} }) } }
    ),
  },
  updateWahaInstance: mockUpdate,
  deleteWahaInstance: mockDelete,
}));

import { DELETE, PATCH } from './route';

const params = Promise.resolve({ id: 'inst-1' });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

describe('PATCH /api/modules/waha/instances/[id]', () => {
  it('updates and returns the DTO', async () => {
    mockUpdate.mockResolvedValue({ id: 'inst-1', enabled: false });
    const res = await PATCH(
      new Request('http://localhost/x', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: false }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.instance.enabled).toBe(false);
  });

  it('returns 404 when the instance is missing', async () => {
    mockUpdate.mockRejectedValue(new Error('WAHA instance not found'));
    const res = await PATCH(new Request('http://localhost/x', { method: 'PATCH', body: '{}' }), {
      params,
    });
    expect(res.status).toBe(404);
  });

  it('returns 401 without an admin session', async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await PATCH(new Request('http://localhost/x', { method: 'PATCH', body: '{}' }), {
      params,
    });
    expect(res.status).toBe(401);
  });
});

describe('DELETE /api/modules/waha/instances/[id]', () => {
  it('deletes and reports the message', async () => {
    mockDelete.mockResolvedValue({ message: 'Removed WAHA instance Primary and container' });
    const res = await DELETE(new Request('http://localhost/x', { method: 'DELETE' }), { params });
    expect(res.status).toBe(200);
    expect((await res.json()).message).toContain('Removed');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/route.test.ts"`
Expected: FAIL (route not found)

- [ ] **Step 3: Write the implementation**

```ts
// src/app/api/modules/waha/instances/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
import { WahaUpdateSchema, deleteWahaInstance, updateWahaInstance } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:instance');

export async function requireAdmin(): Promise<boolean> {
  const session = (await getSession()) as { user?: { role?: string } } | null;
  return Boolean(session?.user?.role === 'admin');
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const body = await request.json();
    const parsed = WahaUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const instance = await updateWahaInstance(id, parsed.data);
    return NextResponse.json({ instance });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update WAHA instance';
    log.error('Failed to update WAHA instance', message);
    const status = message.includes('not found') ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const result = await deleteWahaInstance(id);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to delete WAHA instance';
    log.error('Failed to delete WAHA instance', message);
    const status = message.includes('not found') ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/route.test.ts"`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add "src/app/api/modules/waha/instances/[id]"
git commit -m "Add WAHA instance update and delete routes"
```

---

### Task 11: Test-connection route

**Files:**

- Create: `src/app/api/modules/waha/instances/[id]/test/route.ts`
- Test: `src/app/api/modules/waha/instances/[id]/test/route.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockCheck } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockCheck: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', () => ({ checkWahaInstanceHealth: mockCheck }));

import { POST } from './route';

const params = Promise.resolve({ id: 'inst-1' });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

it('returns the health result', async () => {
  mockCheck.mockResolvedValue({ healthy: true });
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(200);
  expect((await res.json()).healthy).toBe(true);
});

it('returns 401 without an admin session', async () => {
  mockGetSession.mockResolvedValue(null);
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(401);
});

it('maps not-found to 404', async () => {
  mockCheck.mockRejectedValue(new Error('WAHA instance not found'));
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(404);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/test/route.test.ts"`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

```ts
// src/app/api/modules/waha/instances/[id]/test/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../route';
import { checkWahaInstanceHealth } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:test');

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const result = await checkWahaInstanceHealth(id);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to check WAHA health';
    log.error('WAHA health check failed', message);
    const status = message.includes('not found') ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/test/route.test.ts"`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add "src/app/api/modules/waha/instances/[id]/test"
git commit -m "Add WAHA test connection route"
```

---

### Task 12: Deploy route (202 + status polling via list)

**Files:**

- Create: `src/app/api/modules/waha/instances/[id]/deploy/route.ts`
- Test: `src/app/api/modules/waha/instances/[id]/deploy/route.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockDeploy } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockDeploy: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/deploy', () => ({ deployWahaInstance: mockDeploy }));

import { POST } from './route';

const params = Promise.resolve({ id: 'inst-1' });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

it('accepts the deploy request with 202 and runs in background', async () => {
  mockDeploy.mockResolvedValue({ id: 'inst-1' });
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(202);
  expect((await res.json()).accepted).toBe(true);
  await vi.waitFor(() => expect(mockDeploy).toHaveBeenCalledWith('inst-1'));
});

it('returns 401 without an admin session', async () => {
  mockGetSession.mockResolvedValue(null);
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params });
  expect(res.status).toBe(401);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/deploy/route.test.ts"`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

```ts
// src/app/api/modules/waha/instances/[id]/deploy/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../route';
import { deployWahaInstance } from '@/lib/waha/deploy';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:deploy');

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    void deployWahaInstance(id).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Failed to deploy WAHA instance';
      log.error('Background WAHA deploy failed', { error: message, id });
    });
    return NextResponse.json({ accepted: true, id }, { status: 202 });
  } catch (error) {
    log.error('Failed to enqueue WAHA deploy', error);
    return NextResponse.json({ error: 'Failed to enqueue WAHA deploy' }, { status: 500 });
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/deploy/route.test.ts"`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add "src/app/api/modules/waha/instances/[id]/deploy"
git commit -m "Add WAHA background deploy route"
```

---

### Task 13: Sessions + session actions routes

**Files:**

- Create: `src/app/api/modules/waha/instances/[id]/sessions/route.ts`
- Test: `src/app/api/modules/waha/instances/[id]/sessions/route.test.ts`
- Create: `src/app/api/modules/waha/instances/[id]/sessions/actions/route.ts`
- Test: `src/app/api/modules/waha/instances/[id]/sessions/actions/route.test.ts`

- [ ] **Step 1: Write the failing test (sessions)**

```ts
/** @vitest-environment node */
// src/app/api/modules/waha/instances/[id]/sessions/route.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockSnapshot } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockSnapshot: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', () => ({ getWahaInstanceSessions: mockSnapshot }));

import { GET } from './route';

const params = Promise.resolve({ id: 'inst-1' });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

describe('GET .../sessions', () => {
  it('returns the sessions snapshot', async () => {
    mockSnapshot.mockResolvedValue({
      instanceId: 'inst-1',
      instanceName: 'Primary',
      baseUrl: 'http://127.0.0.1:3000',
      sessions: [{ name: 'default', status: 'WORKING' }],
      container: { containerFound: false },
      healthy: true,
      checkedAt: '2026-12-04T00:00:00Z',
    });
    const res = await GET(new Request('http://localhost/x'), { params });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.sessions).toHaveLength(1);
    expect(JSON.stringify(json)).not.toContain('apiKey');
  });

  it('returns 401 without an admin session', async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(new Request('http://localhost/x'), { params });
    expect(res.status).toBe(401);
  });

  it('maps not-found to 404', async () => {
    mockSnapshot.mockRejectedValue(new Error('WAHA instance not found'));
    const res = await GET(new Request('http://localhost/x'), { params });
    expect(res.status).toBe(404);
  });
});
```

- [ ] **Step 2: Write the failing test (actions)**

```ts
/** @vitest-environment node */
// src/app/api/modules/waha/instances/[id]/sessions/actions/route.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockRunAction } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRunAction: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/waha/service', () => ({ runWahaSessionAction: mockRunAction }));

import { POST } from './route';

const params = Promise.resolve({ id: 'inst-1' });

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

describe('POST .../sessions/actions', () => {
  it('runs a start action', async () => {
    mockRunAction.mockResolvedValue({});
    const res = await POST(makeRequest({ session: 'default', action: 'start' }), { params });
    expect(res.status).toBe(200);
    expect(mockRunAction).toHaveBeenCalledWith('inst-1', 'default', 'start');
  });

  it('returns a QR data URL for the qr action', async () => {
    mockRunAction.mockResolvedValue({ qr: 'data:image/png;base64,AAA' });
    const res = await POST(makeRequest({ session: 'default', action: 'qr' }), { params });
    const json = await res.json();
    expect(json.qr).toMatch(/^data:image\/png;base64,/);
  });

  it('returns 400 for an invalid action', async () => {
    const res = await POST(makeRequest({ session: 'default', action: 'destroy' }), { params });
    expect(res.status).toBe(400);
  });

  it('returns 502 when WAHA rejects the action', async () => {
    mockRunAction.mockRejectedValue(new Error('WAHA /api/sessions/default/start failed: HTTP 500'));
    const res = await POST(makeRequest({ session: 'default', action: 'start' }), { params });
    expect(res.status).toBe(502);
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/sessions"`
Expected: FAIL (routes not found)

- [ ] **Step 4: Write the implementations**

```ts
// src/app/api/modules/waha/instances/[id]/sessions/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../route';
import { getWahaInstanceSessions } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:sessions');

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const snapshot = await getWahaInstanceSessions(id);
    return NextResponse.json(snapshot);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to fetch WAHA sessions';
    log.error('Failed to fetch WAHA sessions', message);
    const status = message.includes('not found') ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
```

```ts
// src/app/api/modules/waha/instances/[id]/sessions/actions/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { requireAdmin } from '../../../route';
import { runWahaSessionAction } from '@/lib/waha/service';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:actions');

const ActionSchema = z.object({
  session: z.string().min(1).max(120),
  action: z.enum(['start', 'stop', 'restart', 'logout', 'qr']),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const body = await request.json();
    const parsed = ActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const result = await runWahaSessionAction(id, parsed.data.session, parsed.data.action);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to run WAHA session action';
    log.error('WAHA session action failed', message);
    const status = message.includes('not found') ? 404 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/sessions"`
Expected: PASS (7 tests total)

- [ ] **Step 6: Commit**

```bash
git add "src/app/api/modules/waha/instances/[id]/sessions"
git commit -m "Add WAHA sessions snapshot and session action routes"
```

---

### Task 14: Dashboard route (redirect + best-effort proxy)

**Files:**

- Create: `src/app/api/modules/waha/instances/[id]/dashboard/[[...path]]/route.ts`
- Test: `src/app/api/modules/waha/instances/[id]/dashboard/[[...path]]/route.test.ts`

Behavior: no `path` → `307` redirect to `{baseUrl}/dashboard` (primary path — WAHA's Next.js dashboard uses absolute `/_next` asset paths, so full proxying is not viable; the redirect keeps a stable bookmarkable URL). With `path` → best-effort streaming proxy that injects `X-Api-Key`, strips hop-by-hop/CSP/X-Frame-Options headers, rewrites same-origin `Location` headers, and injects `<base href>` for HTML responses.

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
// src/app/api/modules/waha/instances/[id]/dashboard/[[...path]]/route.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetSession, mockFetch } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockFetch: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mockGetSession }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/lib/db', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/fetch-utils', () => ({ resilientFetch: mockFetch }));

const { default: WahaInstance } = await import('@/models/WahaInstance');
vi.mock('@/models/WahaInstance', () => ({
  default: {
    findById: vi.fn().mockResolvedValue({
      _id: { toString: () => 'inst-1' },
      name: 'Primary',
      slug: 'primary',
      baseUrl: 'http://127.0.0.1:3000',
      apiKey: 'secret-key-1234',
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
  },
  maskApiKey: (key: string) => (key.length <= 4 ? '••••' : `••••${key.slice(-4)}`),
}));

import { GET } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ user: { role: 'admin' } });
});

it('redirects to the instance dashboard when no path is given', async () => {
  const res = await GET(new Request('http://localhost/x'), {
    params: Promise.resolve({ id: 'inst-1', path: [] }),
  });
  expect(res.status).toBe(307);
  expect(res.headers.get('location')).toBe('http://127.0.0.1:3000/dashboard');
});

it('streams a proxied request with the API key injected', async () => {
  mockFetch.mockResolvedValue(
    new Response('<html><head></head><body>ok</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })
  );
  const res = await GET(new Request('http://localhost/x'), {
    params: Promise.resolve({ id: 'inst-1', path: ['assets', 'app.js'] }),
  });
  expect(res.status).toBe(200);
  const call = mockFetch.mock.calls[0];
  expect(String(call[0])).toBe('http://127.0.0.1:3000/dashboard/assets/app.js');
  const headers = (call[1] as { headers: Headers }).headers;
  expect(headers.get('x-api-key')).toBe('secret-key-1234');
  const text = await res.text();
  expect(text).toContain('<base href="/api/modules/waha/instances/inst-1/dashboard/dashboard/">');
});

it('returns 404 for a missing instance', async () => {
  vi.mocked(WahaInstance.findById).mockResolvedValueOnce(null);
  const res = await GET(new Request('http://localhost/x'), {
    params: Promise.resolve({ id: 'missing', path: [] }),
  });
  expect(res.status).toBe(404);
});

it('returns 401 without an admin session', async () => {
  mockGetSession.mockResolvedValue(null);
  const res = await GET(new Request('http://localhost/x'), {
    params: Promise.resolve({ id: 'inst-1', path: [] }),
  });
  expect(res.status).toBe(401);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/dashboard"`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

```ts
// src/app/api/modules/waha/instances/[id]/dashboard/[[...path]]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
import { connectDB } from '@/lib/db';
import { resilientFetch } from '@/lib/fetch-utils';
import WahaInstance, { IWahaInstance } from '@/models/WahaInstance';

export const dynamic = 'force-dynamic';

const log = createLogger('api:waha:dashboard');

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'content-encoding',
  'content-length',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-security-policy',
  'x-frame-options',
]);

async function requireAdmin(): Promise<boolean> {
  const session = (await getSession()) as { user?: { role?: string } } | null;
  return Boolean(session?.user?.role === 'admin');
}

async function loadInstance(id: string): Promise<IWahaInstance | null> {
  await connectDB();
  return (await WahaInstance.findById(id).lean<IWahaInstance | null>()) ?? null;
}

function proxyHeaders(request: Request, apiKey: string): Headers {
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase()) && key.toLowerCase() !== 'x-api-key') {
      headers.set(key, value);
    }
  });
  headers.set('X-Api-Key', apiKey);
  return headers;
}

async function proxyDashboardRequest(
  request: Request,
  { params }: { params: Promise<{ id: string; path?: string[] }> }
) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id, path = [] } = await params;
    const instance = await loadInstance(id);
    if (!instance) {
      return NextResponse.json({ error: 'WAHA instance not found' }, { status: 404 });
    }
    const base = instance.baseUrl.replace(/\/+$/, '');
    const proxyBasePath = `/api/modules/waha/instances/${id}/dashboard`;

    if (path.length === 0) {
      return NextResponse.redirect(`${base}/dashboard`, 307);
    }

    const requestUrl = new URL(request.url);
    const upstreamPath = ['dashboard', ...path.map(encodeURIComponent)].join('/');
    const upstreamUrl = new URL(`/${upstreamPath}${requestUrl.search}`, base);
    const upstream = await resilientFetch(upstreamUrl, {
      method: request.method,
      headers: proxyHeaders(request, instance.apiKey),
      redirect: 'manual',
      timeout: 15_000,
    });

    const headers = new Headers();
    upstream.headers.forEach((value, key) => {
      if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) headers.set(key, value);
    });
    const location = upstream.headers.get('location');
    if (location) {
      try {
        const resolved = new URL(location, upstreamUrl);
        if (resolved.origin === new URL(base).origin) {
          headers.set(
            'location',
            `${proxyBasePath}/${resolved.pathname.replace(/^\//, '')}${resolved.search}`
          );
        }
      } catch (error) {
        log.debug('Ignoring unparseable redirect Location', error);
      }
    }

    const contentType = headers.get('content-type') ?? '';
    if (contentType.includes('text/html')) {
      const html = await upstream.text();
      const injected = html.replace(
        /<head([^>]*)>/i,
        `<head$1><base href="${proxyBasePath}/dashboard/">`
      );
      return new Response(injected, { status: upstream.status, headers });
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to proxy WAHA dashboard';
    log.error('WAHA dashboard proxy failed', message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export const GET = proxyDashboardRequest;
export const HEAD = proxyDashboardRequest;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run "src/app/api/modules/waha/instances/[id]/dashboard"`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add "src/app/api/modules/waha/instances/[id]/dashboard"
git commit -m "Add WAHA dashboard redirect and proxy route"
```

---

# Phase 3 — UI

### Task 15: Module definition

**Files:**

- Create: `src/modules/waha/module.ts`
- Test: `src/modules/waha/module.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
/** @vitest-environment node */
import { describe, expect, it, vi } from 'vitest';
import { wahaModule } from './module';
import type { ModuleContext } from '@/types/module';

function makeCtx(): ModuleContext {
  return {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    events: { emit: vi.fn(), on: vi.fn() },
    analytics: { track: vi.fn() },
    db: { getCollection: vi.fn() },
    system: { capabilities: { platform: 'linux', arch: 'x64', cpus: 4, memory: 8 } },
    settings: { get: vi.fn(), set: vi.fn() },
    ui: { theme: { id: 'default', mode: 'dark' } },
  };
}

describe('wahaModule definition', () => {
  it('has id "waha-instances"', () => expect(wahaModule.id).toBe('waha-instances'));
  it('has the correct name', () => expect(wahaModule.name).toBe('WAHA Instances'));
  it('has version 1.0.0', () => expect(wahaModule.version).toBe('1.0.0'));
  it('has no dashboard widget', () => expect(wahaModule.widgets).toBeUndefined());
  it('registers /waha route', () => {
    expect(wahaModule.routes?.find((r) => r.path === '/waha')?.component).toBe('WahaPage');
  });
  it('lifecycle hooks log via ctx.logger', () => {
    const ctx = makeCtx();
    wahaModule.init?.(ctx);
    wahaModule.start?.(ctx);
    wahaModule.stop?.(ctx);
    expect(ctx.logger.info).toHaveBeenCalledTimes(3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/modules/waha/module.test.ts`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

```ts
// src/modules/waha/module.ts
import { Module, ModuleContext } from '@/types/module';

export const wahaModule: Module = {
  id: 'waha-instances',
  name: 'WAHA Instances',
  version: '1.0.0',
  description:
    'Manage WAHA (WhatsApp HTTP API) Docker instances, WhatsApp sessions, and dashboards.',
  routes: [
    {
      path: '/waha',
      component: 'WahaPage',
      name: 'WAHA',
    },
  ],
  init: (ctx: ModuleContext) => {
    ctx.logger.info('Initializing WAHA instances module');
  },
  start: (ctx: ModuleContext) => {
    ctx.logger.info('WAHA instances module started');
  },
  stop: (ctx: ModuleContext) => {
    ctx.logger.info('WAHA instances module stopped');
  },
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/modules/waha/module.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/waha/module.ts src/modules/waha/module.test.ts
git commit -m "Add WAHA instances module definition"
```

---

### Task 16: InstanceTable component

**Files:**

- Create: `src/modules/waha/ui/components/InstanceTable.tsx`
- Test: `src/modules/waha/ui/components/InstanceTable.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// src/modules/waha/ui/components/InstanceTable.test.tsx
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import InstanceTable from './InstanceTable';

const instance: WahaInstanceDTO = {
  id: 'inst-1',
  name: 'Primary',
  slug: 'primary',
  baseUrl: 'http://127.0.0.1:3000',
  apiKeyMasked: '••••1234',
  enabled: true,
  deployment: { managed: true, port: 3000, status: 'running', logs: [] },
  lastHealthy: true,
  lastHealthAt: null,
  lastError: null,
  createdAt: '2026-12-04T00:00:00Z',
  updatedAt: '2026-12-04T00:00:00Z',
};

const handlers = {
  onSessions: vi.fn(),
  onEdit: vi.fn(),
  onDelete: vi.fn(),
  onToggleEnabled: vi.fn(),
  onOpenDashboard: vi.fn(),
  onCreate: vi.fn(),
  onDeployWizard: vi.fn(),
};

it('renders instance rows with health and managed badges', () => {
  render(<InstanceTable instances={[instance]} loading={false} {...handlers} />);
  expect(screen.getByText('Primary')).toBeInTheDocument();
  expect(screen.getByText('http://127.0.0.1:3000')).toBeInTheDocument();
  expect(screen.getByText('Managed')).toBeInTheDocument();
  expect(screen.getByText('Healthy')).toBeInTheDocument();
});

it('shows an empty state', () => {
  render(<InstanceTable instances={[]} loading={false} {...handlers} />);
  expect(screen.getByText(/no waha instances/i)).toBeInTheDocument();
});

it('emits sessions and delete actions', () => {
  render(<InstanceTable instances={[instance]} loading={false} {...handlers} />);
  fireEvent.click(screen.getByRole('button', { name: /sessions/i }));
  expect(handlers.onSessions).toHaveBeenCalledWith(instance);
  fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
  expect(handlers.onDelete).toHaveBeenCalledWith(instance);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/modules/waha/ui/components/InstanceTable.test.tsx`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

```tsx
// src/modules/waha/ui/components/InstanceTable.tsx
'use client';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { WahaInstanceDTO } from '@/modules/waha/types';

interface InstanceTableProps {
  instances: WahaInstanceDTO[];
  loading: boolean;
  onSessions: (instance: WahaInstanceDTO) => void;
  onEdit: (instance: WahaInstanceDTO) => void;
  onDelete: (instance: WahaInstanceDTO) => void;
  onToggleEnabled: (instance: WahaInstanceDTO) => void;
  onOpenDashboard: (instance: WahaInstanceDTO) => void;
  onCreate: () => void;
  onDeployWizard: () => void;
}

function healthBadge(instance: WahaInstanceDTO): {
  label: string;
  variant: 'success' | 'warning' | 'destructive' | 'secondary';
} {
  if (instance.lastHealthy === true) return { label: 'Healthy', variant: 'success' };
  if (instance.lastHealthy === false) return { label: 'Unreachable', variant: 'destructive' };
  return { label: 'Unknown', variant: 'secondary' };
}

export default function InstanceTable({
  instances,
  loading,
  onSessions,
  onEdit,
  onDelete,
  onToggleEnabled,
  onOpenDashboard,
  onCreate,
  onDeployWizard,
}: InstanceTableProps) {
  if (loading) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="instances-loading">
        Loading instances…
      </p>
    );
  }
  if (instances.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border p-8 text-center">
        <p className="text-sm text-muted-foreground">No WAHA instances yet.</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button size="sm" onClick={onCreate}>
            Connect existing
          </Button>
          <Button size="sm" variant="outline" onClick={onDeployWizard}>
            Deploy new container
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-4 py-3">Instance</th>
            <th className="px-4 py-3">URL</th>
            <th className="px-4 py-3">Key</th>
            <th className="px-4 py-3">Health</th>
            <th className="px-4 py-3 text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {instances.map((instance) => {
            const health = healthBadge(instance);
            return (
              <tr key={instance.id} className="border-t border-border">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{instance.name}</span>
                    {instance.deployment?.managed ? (
                      <Badge variant="default">Managed</Badge>
                    ) : (
                      <Badge variant="outline">Connected</Badge>
                    )}
                    {!instance.enabled && <Badge variant="warning">Disabled</Badge>}
                    {instance.deployment?.status === 'deploying' && (
                      <Badge variant="secondary">Deploying…</Badge>
                    )}
                    {instance.deployment?.status === 'failed' && (
                      <Badge variant="destructive">Deploy failed</Badge>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3 font-mono text-xs">{instance.baseUrl}</td>
                <td className="px-4 py-3 font-mono text-xs">{instance.apiKeyMasked}</td>
                <td className="px-4 py-3">
                  <Badge variant={health.variant}>{health.label}</Badge>
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => onSessions(instance)}>
                      Sessions
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => onOpenDashboard(instance)}>
                      Dashboard
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onToggleEnabled(instance)}>
                      {instance.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onEdit(instance)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => onDelete(instance)}>
                      Delete
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/modules/waha/ui/components/InstanceTable.test.tsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/waha/ui/components/InstanceTable.tsx src/modules/waha/ui/components/InstanceTable.test.tsx
git commit -m "Add WAHA instance table component"
```

---

### Task 17: InstanceFormDialog (connect mode)

**Files:**

- Create: `src/modules/waha/ui/components/InstanceFormDialog.tsx`
- Test: `src/modules/waha/ui/components/InstanceFormDialog.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// src/modules/waha/ui/components/InstanceFormDialog.test.tsx
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import InstanceFormDialog, { type InstanceFormValues } from './InstanceFormDialog';

const instance = {
  id: 'inst-1',
  name: 'Primary',
  slug: 'primary',
  baseUrl: 'http://127.0.0.1:3000',
  apiKeyMasked: '••••1234',
  enabled: true,
  notes: 'note',
  containerName: 'c1',
  deployment: null,
  lastHealthAt: null,
  lastHealthy: null,
  lastError: null,
  createdAt: '2026-12-04T00:00:00Z',
  updatedAt: '2026-12-04T00:00:00Z',
};

describe('InstanceFormDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('submits create values', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<InstanceFormDialog open onOpenChange={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Primary' } });
    fireEvent.change(screen.getByLabelText(/base url/i), {
      target: { value: 'http://127.0.0.1:3000' },
    });
    fireEvent.change(screen.getByLabelText(/^api key/i), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        {
          name: 'Primary',
          baseUrl: 'http://127.0.0.1:3000',
          apiKey: 'secret',
          notes: '',
          containerName: '',
        },
        null
      )
    );
  });

  it('prefills when editing and omits an unchanged API key', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<InstanceFormDialog open onOpenChange={() => {}} onSave={onSave} instance={instance} />);
    expect(screen.getByLabelText(/name/i)).toHaveValue('Primary');
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const values = onSave.mock.calls[0][0] as InstanceFormValues;
    expect(values.apiKey).toBe('');
    expect(values.name).toBe('Primary');
  });

  it('shows validation errors for missing fields', async () => {
    const onSave = vi.fn();
    render(<InstanceFormDialog open onOpenChange={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(await screen.findByText(/name is required/i)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/modules/waha/ui/components/InstanceFormDialog.test.tsx`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

```tsx
// src/modules/waha/ui/components/InstanceFormDialog.tsx
'use client';

import { useEffect, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { WahaInstanceDTO } from '@/modules/waha/types';

export interface InstanceFormValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  notes: string;
  containerName: string;
}

interface InstanceFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (values: InstanceFormValues, instance: WahaInstanceDTO | null) => Promise<void>;
  instance?: WahaInstanceDTO | null;
}

const emptyValues: InstanceFormValues = {
  name: '',
  baseUrl: '',
  apiKey: '',
  notes: '',
  containerName: '',
};

export default function InstanceFormDialog({
  open,
  onOpenChange,
  onSave,
  instance,
}: InstanceFormDialogProps) {
  const [values, setValues] = useState<InstanceFormValues>(emptyValues);
  const [errors, setErrors] = useState<Partial<Record<keyof InstanceFormValues, string>>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setValues(
      instance
        ? {
            name: instance.name,
            baseUrl: instance.baseUrl,
            apiKey: '',
            notes: instance.notes ?? '',
            containerName: instance.containerName ?? '',
          }
        : emptyValues
    );
  }, [open, instance]);

  const set = (key: keyof InstanceFormValues) => (value: string) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const validate = (): boolean => {
    const next: Partial<Record<keyof InstanceFormValues, string>> = {};
    if (!values.name.trim()) next.name = 'Name is required';
    if (!values.baseUrl.trim()) next.baseUrl = 'Base URL is required';
    else {
      try {
        new URL(values.baseUrl);
      } catch {
        next.baseUrl = 'Enter a valid URL (including http://)';
      }
    }
    if (!instance && !values.apiKey.trim()) next.apiKey = 'API key is required';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async () => {
    if (!validate() || busy) return;
    setBusy(true);
    try {
      await onSave(
        {
          name: values.name.trim(),
          baseUrl: values.baseUrl.trim(),
          apiKey: values.apiKey.trim(),
          notes: values.notes.trim(),
          containerName: values.containerName.trim(),
        },
        instance ?? null
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={instance ? `Edit ${instance.name}` : 'Connect existing instance'}
      description="Point ServerMon at a running WAHA server using its base URL and API key."
    >
      <div className="space-y-4">
        <div>
          <Input
            label="Name"
            value={values.name}
            onChange={(event) => set('name')(event.target.value)}
            error={errors.name}
          />
        </div>
        <div>
          <Input
            label="Base URL"
            placeholder="http://127.0.0.1:3000"
            value={values.baseUrl}
            onChange={(event) => set('baseUrl')(event.target.value)}
            error={errors.baseUrl}
          />
        </div>
        <div>
          <Input
            label="API key"
            type="password"
            placeholder={instance ? 'Leave unchanged to keep the current key' : 'WAHA X-Api-Key'}
            value={values.apiKey}
            onChange={(event) => set('apiKey')(event.target.value)}
            error={errors.apiKey}
          />
        </div>
        <div>
          <Input
            label="Container name (optional, for Docker status)"
            placeholder="servermon-waha-primary"
            value={values.containerName}
            onChange={(event) => set('containerName')(event.target.value)}
          />
        </div>
        <div>
          <Input
            label="Notes (optional)"
            value={values.notes}
            onChange={(event) => set('notes')(event.target.value)}
          />
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button onClick={handleSubmit} loading={busy}>
          Save
        </Button>
      </div>
    </Dialog>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/modules/waha/ui/components/InstanceFormDialog.test.tsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/waha/ui/components/InstanceFormDialog.tsx src/modules/waha/ui/components/InstanceFormDialog.test.tsx
git commit -m "Add WAHA connect-instance form dialog"
```

---

### Task 18: CreateInstanceWizard (deploy mode)

**Files:**

- Create: `src/modules/waha/ui/components/CreateInstanceWizard.tsx`
- Test: `src/modules/waha/ui/components/CreateInstanceWizard.test.tsx`

Steps: `mode` → `identity` → `container` → `review`. On submit: POST create → POST deploy → poll list until `deployment.status` is `running`/`failed` (2s interval, ~40s cap). Shows the one-time API key on the progress screen.

- [ ] **Step 1: Write the failing test**

```tsx
// src/modules/waha/ui/components/CreateInstanceWizard.test.tsx
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CreateInstanceWizard from './CreateInstanceWizard';

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock;
});

const renderWizard = () =>
  render(<CreateInstanceWizard open onOpenChange={() => {}} onCompleted={() => {}} />);

describe('CreateInstanceWizard', () => {
  it('walks mode → identity → container → review and submits deploy', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          { instance: { id: 'inst-1', apiKey: 'newkey123', name: 'Waha', slug: 'waha' } },
          201
        )
      )
      .mockResolvedValue(jsonResponse({ accepted: true }, 202));
    renderWizard();

    fireEvent.click(screen.getByRole('button', { name: /deploy new container/i }));
    fireEvent.change(screen.getByLabelText(/instance name/i), { target: { value: 'Waha' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.change(screen.getByLabelText(/host port/i), { target: { value: '3001' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.click(screen.getByRole('button', { name: /create & deploy/i }));

    await waitFor(() => expect(screen.getByText(/newkey123/)).toBeInTheDocument());
    const createCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/instances'));
    expect(createCall).toBeDefined();
    expect(JSON.parse((createCall![1] as RequestInit).body as string)).toEqual({
      mode: 'deploy',
      name: 'Waha',
      port: 3001,
      bindAll: false,
      notes: '',
    });
    expect(
      fetchMock.mock.calls.some((c) => String(c[0]).includes('/instances/inst-1/deploy'))
    ).toBe(true);
  });

  it('keeps connect mode available', () => {
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: /connect existing/i }));
    expect(screen.getByLabelText(/instance name/i)).toBeInTheDocument();
  });

  it('shows deploy failure status', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ instance: { id: 'inst-1', apiKey: 'k' } }, 201))
      .mockResolvedValue(jsonResponse({ accepted: true }, 202))
      .mockResolvedValue(
        jsonResponse({
          instances: [
            {
              id: 'inst-1',
              name: 'Waha',
              slug: 'waha',
              enabled: true,
              apiKeyMasked: 'x',
              deployment: { managed: true, status: 'failed' },
              lastHealthAt: null,
              lastHealthy: false,
              lastError: null,
              createdAt: '',
              updatedAt: '',
              baseUrl: 'http://x',
            },
          ],
        })
      );
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: /deploy new container/i }));
    fireEvent.change(screen.getByLabelText(/instance name/i), { target: { value: 'Waha' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.change(screen.getByLabelText(/host port/i), { target: { value: '3001' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.click(screen.getByRole('button', { name: /create & deploy/i }));
    await waitFor(() => expect(screen.getByText(/deploy failed/i)).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/modules/waha/ui/components/CreateInstanceWizard.test.tsx`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

```tsx
// src/modules/waha/ui/components/CreateInstanceWizard.tsx
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import type { WahaInstanceDTO } from '@/modules/waha/types';

interface CreateInstanceWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
}

type WizardStep = 'mode' | 'identity' | 'container' | 'review' | 'progress';

interface WizardValues {
  mode: 'connect' | 'deploy';
  name: string;
  notes: string;
  port: string;
  bindAll: boolean;
  imageTag: string;
}

const initial: WizardValues = {
  mode: 'deploy',
  name: '',
  notes: '',
  port: '3000',
  bindAll: false,
  imageTag: '',
};

export default function CreateInstanceWizard({
  open,
  onOpenChange,
  onCompleted,
}: CreateInstanceWizardProps) {
  const toast = useToast();
  const [step, setStep] = useState<WizardStep>('mode');
  const [values, setValues] = useState<WizardValues>(initial);
  const [busy, setBusy] = useState(false);
  const [generatedApiKey, setGeneratedApiKey] = useState<string | null>(null);
  const [deployStatus, setDeployStatus] = useState<'pending' | 'deploying' | 'running' | 'failed'>(
    'pending'
  );
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setStep('mode');
      setValues(initial);
      setGeneratedApiKey(null);
      setDeployStatus('pending');
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
    };
  }, []);

  const patch = (partial: Partial<WizardValues>) => setValues((prev) => ({ ...prev, ...partial }));

  const startDeploy = useCallback(async (instanceId: string) => {
    const response = await fetch(`/api/modules/waha/instances/${instanceId}/deploy`, {
      method: 'POST',
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(data?.error || 'Failed to start deploy');
    }
  }, []);

  const pollUntilDone = useCallback(
    (instanceId: string) => {
      let polls = 0;
      pollRef.current = window.setInterval(async () => {
        polls += 1;
        try {
          const response = await fetch('/api/modules/waha/instances', { cache: 'no-store' });
          const data = (await response.json()) as {
            instances?: Array<WahaInstanceDTO & { apiKey?: string }>;
          };
          const found = data.instances?.find((i) => i.id === instanceId);
          const status = found?.deployment?.status;
          if (status === 'running' || status === 'failed' || polls > 20) {
            if (pollRef.current !== null) window.clearInterval(pollRef.current);
            pollRef.current = null;
            setDeployStatus(status ?? 'failed');
            onCompleted();
          } else {
            setDeployStatus('deploying');
          }
        } catch {
          setDeployStatus('deploying');
        }
      }, 2000);
    },
    [onCompleted]
  );

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const createResponse = await fetch('/api/modules/waha/instances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          values.mode === 'deploy'
            ? {
                mode: 'deploy',
                name: values.name.trim(),
                port: Number(values.port),
                bindAll: values.bindAll,
                imageTag: values.imageTag.trim() || undefined,
                notes: values.notes.trim() || undefined,
              }
            : undefined
        ),
      });
      const createData = (await createResponse.json().catch(() => null)) as {
        instance?: WahaInstanceDTO & { apiKey?: string };
        error?: string;
      } | null;
      if (!createResponse.ok || !createData?.instance) {
        throw new Error(createData?.error || 'Failed to create instance');
      }
      setGeneratedApiKey(createData.instance.apiKey ?? null);
      setStep('progress');
      setDeployStatus('deploying');
      await startDeploy(createData.instance.id);
      pollUntilDone(createData.instance.id);
    } catch (error: unknown) {
      toast({
        title: 'Deploy failed',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const titles: Record<WizardStep, string> = {
    mode: 'Add a WAHA instance',
    identity: 'Instance identity',
    container: 'Container settings',
    review: 'Review & deploy',
    progress: 'Deployment in progress',
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={titles[step]} size="md">
      {step === 'mode' && (
        <div className="grid gap-3">
          <button
            type="button"
            onClick={() => {
              patch({ mode: 'deploy' });
              setStep('identity');
            }}
            className="min-h-[44px] rounded-lg border border-border p-4 text-left hover:bg-muted/50"
          >
            <span className="font-medium">Deploy new container</span>
            <p className="text-xs text-muted-foreground">
              ServerMon provisions a WAHA Docker container with a persistent session store and
              generated API key.
            </p>
          </button>
          <button
            type="button"
            onClick={() => {
              patch({ mode: 'connect' });
              setStep('identity');
            }}
            className="min-h-[44px] rounded-lg border border-border p-4 text-left hover:bg-muted/50"
          >
            <span className="font-medium">Connect existing instance</span>
            <p className="text-xs text-muted-foreground">
              Register a WAHA server that is already running (base URL + API key).
            </p>
          </button>
        </div>
      )}

      {step === 'identity' && (
        <div className="space-y-4">
          <Input
            label="Instance name"
            value={values.name}
            onChange={(event) => patch({ name: event.target.value })}
          />
          <Input
            label="Notes (optional)"
            value={values.notes}
            onChange={(event) => patch({ notes: event.target.value })}
          />
        </div>
      )}

      {step === 'container' && values.mode === 'deploy' && (
        <div className="space-y-4">
          <Input
            label="Host port"
            type="number"
            value={values.port}
            onChange={(event) => patch({ port: event.target.value })}
          />
          <Input
            label="Image tag (optional, default latest)"
            placeholder="latest"
            value={values.imageTag}
            onChange={(event) => patch({ imageTag: event.target.value })}
          />
          <label className="flex min-h-[44px] items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={values.bindAll}
              onChange={(event) => patch({ bindAll: event.target.checked })}
            />
            Expose on all interfaces (0.0.0.0) so browsers on your network can open the dashboard
          </label>
          <p className="text-xs text-muted-foreground">
            A persistent session store is created under <code>SERVERMON_WAHA_ROOT</code> and an API
            key is generated for you.
          </p>
        </div>
      )}

      {step === 'review' && (
        <div className="space-y-3 text-sm">
          <p>
            <span className="text-muted-foreground">Mode:</span>{' '}
            {values.mode === 'deploy' ? 'Deploy new container' : 'Connect existing'}
          </p>
          <p>
            <span className="text-muted-foreground">Name:</span> {values.name}
          </p>
          {values.mode === 'deploy' && (
            <>
              <p>
                <span className="text-muted-foreground">Port:</span> {values.port} (bind{' '}
                {values.bindAll ? '0.0.0.0' : '127.0.0.1'})
              </p>
              <p>
                <span className="text-muted-foreground">Image:</span> devlikeapro/waha:
                {values.imageTag || 'latest'}
              </p>
            </>
          )}
        </div>
      )}

      {step === 'progress' && (
        <div className="space-y-3 text-sm">
          <div className="flex items-center gap-2">
            <Badge
              variant={
                deployStatus === 'running'
                  ? 'success'
                  : deployStatus === 'failed'
                    ? 'destructive'
                    : 'secondary'
              }
            >
              {deployStatus}
            </Badge>
          </div>
          {generatedApiKey && (
            <div>
              <p className="font-medium">Generated API key (shown once)</p>
              <code className="mt-1 block break-all rounded bg-muted px-2 py-1 text-xs">
                {generatedApiKey}
              </code>
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => {
                  void navigator.clipboard?.writeText(generatedApiKey);
                  toast({ title: 'Copied API key to clipboard' });
                }}
              >
                Copy key
              </Button>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={() => onOpenChange(false)}>
              {deployStatus === 'failed' ? 'Close' : 'Done'}
            </Button>
          </div>
        </div>
      )}

      {step !== 'mode' && step !== 'progress' && (
        <div className="mt-5 flex justify-between gap-2">
          <Button
            variant="outline"
            onClick={() =>
              setStep(step === 'review' ? 'container' : step === 'container' ? 'identity' : 'mode')
            }
          >
            Back
          </Button>
          {step === 'review' ? (
            <Button onClick={submit} loading={busy}>
              {values.mode === 'deploy' ? 'Create & deploy' : 'Create instance'}
            </Button>
          ) : (
            <Button
              onClick={() =>
                setStep(
                  step === 'identity'
                    ? values.mode === 'deploy'
                      ? 'container'
                      : 'review'
                    : 'review'
                )
              }
              disabled={step === 'identity' && !values.name.trim()}
            >
              Next
            </Button>
          )}
        </div>
      )}
      {step === 'mode' && (
        <div className="mt-4 flex justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </div>
      )}
    </Dialog>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/modules/waha/ui/components/CreateInstanceWizard.test.tsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/waha/ui/components/CreateInstanceWizard.tsx src/modules/waha/ui/components/CreateInstanceWizard.test.tsx
git commit -m "Add WAHA deploy wizard"
```

---

### Task 19: SessionsPanel with QR dialog

**Files:**

- Create: `src/modules/waha/ui/components/SessionsPanel.tsx`
- Test: `src/modules/waha/ui/components/SessionsPanel.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// src/modules/waha/ui/components/SessionsPanel.test.tsx
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/toast';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import SessionsPanel from './SessionsPanel';

const instance: WahaInstanceDTO = {
  id: 'inst-1',
  name: 'Primary',
  slug: 'primary',
  baseUrl: 'http://127.0.0.1:3000',
  apiKeyMasked: '••••1234',
  enabled: true,
  deployment: null,
  lastHealthAt: null,
  lastHealthy: null,
  lastError: null,
  createdAt: '',
  updatedAt: '',
};

const snapshot = {
  instanceId: 'inst-1',
  instanceName: 'Primary',
  baseUrl: 'http://127.0.0.1:3000',
  sessions: [
    { name: 'default', status: 'WORKING' },
    { name: 'sandbox', status: 'SCAN_QR', rawStatus: 'SCAN_QR_CODE' },
  ],
  container: { containerFound: true, state: 'running', status: 'Up 2 hours' },
  healthy: true,
  checkedAt: '2026-12-04T00:00:00Z',
};

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  global.fetch = fetchMock;
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/sessions/actions')) {
      return Promise.resolve(
        new Response(JSON.stringify({ qr: 'data:image/png;base64,AAA' }), { status: 200 })
      );
    }
    return Promise.resolve(new Response(JSON.stringify(snapshot), { status: 200 }));
  });
});

const renderPanel = async () => {
  let result!: ReturnType<typeof render>;
  await import('@testing-library/react').then(({ render: r }) => {
    result = r(
      <ToastProvider>
        <SessionsPanel instance={instance} />
      </ToastProvider>
    );
  });
  return result;
};

describe('SessionsPanel', () => {
  it('renders sessions with status badges and container info', async () => {
    await renderPanel();
    expect(await screen.findByText('default')).toBeInTheDocument();
    expect(screen.getByText('sandbox')).toBeInTheDocument();
    expect(screen.getByText(/Up 2 hours/)).toBeInTheDocument();
  });

  it('sends a start action', async () => {
    await renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /start default/i }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/sessions/actions'),
        expect.objectContaining({ method: 'POST' })
      )
    );
  });

  it('opens the QR dialog with the data URL', async () => {
    await renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /show qr/i }));
    await waitFor(() => expect(screen.getByRole('img', { name: /qr code/i })).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/modules/waha/ui/components/SessionsPanel.test.tsx`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

```tsx
// src/modules/waha/ui/components/SessionsPanel.tsx
'use client';

import { useCallback, useEffect, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConfirmationModal } from '@/components/ui/ConfirmationModal';
import { useToast } from '@/components/ui/toast';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type {
  WahaInstanceDTO,
  WahaSession,
  WahaSessionAction,
  WahaSessionStatus,
  WahaSessionsSnapshot,
} from '@/modules/waha/types';

const STATUS_VARIANTS: Record<
  WahaSessionStatus,
  'success' | 'warning' | 'destructive' | 'secondary' | 'outline'
> = {
  WORKING: 'success',
  SCAN_QR: 'warning',
  NEEDS_PASSKEY: 'warning',
  STARTING: 'secondary',
  STOPPED: 'outline',
  FAILED: 'destructive',
  UNKNOWN: 'outline',
};

interface SessionsPanelProps {
  instance: WahaInstanceDTO;
}

export default function SessionsPanel({ instance }: SessionsPanelProps) {
  const toast = useToast();
  const [snapshot, setSnapshot] = useState<WahaSessionsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busySession, setBusySession] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState<WahaSession | null>(null);

  const loadSessions = useCallback(async () => {
    const response = await resilientFetch(`/api/modules/waha/instances/${instance.id}/sessions`, {
      cache: 'no-store',
      timeout: 10_000,
      retries: 1,
      retryDelay: 300,
      retryOnStatuses: [502, 503, 504],
    });
    const data = await safeJson<WahaSessionsSnapshot & { error?: string }>(response);
    if (!response.ok) throw new Error(data?.error || 'Failed to load WAHA sessions');
    if (!data || !('sessions' in data)) throw new Error('WAHA API returned an invalid response');
    setSnapshot(data);
  }, [instance.id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadSessions()
      .catch((error: unknown) => {
        if (active) {
          toast({
            title: `Failed to load sessions for ${instance.name}`,
            description: error instanceof Error ? error.message : String(error),
            variant: 'destructive',
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadSessions, instance.name, toast]);

  const runAction = async (session: WahaSession, action: WahaSessionAction) => {
    setBusySession(session.name);
    try {
      const response = await fetch(`/api/modules/waha/instances/${instance.id}/sessions/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: session.name, action }),
      });
      const data = (await response.json().catch(() => null)) as {
        qr?: string;
        error?: string;
      } | null;
      if (!response.ok) throw new Error(data?.error || `Failed to ${action} session`);
      if (data?.qr) {
        setQr(data.qr);
      } else {
        toast({ title: `Session ${session.name} ${action} accepted`, variant: 'success' });
        await loadSessions().catch(() => undefined);
      }
    } catch (error: unknown) {
      toast({
        title: `Failed to ${action} session ${session.name}`,
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      setBusySession(null);
    }
  };

  return (
    <section
      aria-label={`WAHA sessions for ${instance.name}`}
      className="space-y-4 rounded-lg border border-border p-4"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Sessions — {instance.name}</h2>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {snapshot?.container.containerFound ? (
            <span>
              Container: {snapshot.container.status ?? snapshot.container.state ?? 'unknown'}
            </span>
          ) : (
            <span>Container status unavailable</span>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void loadSessions();
            }}
          >
            Refresh
          </Button>
        </div>
      </div>

      {snapshot && !snapshot.healthy && (
        <p className="text-sm text-destructive" role="alert">
          WAHA is unreachable{snapshot.error ? `: ${snapshot.error}` : ''}
        </p>
      )}

      {loading && <p className="text-sm text-muted-foreground">Loading sessions…</p>}

      {!loading && snapshot?.sessions.length === 0 && (
        <p className="text-sm text-muted-foreground">No sessions on this instance yet.</p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {snapshot?.sessions.map((session) => (
          <div key={session.name} className="rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{session.name}</span>
              <Badge variant={STATUS_VARIANTS[session.status]}>{session.status}</Badge>
            </div>
            {session.reason && <p className="mt-1 text-xs text-destructive">{session.reason}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busySession === session.name}
                onClick={() => void runAction(session, 'start')}
              >
                Start {session.name}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busySession === session.name}
                onClick={() => void runAction(session, 'stop')}
              >
                Stop
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busySession === session.name}
                onClick={() => void runAction(session, 'restart')}
              >
                Restart
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busySession === session.name}
                onClick={() => setConfirmLogout(session)}
              >
                Logout
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busySession === session.name}
                onClick={() => void runAction(session, 'qr')}
              >
                Show QR
              </Button>
            </div>
          </div>
        ))}
      </div>

      <Dialog open={qr !== null} onOpenChange={() => setQr(null)} title="Scan QR code" size="sm">
        {qr && (
          <div className="flex flex-col items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL from WAHA QR endpoint */}
            <img
              src={qr}
              alt="WhatsApp QR code"
              className="max-w-full rounded-lg border border-border"
            />
            <p className="text-xs text-muted-foreground">
              Open WhatsApp on your phone and scan this code.
            </p>
          </div>
        )}
      </Dialog>

      <ConfirmationModal
        isOpen={confirmLogout !== null}
        title={`Logout session ${confirmLogout?.name ?? ''}?`}
        message="This removes the session and its stored credentials on the WAHA instance. You will need to scan a new QR code to use it again."
        confirmLabel="Logout session"
        variant="danger"
        onCancel={() => setConfirmLogout(null)}
        onConfirm={() => {
          const session = confirmLogout;
          setConfirmLogout(null);
          if (session) void runAction(session, 'logout');
        }}
      />
    </section>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/modules/waha/ui/components/SessionsPanel.test.tsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/waha/ui/components/SessionsPanel.tsx src/modules/waha/ui/components/SessionsPanel.test.tsx
git commit -m "Add WAHA sessions panel with QR dialog"
```

---

### Task 20: Page shell (`WahaPage.tsx`)

**Files:**

- Create: `src/modules/waha/ui/WahaPage.tsx`
- Test: `src/modules/waha/ui/WahaPage.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// src/modules/waha/ui/WahaPage.test.tsx
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/toast';
import WahaPage from './WahaPage';

const instances = [
  {
    id: 'inst-1',
    name: 'Primary',
    slug: 'primary',
    baseUrl: 'http://127.0.0.1:3000',
    apiKeyMasked: '••••1234',
    enabled: true,
    deployment: null,
    lastHealthAt: null,
    lastHealthy: true,
    lastError: null,
    createdAt: '',
    updatedAt: '',
  },
];

beforeEach(() => {
  global.fetch = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ instances }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  );
});

const renderPage = () =>
  render(
    <ToastProvider>
      <WahaPage />
    </ToastProvider>
  );

describe('WahaPage', () => {
  it('renders the instance list', async () => {
    renderPage();
    expect(await screen.findByText('Primary')).toBeInTheDocument();
    expect(screen.getByText('http://127.0.0.1:3000')).toBeInTheDocument();
  });

  it('opens the sessions panel when Sessions is clicked', async () => {
    const { default: SessionPanelMock } = await vi.importActual<
      typeof import('./components/SessionsPanel')
    >('./components/SessionsPanel');
    expect(SessionPanelMock).toBeDefined();
    renderPage();
    const sessionsButton = await screen.findByRole('button', { name: /sessions/i });
    sessionsButton.click();
    await waitFor(() => expect(screen.getByText(/Sessions — Primary/)).toBeInTheDocument());
  });

  it('opens the dashboard via the API redirect target', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    renderPage();
    fireEventClickDashboard();
    expect(openSpy).toHaveBeenCalledWith(
      '/api/modules/waha/instances/inst-1/dashboard',
      '_blank',
      'noopener'
    );
  });
});

function fireEventClickDashboard(): void {
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- test helper
  const testingLibrary =
    require('@testing-library/react') as typeof import('@testing-library/react');
  const buttons = testingLibrary.screen.getAllByRole('button', { name: /dashboard/i });
  testingLibrary.fireEvent.click(buttons[0]);
}
```

> Note for the implementer: the `fireEventClickDashboard` helper and the dynamic import probe are awkward — simplify freely as long as the three assertions hold (list renders, sessions panel opens on click, `window.open` is called with the proxy URL). Delete the helper and use `fireEvent` imports directly at the top.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run src/modules/waha/ui/WahaPage.test.tsx`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

```tsx
// src/modules/waha/ui/WahaPage.tsx
'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/ConfirmationModal';
import { ToastProvider, useToast } from '@/components/ui/toast';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';
import type { WahaInstanceDTO } from '@/modules/waha/types';
import InstanceTable from './components/InstanceTable';
import InstanceFormDialog, { InstanceFormValues } from './components/InstanceFormDialog';
import CreateInstanceWizard from './components/CreateInstanceWizard';
import SessionsPanel from './components/SessionsPanel';

const REQUEST_TIMEOUT_MS = 8_000;

function WahaPageInner() {
  const toast = useToast();
  const [instances, setInstances] = useState<WahaInstanceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<WahaInstanceDTO | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [selected, setSelected] = useState<WahaInstanceDTO | null>(null);
  const [deleting, setDeleting] = useState<WahaInstanceDTO | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const loadInstances = useCallback(async () => {
    const response = await resilientFetch('/api/modules/waha/instances', {
      cache: 'no-store',
      timeout: REQUEST_TIMEOUT_MS,
      retries: 1,
      retryDelay: 300,
      retryOnStatuses: [502, 503, 504],
    });
    const data = await safeJson<{ instances?: WahaInstanceDTO[]; error?: string }>(response);
    if (!response.ok) throw new Error(data?.error || 'Failed to load WAHA instances');
    if (!data?.instances) throw new Error('WAHA API returned an invalid response');
    setInstances(data.instances);
  }, []);

  const refresh = useCallback(async () => {
    try {
      await loadInstances();
    } catch (error: unknown) {
      toast({
        title: 'Failed to load WAHA instances',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    }
  }, [loadInstances, toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openDashboard = (instance: WahaInstanceDTO) => {
    window.open(`/api/modules/waha/instances/${instance.id}/dashboard`, '_blank', 'noopener');
  };

  const handleSave = async (values: InstanceFormValues, instance: WahaInstanceDTO | null) => {
    const payload = instance
      ? {
          name: values.name,
          baseUrl: values.baseUrl,
          enabled: instance.enabled,
          notes: values.notes || undefined,
          containerName: values.containerName || undefined,
          ...(values.apiKey ? { apiKey: values.apiKey } : {}),
        }
      : {
          mode: 'connect' as const,
          name: values.name,
          baseUrl: values.baseUrl,
          apiKey: values.apiKey,
          notes: values.notes || undefined,
          containerName: values.containerName || undefined,
        };
    const response = await fetch(
      instance ? `/api/modules/waha/instances/${instance.id}` : '/api/modules/waha/instances',
      {
        method: instance ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    const data = (await response.json().catch(() => null)) as { error?: string } | null;
    if (!response.ok) {
      toast({ title: 'Failed to save instance', description: data?.error, variant: 'destructive' });
      return;
    }
    toast({ title: instance ? 'Instance updated' : 'Instance connected', variant: 'success' });
    setFormOpen(false);
    setEditing(null);
    await refresh();
  };

  const handleToggleEnabled = async (instance: WahaInstanceDTO) => {
    const response = await fetch(`/api/modules/waha/instances/${instance.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !instance.enabled }),
    });
    if (!response.ok) {
      toast({ title: 'Failed to update instance', variant: 'destructive' });
      return;
    }
    await refresh();
  };

  const confirmDelete = async () => {
    if (!deleting || deletingBusy) return;
    setDeletingBusy(true);
    try {
      const response = await fetch(`/api/modules/waha/instances/${deleting.id}`, {
        method: 'DELETE',
      });
      const data = (await response.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!response.ok) throw new Error(data?.error || 'Failed to delete instance');
      toast({ title: data?.message || 'Instance removed', variant: 'success' });
      if (selected?.id === deleting.id) setSelected(null);
      setDeleting(null);
      await refresh();
    } catch (error: unknown) {
      toast({
        title: 'Failed to delete instance',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">WAHA Instances</h1>
          <p className="text-sm text-muted-foreground">
            Manage WhatsApp HTTP API instances, sessions, and dashboards.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            Connect existing
          </Button>
          <Button variant="outline" onClick={() => setWizardOpen(true)}>
            Deploy new container
          </Button>
        </div>
      </div>

      <InstanceTable
        instances={instances}
        loading={loading}
        onSessions={setSelected}
        onEdit={(instance) => {
          setEditing(instance);
          setFormOpen(true);
        }}
        onDelete={setDeleting}
        onToggleEnabled={handleToggleEnabled}
        onOpenDashboard={openDashboard}
        onCreate={() => {
          setEditing(null);
          setFormOpen(true);
        }}
        onDeployWizard={() => setWizardOpen(true)}
      />

      {selected && <SessionsPanel instance={selected} />}

      <InstanceFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        onSave={handleSave}
        instance={editing}
      />

      <CreateInstanceWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        onCompleted={() => {
          void refresh();
        }}
      />

      <ConfirmationModal
        isOpen={deleting !== null}
        title={`Delete ${deleting?.name ?? 'instance'}?`}
        message={
          deleting?.deployment?.managed
            ? 'This is a ServerMon-managed deployment. Deleting removes the Docker container AND its persistent session data.'
            : 'This removes the instance from ServerMon. The WAHA server itself is untouched.'
        }
        confirmLabel="Delete"
        variant="danger"
        isLoading={deletingBusy}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          void confirmDelete();
        }}
      />
    </div>
  );
}

export default function WahaPage() {
  return (
    <ToastProvider>
      <WahaPageInner />
    </ToastProvider>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run src/modules/waha/ui/WahaPage.test.tsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/modules/waha/ui/WahaPage.tsx src/modules/waha/ui/WahaPage.test.tsx
git commit -m "Add WAHA page shell"
```

---

### Task 21: App Router page

**Files:**

- Create: `src/app/waha/page.tsx`

- [ ] **Step 1: Write the implementation** (mirrors `src/app/network/page.tsx`)

```tsx
// src/app/waha/page.tsx
export const dynamic = 'force-dynamic';

import ProShell from '@/components/layout/ProShell';
import WahaPage from '@/modules/waha/ui/WahaPage';

export const metadata = {
  title: 'WAHA Instances | ServerMon',
};

export default function Page() {
  return (
    <ProShell title="WAHA Instances" subtitle="Manage WhatsApp HTTP API instances and sessions">
      <WahaPage />
    </ProShell>
  );
}
```

- [ ] **Step 2: Verify build compiles the route**

Run: `pnpm typecheck && pnpm build`
Expected: exit 0, `/waha` listed in the route summary.

- [ ] **Step 3: Commit**

```bash
git add src/app/waha/page.tsx
git commit -m "Add WAHA module page route"
```

---

# Phase 4 — Registration & Docs

### Task 22: Navigation entry

**Files:**

- Modify: `src/components/layout/navigation.ts`

- [ ] **Step 1: Add the import**

Add `MessageCircle` to the existing `lucide-react` import list in `src/components/layout/navigation.ts`.

- [ ] **Step 2: Add the nav item**

In the `Modules` group's `items` array (near `Databases` / `EnvVars`), add:

```ts
{ label: 'WAHA', href: '/waha', icon: MessageCircle },
```

- [ ] **Step 3: Verify**

Run: `pnpm typecheck && pnpm lint`
Expected: exit 0, 0 warnings.

- [ ] **Step 4: Commit**

```bash
git add src/components/layout/navigation.ts
git commit -m "Add WAHA entry to sidebar navigation"
```

---

### Task 23: Docs + env variables

**Files:**

- Create: `module_ideas/waha.md`
- Modify: `CLAUDE.md` (Environment Variables table + Workspace Index)

- [ ] **Step 1: Write `module_ideas/waha.md`**

```markdown
# WAHA Instances Module

## Purpose

Manage WAHA (WhatsApp HTTP API) Docker instances from ServerMon: connect or deploy
instances, manage WhatsApp sessions (start/stop/restart/logout/QR), monitor health,
and open the WAHA dashboard.

## Scope

- v1: instance registry (connect + guided Docker deploy), session management,
  health monitoring, dashboard redirect/proxy.
- Later: message sending, inbound webhooks, alert-channel delivery (`waha`
  kind in `ALERT_CHANNEL_KINDS`), AI Runner integration.

## Key endpoints (WAHA API)

- `GET /health` (200 = healthy)
- `GET /api/sessions`, `GET /api/sessions/{session}`
- `POST /api/sessions/{session}/start|stop|restart|logout`
- `GET /api/{session}/auth/qr?format=image` (PNG)
- Auth header: `X-Api-Key`

## Environment variables

- `SERVERMON_WAHA_ROOT` — host root for persistent session data (default `/var/lib/servermon/waha`)
- `SERVERMON_WAHA_MOCK=1` — mock the WAHA API for tests/non-host environments

## Managed deployment

Docker run (built by `src/lib/waha/paths.ts`):
```

docker run -d --name servermon-waha-<slug> --restart unless-stopped \
 -p <bind>:<port>:3000 \
 -v <root>/<slug>/sessions:/app/.sessions \
 -e WHATSAPP_API_KEY=<generated> \
 -e WHATSAPP_DEFAULT_ENGINE=WEBJS \
 devlikeapro/waha:<tag>

```

Deleting a managed instance removes the container and its data path
(guarded to stay under `SERVERMON_WAHA_ROOT`). Connected instances are registry-only.
```

- [ ] **Step 2: Update CLAUDE.md**

In the **Environment Variables** table, add rows:

```
| `SERVERMON_WAHA_ROOT`                 | No       | Host data root for WAHA instance session stores (default: /var/lib/servermon/waha) |
| `SERVERMON_WAHA_MOCK`                 | No       | Set to `1` to mock the WAHA API                                                  |
```

In the **`src/` Layout** module list and `### Fleet Management`-style section area, add a section after "### Databases":

```
### WAHA Instances

- `src/modules/waha/`, `src/app/waha/` — WAHA (WhatsApp HTTP API) instance management: registry
  (connect existing or guided Docker deploy), session management with QR pairing, health and
  container enrichment, and dashboard access via redirect/proxy
- `src/lib/waha/` — pure WAHA REST client (mockable via `SERVERMON_WAHA_MOCK`), docker
  enrichment, deploy orchestration, and registry service
- `src/models/WahaInstance.ts` — persisted instances with managed-deployment metadata
- `src/app/api/modules/waha/` — admin-guarded routes: instances CRUD/test/deploy, sessions +
  actions, dashboard redirect/proxy
```

- [ ] **Step 3: Full gate**

Run: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`
Expected: all exit 0. Fix any formatting with `pnpm format` before re-checking.

- [ ] **Step 4: Commit**

```bash
git add module_ideas/waha.md CLAUDE.md
git commit -m "Document WAHA module and environment variables"
```

---

### Task 24: Final verification

- [ ] **Step 1: Run the full merge gate**

Run: `pnpm format:check && pnpm check`
Expected: release contract, lint, typecheck, build, tests all pass (exit 0).

- [ ] **Step 2: Manual smoke test (if a WAHA container is reachable)**

1. `pnpm dev` → open `/waha`.
2. Deploy a new instance on a free port (e.g. 3001) via the wizard.
3. Verify the container appears in Docker module, sessions panel loads, "Open Dashboard" opens WAHA's dashboard.
4. Confirm the generated API key works against the instance's `/health`.

- [ ] **Step 3: Final commit (if smoke-test fixes were needed), then summary**

---

## Self-Review Notes

- **Spec coverage:** registry CRUD (Tasks 7, 9, 10), test connection (7, 11), deploy wizard (7, 12, 18), sessions + actions + QR (5, 7, 13, 19), docker enrichment (6), dashboard access (14, 20), module registration (15, 21, 22), docs/env (23), mocks (4, 5), masking (2, 7, routes). Alert-channel kind is intentionally out of scope per spec.
- **Deviations from spec (documented):** (1) Dashboard "Open" is a **redirect** through the API route (no-path → 307 to `{baseUrl}/dashboard`) instead of full proxied browsing, because WAHA's Next.js dashboard uses absolute `/_next` asset paths a sub-path proxy can't serve; the proxy still exists for sub-paths as best-effort. (2) The 6-step wizard is condensed to a 5-screen step machine (mode/identity/container/review/progress) with identical content. (3) `deployment.bindAddress` (127.0.0.1 vs 0.0.0.0) added so the direct dashboard link works from remote browsers.
- **Type consistency:** `WahaSessionStatus`/`WahaSessionAction`/DTO names match across types.ts, client, service, routes, and UI. `DockerCommandRunner` is shared by enrichment, service, and deploy. `requireAdmin` is defined once per route family (instances route) and re-exported for sub-routes.
