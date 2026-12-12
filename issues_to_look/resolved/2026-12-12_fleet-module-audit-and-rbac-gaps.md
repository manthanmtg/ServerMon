# Fleet Module Audit & RBAC / Resilience Gaps

**Date**: 2026-12-12
**Scope**: `src/lib/fleet/`, `src/app/api/fleet/`, `src/modules/fleet/`, `src/app/fleet/`
**Baseline**: Fleet Vitest suite passing (184 test files, 1,333 tests, 0 skipped).

## Issues Found

### 1. Missing `enforceRbac` Authorization on Mutating API Routes (High)

- **What**: `src/lib/fleet/rbac.ts` defines a 3-role (`viewer`, `operator`, `admin`), 14-capability matrix with `enforceRbac(session?.user, capability)`. However, several Fleet API routes only call `getSession()` (authentication) without calling `enforceRbac(...)` (authorization).
- **Verified examples**:
  - `src/app/api/fleet/access-policies/route.ts` (`POST` creates `AccessPolicy` without `can_manage_policies`)
  - `src/app/api/fleet/resource-policies/route.ts` (`POST` creates `ResourcePolicy` without `can_manage_policies`)
  - `src/app/api/fleet/nginx/reload/route.ts` (`POST` tests/reloads Nginx without `enforceRbac`)
  - `src/app/api/fleet/updates/route.ts` (`POST` creates `AgentUpdateJob` without `enforceRbac`)
  - Other routes lacking `enforceRbac` (needs full audit across `[id]` and `GET`/`POST`/`PATCH`/`DELETE` handlers): `access-policies/[id]`, `resource-policies/[id]`, `nginx/route.ts`, `nginx/test/route.ts`, `updates/[id]`, `templates/*`, `backups/[id]`, `revisions/*`, `nodes/[id]/diagnose`, `nodes/[id]/reconcile`, `nodes/by-slug/[slug]`, `logs`, `stream`. (Note: `public/install-script` is intentionally unauthenticated, and `heartbeat` / `pair` use `verifyPairingToken`.)
- **Impact**: A `viewer`-role user with a valid session can mutate policies, trigger updates, or reload Nginx by calling these endpoints directly.
- **Proposed fix**: Audit every non-public, non-agent-token route under `src/app/api/fleet/` and add the appropriate `enforceRbac(session?.user, ...)` check + corresponding RBAC route tests so existing `admin`/`operator` flows do not regress.

### 2. Hub Auth Token Plaintext Field Name & Weak Fallback (Medium)

- **What**: In `src/lib/fleet/hubAuth.ts` (`getOrCreateHubAuthToken`), the plaintext hub token is stored in `FrpServerState.authTokenHash` (misleading field name), and if the DB query throws, it falls back to returning the literal `'pending'`.
- **Impact**: A transient DB failure at runtime could silently configure/accept `'pending'` as the hub token instead of failing loudly.
- **Proposed fix**: Keep `'pending'` fallback strictly gated to test environments (or inject a mock in unit tests) and fail loudly in production; consider renaming or clearly documenting `authTokenHash` in `FrpServerState` with a migration-safe alias.

### 3. Silent No-Op Fallback in `getFrpOrchestrator()` (Medium)

- **What**: `src/lib/fleet/orchestrators.ts` (`getFrpOrchestrator`) catches construction errors and returns `makeNoopFrp()`, which logs a warning and returns `{ action: 'none' }` / no-ops `applyRevision`.
- **Impact**: Misconfigured environment or runtime initialization errors in production can be silently swallowed while revision/reconcile calls appear to succeed.
- **Proposed fix**: Surface initialization failures explicitly in non-test environments (or mark hub state degraded/unhealthy) while keeping test injection via `__setOrchestrators__` intact.

### 4. Stray `console.error` / `console.warn` Calls Instead of `createLogger` (Low)

- **What**: Raw console calls remain in:
  - `src/app/api/fleet/nodes/[id]/heartbeat/route.ts` (line 115: `console.error('[HEARTBEAT_PROXIES] ...')`)
  - `src/lib/fleet/agentClient.ts` (lines 557, 562, 913)
  - `src/lib/fleet/binary.ts` (line 116)
- **Proposed fix**: Replace with `createLogger(...)` (or the injected `logEntry` callback in `AgentClient`) to match project structured logging conventions.

## Why Held Back

Adding `enforceRbac` across ~20 route handlers and changing fallback behavior in `hubAuth.ts` / `orchestrators.ts` touches security boundaries and existing route/unit tests; it should be done deliberately with per-route RBAC test updates to avoid regressions.
