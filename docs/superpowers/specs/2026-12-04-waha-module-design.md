# WAHA Instances Module — Design

Date: 2026-12-04
Status: Approved design (pending implementation plan)

## Goal

Give ServerMon a native module to manage WAHA (WhatsApp HTTP API) instances running as
Docker containers on the same host: register or deploy instances, manage WhatsApp sessions
(start/stop/logout/QR scan), monitor session and container health, and open WAHA's built-in
dashboard from the ServerMon UI.

## Current State

- No WAHA or WhatsApp code exists in the repository.
- Precedents to follow:
  - `src/modules/databases/` + `src/lib/databases/` — Docker-only managed deployments,
    persistent host data paths, async deploy with status polling, explorer sidecar proxy.
  - `src/lib/docker/` — Docker CLI-backed container discovery and actions with mock support.
  - `src/lib/fetch-utils.ts` — resilient fetch (timeout/retry/safe JSON parsing).
  - `src/modules/network/module.ts` — module definition shape; `networkModule.test.ts` style.
  - `src/models/AlertChannel.ts` — flat Mongoose + Zod schema pattern (registry-style doc).
- The New Module Checklist lives in `CLAUDE.md`: `module.ts`, UI, nav entry in
  `ProShell.tsx`, page route under `src/app/<name>/page.tsx`, `pnpm check` gate.

## Requirements

- Manage **multiple** WAHA instances (registry-based, not singleton).
- Two creation modes: **Connect existing** (URL + API key) and **Deploy new container**
  (guided wizard that provisions a Docker container).
- Session management per instance: list sessions, normalized status, start/stop/logout,
  QR scan dialog.
- Health: API-level health (`/health`) plus Docker container enrichment (status, uptime).
- Open WAHA's built-in dashboard, both proxied through ServerMon (default) and direct link.
- API keys stored server-side only, masked in all list/read API responses, never logged.
- Mock support (`SERVERMON_WAHA_MOCK=1`) for tests and non-host environments.
- Out of scope (v1): sending arbitrary messages, inbound webhook ingestion, alert-channel
  integration, AI Runner integration, dashboard widget.

## Questions And Answers

- Q: One or multiple instances? A: Multiple (registry model).
- Q: Which capabilities in v1? A: Session management only.
- Q: Alert-channel tie-in? A: No — module only; alert channel is a future change.
- Q: Where do instances run? A: Local Docker on the same host; Docker enrichment is used
  for container health but the design degrades gracefully without it.
- Q: Guided setup for creating new instances? A: Yes — deploy-new-container wizard added,
  mirroring the Databases module deploy flow, alongside connect-existing mode.

## Proposed Design

### Data model — `src/models/WahaInstance.ts`

Flat Mongoose model + Zod schema (AlertChannel pattern):

| Field                    | Type                 | Notes                                     |
| ------------------------ | -------------------- | ----------------------------------------- |
| `name`                   | string, required     | Display name                              |
| `slug`                   | string, unique index | URL-safe identity                         |
| `baseUrl`                | string, required     | e.g. `http://localhost:3000`              |
| `apiKey`                 | string, required     | WAHA `X-Api-Key`; masked in API responses |
| `enabled`                | boolean              | Module ignores disabled instances         |
| `notes`                  | string               | Free text                                 |
| `containerName`          | string, optional     | Docker enrichment target                  |
| `deployment`             | sub-doc, optional    | Present for managed instances             |
| `deployment.managed`     | boolean              | true = deployed by ServerMon              |
| `deployment.port`        | number               | Host port mapped to container             |
| `deployment.imageTag`    | string               | Pinned WAHA image version                 |
| `deployment.dataPath`    | string               | Persistent host path for session store    |
| `deployment.environment` | mixed                | Non-secret env used at deploy time        |
| `lastHealthAt`           | Date                 | Last successful `/health` check           |
| `lastHealthy`            | boolean              | Result of last check                      |
| `lastError`              | string               | Last transport/health error               |

DTO rules: `apiKey` is replaced with `apiKeyMasked` (e.g. `sk-…abc123`) in every API
response. The plaintext key is only read server-side by the WAHA client and the dashboard
proxy. Deleting a managed instance removes container + data path only after explicit
confirmation; deleting a connected instance removes only the registry entry.

### Lib layer — `src/lib/waha/`

- **`client.ts`** — pure WAHA REST client.
  - Methods: `health()`, `listSessions()`, `getSession(name)`, `startSession(name)`,
    `stopSession(name)`, `logoutSession(name)`, `getQr(name)`.
  - Auth: `X-Api-Key` header; base URL validated and normalized (no trailing slash).
  - All calls go through `src/lib/fetch-utils.ts` for timeout, retry, safe JSON.
  - Status normalization: WAHA session statuses map to a discriminated union
    `STOPPED | STARTING | SCAN_QR | WORKING | FAILED` with `reason?` text.
  - Mock mode: `SERVERMON_WAHA_MOCK=1` returns deterministic fixtures (same pattern as
    `SERVERMON_NETWORK_MOCK` / `SERVERMON_DOCKER_MOCK`).
  - Never logs `apiKey`; error messages redact base URL query strings.
- **`docker-enrichment.ts`** — optional container lookup via `src/lib/docker/`:
  match by `containerName`, fallback to image prefix `devlikeapro/waha`; returns
  `{ containerFound, status, uptime, startedAt }` or `{ containerFound: false }`.
  Never throws into the session flow.
- **`deploy.ts`** — deploy logic for the wizard (Databases-module pattern):
  Docker command construction (`docker run -d --name <containerName> -p <port>:3000
-e WHATSAPP_API_KEY=… -v <dataPath>:/app/.sessions devlikeapro/waha:<imageTag>`),
  persistent host data path helpers under `SERVERMON_WAHA_ROOT`, health polling with
  deadline, generated API key creation, async status model for polling.

### API routes — `src/app/api/modules/waha/`

All routes: `getSession()` authentication, `export const dynamic = 'force-dynamic'`,
try/catch with `{ error }` responses, `createLogger('api:waha:*')`, Zod-validated inputs.

| Route                                           | Methods       | Purpose                                               |
| ----------------------------------------------- | ------------- | ----------------------------------------------------- |
| `instances/route.ts`                            | GET, POST     | List (masked keys), create (connect or managed shell) |
| `instances/[id]/route.ts`                       | PATCH, DELETE | Update, delete (managed ⇒ container+data cleanup)     |
| `instances/[id]/test/route.ts`                  | POST          | Test connection; refreshes health snapshot            |
| `instances/[id]/deploy/route.ts`                | POST          | Start deploy for managed instance                     |
| `instances/[id]/deploy/status/route.ts`         | GET           | Deploy progress/logs polling                          |
| `instances/[id]/sessions/route.ts`              | GET           | Live sessions + Docker enrichment                     |
| `instances/[id]/sessions/actions/route.ts`      | POST          | `{ session, action: start\|stop\|logout\|qr }`        |
| `instances/[id]/dashboard/[[...path]]/route.ts` | GET           | Proxied dashboard passthrough                         |

### Dashboard support

- **Proxied (default "Open Dashboard" target):**
  `/api/modules/waha/instances/<id>/dashboard/` — catch-all route streams requests to
  `{baseUrl}/dashboard/**` and injects the `X-Api-Key` header server-side. Follows the
  Databases explorer sidecar proxy pattern so the dashboard works even when the instance
  URL is not browser-reachable (localhost containers).
- **Direct link (secondary "↗" affordance):** opens `{baseUrl}/dashboard` in a new tab.
- Documented caveat: WebSocket-dependent dashboard features may not work through the proxy
  in v1; the direct link covers those cases.

### Instance creation wizard — `src/modules/waha/ui/components/CreateInstanceWizard.tsx`

Multi-step dialog, Databases create-flow pattern:

1. **Mode** — Connect existing | Deploy new container
2. **Identity** — name, notes, optional `containerName`
3. **Container config** (deploy mode) — host port, pinned image version, engine
   (`WEBJS` default), auto-generated `WHATSAPP_API_KEY` (shown once), session store path
   preview under `SERVERMON_WAHA_ROOT`
4. **Data path** — persistent volume path under `SERVERMON_WAHA_ROOT`
5. **Review + deploy** — equivalent `docker run` summary; enqueues deploy and streams
   operation logs
6. **Health wait + auto-register** — instance appears in the registry once `/health`
   passes; API key stored server-side

Connect-existing mode: URL + API key + Test Connection, then register.

### UI — `src/modules/waha/`

- `module.ts`, `types.ts` (+ tests) mirroring the Network module shape.
- `ui/WahaPage.tsx` page shell; components:
  - `InstanceTable` — name, URL, health dot, managed badge, enabled toggle, row actions.
  - `InstanceFormDialog` — create (mode choice entry) / edit / Test Connection.
  - `CreateInstanceWizard` — guided deploy flow above.
  - `SessionsPanel` — per-instance session cards: normalized status badge, reason text,
    action buttons, QR dialog (renders the scan QR image).
  - Header actions: New Instance, Open Dashboard (proxied), ↗ direct.
- No dashboard widget (per decision). Registration per New Module Checklist: nav entry in
  `ProShell.tsx` `navGroups`; page at `src/app/waha/page.tsx` wrapped in `<ProShell>`.
- Theme tokens only; 44px minimum touch targets; `WidgetErrorBoundary`-equivalent care on
  async panels.

## Files To Change

| File                                    | Action | Change                                                                          |
| --------------------------------------- | ------ | ------------------------------------------------------------------------------- |
| `src/models/WahaInstance.ts`            | Create | Mongoose + Zod schema, DTO + masking helpers                                    |
| `src/lib/waha/client.ts`                | Create | Pure WAHA REST client with mock mode + tests                                    |
| `src/lib/waha/docker-enrichment.ts`     | Create | Container lookup/health via Docker lib + tests                                  |
| `src/lib/waha/deploy.ts`                | Create | Docker deploy construction, data paths, health polling + tests                  |
| `src/app/api/modules/waha/instances/**` | Create | Routes per table above + route tests                                            |
| `src/modules/waha/module.ts`            | Create | Module definition + `module.test.ts`                                            |
| `src/modules/waha/types.ts`             | Create | Shared types + tests                                                            |
| `src/modules/waha/ui/**`                | Create | Page shell + components + component tests                                       |
| `src/app/waha/page.tsx`                 | Create | Page route wrapped in `<ProShell>`                                              |
| `src/components/layout/ProShell.tsx`    | Modify | Add WAHA nav entry                                                              |
| `CLAUDE.md`                             | Modify | Env table (`SERVERMON_WAHA_ROOT`, `SERVERMON_WAHA_MOCK`), workspace index entry |
| `module_ideas/waha.md`                  | Create | Product spec summary                                                            |

## Implementation Phases

### Phase 1: Model + lib foundation

- `src/models/WahaInstance.ts`, `src/lib/waha/client.ts`, `docker-enrichment.ts`,
  `deploy.ts` with colocated Vitest coverage (mocked fetch / Docker).
- Dependencies: none.

### Phase 2: API routes

- Instances CRUD, test, deploy + status, sessions, actions, dashboard proxy; route tests.
- Dependencies: Phase 1.

### Phase 3: UI

- `module.ts`, `types.ts`, page shell, InstanceTable, InstanceFormDialog,
  CreateInstanceWizard, SessionsPanel, QR dialog; component tests.
- Dependencies: Phase 2.

### Phase 4: Registration & docs

- Nav entry, page route, `module_ideas/waha.md`, CLAUDE.md updates; run `pnpm check`.
- Dependencies: Phase 3.

## Testing Plan

| Test                                   | File or Command                     | Purpose                                         |
| -------------------------------------- | ----------------------------------- | ----------------------------------------------- |
| Unit (client, normalization, masking)  | `src/lib/waha/*.test.ts`            | WAHA client correctness + secret handling       |
| Unit (deploy construction, data paths) | `src/lib/waha/deploy.test.ts`       | Safe command construction, path guards          |
| Route tests                            | `src/app/api/modules/waha/**`       | Auth, validation, error shapes, masking         |
| Component tests                        | `src/modules/waha/ui/**/*.test.tsx` | Wizard flow, session actions, QR dialog         |
| Module registration                    | `src/modules/waha/module.test.ts`   | Module contract like Network                    |
| Gate                                   | `pnpm check`                        | Release contract, lint, typecheck, build, tests |

## Edge Cases

- WAHA unreachable / slow: fetch timeout surfaces `lastError`, UI shows offline state,
  never blocks registry CRUD.
- Docker lookup fails (name mismatch, Docker unavailable): enrichment reports
  `containerFound: false`; session actions still work via API.
- Session `FAILED` (e.g. WhatsApp ban): reason text shown; logout/start retried only
  on explicit user action.
- Deploy port conflict or data path exists: preflight checks in `deploy.ts` before
  `docker run`; failure returns actionable error, no partial registry entry.
- Duplicate slug/instance URL: Zod + unique index; friendly error.
- Dashboard proxy target redirects to relative paths: proxy rewrites Location headers
  against the proxied prefix.

## Risks And Mitigations

- Deploy wizard scope doubles phase 2/3 effort → reuses proven Databases patterns; deploy
  route is async with status polling, no long-running HTTP requests.
- Dashboard proxy limitations (WebSockets) → direct link affordance documented.
- Secret exposure → masking helper in the model layer only; tests assert plaintext
  `apiKey` never appears in route responses.

## Rollout And Rollback

- Feature is additive; no schema migrations beyond a new collection.
- Rollback: remove nav entry/page route; instances remain in MongoDB harmlessly.
- `SERVERMON_WAHA_MOCK=1` allows testing on non-host environments.

## Non-Goals

- Sending messages, inbound webhooks, alert-channel kind, AI Runner integration,
  dashboard widget, remote (non-local-Docker) instance provisioning.
