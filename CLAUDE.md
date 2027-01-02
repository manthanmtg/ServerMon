# CLAUDE.md — Unified Project Guidelines for ServerMon

This file is the single source of truth for all project rules, coding conventions, and automated agent requirements.

## Mandatory Checks & Pre-merge Requirements

Every change (PR or commit to `main`) **must** satisfy these requirements:

| Check            | Command                       | Expectation          |
| ---------------- | ----------------------------- | -------------------- |
| Format           | `pnpm format:check`           | 0 changes needed     |
| Release contract | `pnpm check:release-contract` | Exit code 0          |
| Lint             | `pnpm lint`                   | 0 errors, 0 warnings |
| Types            | `pnpm typecheck`              | 0 errors             |
| Build            | `pnpm build`                  | Exit code 0          |
| Tests            | `pnpm test`                   | Exit code 0          |

Shortcut: `pnpm check` runs the release contract check, lint, typecheck, build, and tests in sequence; run `pnpm format:check` separately. **A failure in any required step blocks the merge.**

---

## Project Overview

ServerMon is a self-hosted server monitoring platform built with Next.js 16.1 (App Router), TypeScript, MongoDB, and Tailwind CSS 4.2. It follows a modular architecture where features (terminal, processes, logs, metrics) are independent modules that register into a core shell.

---

## Repository Health Rules

### No Ignored Errors

- Do not add `eslint-disable` comments without a paired explanation comment.
- Do not add `@ts-ignore` or `@ts-expect-error`. Fix the type issue instead.
- Do not add `any` types. Use `unknown` and narrow with type guards.

### No Dead Code

- Remove unused imports, variables, functions, and files.
- Do not comment out code and commit it. Use Git history instead.

### No Secrets

- Never commit `.env`, `.env.local`, credentials, API keys, or tokens.
- `.env.example` is the only env file that should be tracked.

### No Large Files

- `.pnpm-store/`, `node_modules/`, `.next/`, and build artifacts must never be committed.
- These are in `.gitignore`. If git tries to track them, something is wrong.

### Dependency Hygiene

- Use `pnpm` exclusively. Do not use npm or yarn.
- Do not add dependencies without a clear need.
- Pin major versions in `package.json`. Use `^` for minor/patch.

---

## File Conventions & Component Checklists

### Naming

| Type       | Convention                           | Example                          |
| ---------- | ------------------------------------ | -------------------------------- |
| Pages      | `page.tsx` in route folder           | `src/app/dashboard/page.tsx`     |
| API routes | `route.ts` in API folder             | `src/app/api/health/route.ts`    |
| Components | PascalCase `.tsx`                    | `ProShell.tsx`, `Button.tsx`     |
| Utilities  | camelCase `.ts`                      | `utils.ts`, `logger.ts`          |
| Types      | PascalCase interface, camelCase file | `module.ts` → `Module` interface |
| Modules    | lowercase folder name                | `src/modules/terminal/`          |

### New Component Checklist (`src/components/ui/`)

1. Use `forwardRef` for elements that accept refs.
2. Accept a `className` prop and merge with `cn()`.
3. Use semantic theme tokens — **never hardcode colors** (e.g. `bg-slate-900`).
4. Export the component and its props type.
5. Ensure minimum 44px touch target (`min-h-[44px]`).

### New Module Checklist (`src/modules/<name>/`)

1. Create `module.ts` with the `Module` interface.
2. Create UI in `ui/` subfolder.
3. Register the widget in `src/components/modules/ModuleWidgetRegistry.tsx`.
4. Add the nav entry in `src/components/layout/navigation.ts` `navGroups`.
5. Create the page route in `src/app/<name>/page.tsx` wrapped in `<ProShell>`.
6. Run `pnpm check` to verify.

### New API Route Checklist

1. Wrap handler body in try/catch.
2. Use `createLogger('api:<name>')`.
3. Return `{ error: "message" }` on failures with proper HTTP status.
4. Add `export const dynamic = 'force-dynamic'` if accessing DB or runtime state.
5. Validate input with Zod if accepting a request body.
6. **Security**: Ensure all routes require authentication via `getSession()`.

---

## Testing Guidelines

Tests use **Vitest** for unit/integration and **Playwright** for E2E.

- **Unit Tests**: Place tests next to the file: `file.test.ts` or `ui/Component.test.tsx`.
- **Mocking**: Use `vi.mock()` for dependency injection.
- **Coverage**: Aim for high coverage on core utility logic and API handlers.

---

## Security Rules

- **Default Authentication**: All routes are protected by default via `src/proxy.ts`.
- **WebSocket Security**: Connections **must** be authenticated using the session cookie.
- **Manual Verification**: Proactively verify session existence (`getSession()`) in sensitive API handlers.
- **Input Validation**: Always validate user input with Zod before processing.

---

## Architecture Decisions

- **Single SSE connection**: `MetricsProvider` creates one `EventSource`. Never create instances in widgets.
- **Global command search**: Accessible via shortcut for quick navigation across modules and actions.
- **CSS variable theming**: All colors flow through variables defined in `src/app/globals.css`.
- **Error boundaries**: `ModuleWidgetRegistry` wraps each widget automatically.
- **Structured logging**: Use `createLogger()` from `src/lib/logger.ts`. Never use `console.log`.
- **Runtime Diagnostics**: Centralized system health snapshots and request instrumentation via `src/lib/runtime-diagnostics.ts` and `src/lib/server-request-diagnostics.ts`.

---

## Environment Variables

Required at runtime (set in `.env.local` or `/etc/servermon/env`):

| Variable                              | Required         | Description                                                                               |
| ------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------- |
| `MONGO_URI`                           | Yes              | MongoDB connection string                                                                 |
| `JWT_SECRET`                          | Yes              | Secret for signing session JWTs                                                           |
| `PORT`                                | No               | App port (default: 8912)                                                                  |
| `NODE_ENV`                            | No               | `development` or `production`                                                             |
| `LOG_LEVEL`                           | No               | `debug`, `info`, `warn`, `error`                                                          |
| `SERVERMON_SLOW_REQUEST_MS`           | No               | Threshold for slow request logging (default: 2000)                                        |
| `SERVERMON_REPO_DIR`                  | No               | Path to ServerMon repo (default: /opt/servermon/repo)                                     |
| `SERVERMON_NETWORK_MOCK`              | No               | Set to `1` to mock network speedtests                                                     |
| `SERVERMON_DOCKER_MOCK`               | No               | Set to `1` to mock Docker operations                                                      |
| `SERVERMON_DATABASES_ROOT`            | No               | Host data root for Databases module instances                                             |
| `SERVERMON_DATABASE_KEY`              | Managed DB hosts | Host-specific credential key in 64 hex characters                                         |
| `SERVERMON_DATABASE_BACKUP_ROOT`      | DB recovery      | Existing mounted backup directory outside database storage                                |
| `SERVERMON_DATABASE_BACKUP_KEY`       | DB recovery      | Independent backup encryption key in 64 hex characters                                    |
| `SERVERMON_DATABASE_ACCESS`           | No               | Optional database scope allowlist for active admins                                       |
| `SERVERMON_DB_GATEWAY_BIND`           | No               | Explicit TCP interface for hub endpoints. See [tunnel settings](docs/database-gateway.md) |
| `SERVERMON_WAHA_ROOT`                 | No               | Host data root for WAHA instance session stores (default: /var/lib/servermon/waha)        |
| `SERVERMON_WAHA_MOCK`                 | No               | Set to `1` to mock the WAHA API                                                           |
| `SERVERMON_APPS_ROOT`                 | No               | Host data root for Apps module releases                                                   |
| `SERVERMON_UPDATES_MOCK`              | No               | Set to `1` to mock system updates                                                         |
| `SERVERMON_AUTO_UPDATE_CONFIG`        | No               | Path to auto-update config JSON                                                           |
| `FLEET_HUB_PUBLIC_URL`                | No               | Public URL for the Fleet Hub                                                              |
| `FLEET_LOG_RETENTION_DAYS`            | No               | Retention (days) for fleet log events (default: 30)                                       |
| `FLEET_METRICS_SAMPLE_RETENTION_DAYS` | No               | Retention (days) for heartbeat metrics samples (default: 14)                              |
| `AI_RUNNER_MAX_CONCURRENT_RUNS`       | No               | Max concurrent AI Runner runs (default: 3, max: 8)                                        |
| `SERVERMON_INSTALL_MODE`              | No               | `hub` or `agent` installation mode                                                        |
| `SERVERMON_BRANDING_MOCK`             | No               | Set to `1` to return default branding without MongoDB                                     |
| `SERVERMON_CHROMIUM_PATH`             | No               | Path to Chromium or Chrome executable for the Browser module                              |
| `SERVERMON_BROWSER_USER`              | No               | Unprivileged Linux user for Browser module sessions when root (default: `nobody`)         |
| `SERVERMON_FIREWALL_MOCK`             | No               | Set to `1` to mock Firewall posture data                                                  |
| `SERVERMON_SKIP_STARTUP_JOBS`         | No               | Set to `1` to skip background startup jobs                                                |
| `SERVERMON_OLLAMA_MANAGE`             | No               | Set to `1` to enable managed Ollama installation and controls                             |
| `SERVERMON_OLLAMA_VERSION`            | No               | Pinned Ollama release version (`major.minor.patch`) for managed installs                  |
| `SERVERMON_OLLAMA_SHA256`             | No               | Lowercase SHA-256 checksum for the managed Ollama archive                                 |
| `SERVERMON_OLLAMA_PORTS`              | No               | Comma-separated allowed local Ollama ports (default: `11434`)                             |
| `SERVERMON_LLM_PUBLIC_URL`            | No               | Public gateway origin advertised in LLM endpoint setup                                    |
| `SERVERMON_LLM_TRUST_PROXY`           | No               | Set to `1` to trust `x-real-ip` for LLM endpoint IP allowlists                            |
| `SERVERMON_LLM_USERS`                 | No               | Comma-separated user IDs granted LLM endpoint inference access                            |
| `SERVERMON_LLM_OPERATORS`             | No               | Comma-separated user IDs granted direct LLM inference and model actions                   |
| `SERVERMON_ORCA_DISABLED`             | No               | Set to `1` to disable the Orca page, API, Fleet publishing, and setup                     |

---

## Commit Standards

- Run `pnpm check` before committing.
- Write imperative commit messages: "Add health endpoint" not "Added health endpoint".
- Group related changes in one commit.

---

# Workspace Index

Concise map of major directories, commands, and key files. Update this section whenever files/directories are added or removed.

## Core Commands

- `pnpm dev` — run dev server via `src/server.ts`
- `pnpm build` — Next.js production build (`NODE_OPTIONS` enabled)
- `pnpm start` — run production server
- `pnpm apps:worker` — run the separately supervised Apps deployment worker
- `pnpm scripts:worker` — run the separately supervised Script Runner and Python Environments worker
- `pnpm lint` — ESLint over `src/`
- `pnpm lint:fix` — ESLint fix over `src/`
- `pnpm typecheck` — `tsc --noEmit` (`NODE_OPTIONS` enabled)
- `pnpm clean` — Remove `.next` and `tsconfig.tsbuildinfo`
- `pnpm cli:build` — build the shipped CLI bundle and checksum under `public/cli/`
- `pnpm check:release-contract` — validate required release artifact contracts
- `pnpm release` — create and tag a new SemVer release (patch, minor, major)
- `pnpm test` — Vitest unit/integration
- `pnpm test:watch` — Vitest watch mode
- `pnpm test:ui` — Vitest UI mode
- `pnpm test:coverage` — Vitest coverage
- `pnpm test:e2e` — Playwright end-to-end
- `pnpm postinstall` — copy `pdfjs-dist` worker asset into `public/` via `scripts/copy-pdf-worker.ts`
- `pnpm format` — Prettier write
- `pnpm format:check` — Prettier check
- `pnpm check` — release contract + lint + typecheck + build + test

## Top-level Layout

- `src/` — application source (see sub-index below)
- `e2e/` — Playwright end-to-end specs. `e2e/fixtures.ts` gives the Apps, AI Runner, Hardware, Services, and LLM navigation specs a test session and mock APIs on a dedicated loopback server. The live LLM smoke test is opt-in (see `docs/llm.md`).
- `scripts/` — CLI helper scripts (installers, updates, macOS launchd, releases)
- `scripts/servermon`, `src/cli/` — ServerMon CLI, named client contexts, command output (`src/cli/terminal.ts` human-readable renderers and escaping), `servermon updates`, and `update-self` verified in-place upgrades
- `src/cli/servermon-updates.ts`, `src/lib/cli/servermon-updates.ts` — CLI client and server adapter for local ServerMon app/agent updates and daily schedules
- `src/cli/interactive-terminal.ts`, `src/app/api/cli/v1/terminal/`, `src/lib/cli/terminal-{auth,protocol,server}.ts`, `src/models/CliTerminalTicket.ts` — single-use tickets and interactive CLI shells for the app and Fleet. `src/lib/terminal-pty.ts` shares shell settings and environment filtering. Run `CLI_TERMINAL_DOCKER=1 pnpm exec vitest run src/cli/terminal.integration.test.ts` after building the CLI for a real PTY and MongoDB check.
- `src/cli/tui/` — interactive Ink dashboard for authorized instance, fleet, Script Runner, AI Runner and database reads (`cli-modules.ts` unwraps shared CommonJS CLI helpers and status/language labels for ESM)
- `public/` — static assets, including the committed CLI bundle and installer served by the app (`public/cli/`)

### CLI token permissions (mandatory)

`CLI_PERMISSIONS` in `src/lib/cli/token-settings.ts` is a closed set of exactly three independent
permissions. Assign each new operation one existing permission according to what it does.

- **Read** (`read`) inspects state and lists resources.
- **Write** (`write`) changes stored configuration and metadata.
- **Execute** (`execute`) runs or controls host work, including interactive shells on the app and Fleet.

Never introduce a feature-specific token scope, alias, extra grant, or approval checkbox.
Apply the same permission at every stage, including HTTP authorization, ticket redemption and
live socket checks. For example, `servermon terminal` with or without `--node` requires Execute
alone. Existing Execute tokens must work without reissuing them. Read and Write cannot authorize a shell.

Keep token validation, storage, discovery, settings, browser/device approval, CLI help and docs
consistent with the three scopes. Preserve the exact RWX contract assertion in
`src/app/api/cli/v1/cli.test.ts`. Never expand or weaken it to accommodate a feature.

### CLI release rule (mandatory)

The agent making a change that affects the shipped CLI must build, commit, push, and verify
the matching bundle as part of that work. This includes changes to shared imports, dependencies,
and build settings that alter the bundle. Do not wait for a separate request to include the
artifacts. If unsure whether the bundle changed, run `pnpm check:release-contract`.

1. Bump `version` in `package.json` and `CLI_CLIENT_VERSION` in `src/lib/cli/contract.ts` to the
   same SemVer, higher than the published version and existing release tags. Never overwrite
   a published version. `servermon update-self` only installs a higher version.
2. Run `pnpm cli:build` after the final source changes. Stage `public/cli/servermon-<version>.mjs`,
   its `.mjs.sha256` file, and the old artifacts removed by the build. Check the staged diff
   and run `pnpm check:release-contract` before committing.
3. Commit the source, version bumps, bundle, and checksum together. Push that commit to the
   target branch. Never push the source alone or leave the rebuild to the user or CI.
4. Fetch the target branch and verify that the pushed commit contains both files. Compute
   SHA-256 from the remote commit's bundle and compare it with the checksum in that commit.
   Report the version and commit. If the push or verification is blocked, report the blocker
   and mark the release incomplete.

The release contract checks that the bundle matches the sources and rejects changed bundle bytes
without a higher version. Locally it compares with `HEAD` by default. For already committed
changes, set `SERVERMON_CLI_BASE_REF` to the previous published revision. CI supplies the
pull request base or previous pushed commit. After deployment, verify the version and checksum
at `/api/cli/install-info`, then check an older client with `servermon update-self --check`.

**CLI Rich UX & Fuzzy Suggestion Rule (mandatory):** Having a rich, forgiving CLI is a core requirement. Every CLI error path for unknown or mistyped commands, nested subcommands, resources, actions, or flags **must** surface up to 2–3 fuzzy-matched suggestions (`Try: servermon ...` in human mode and `error.fields` in JSON mode) via the shared engine in `src/lib/cli/fuzzy.ts` and `src/lib/cli/contract.ts` (`getCliCommandSuggestions`, `getCliResourceSuggestions`, `getCliActionSuggestions`, `assertCliResource`). Do not duplicate ad-hoc edit-distance logic or emit bare `"Unknown ..."` errors without fuzzy matching. Whenever adding or changing CLI commands, subcommands, resources, actions, or options:

1. Update `CLI_STATIC_COMMANDS` in `src/lib/cli/contract.ts` (including natural aliases/misconceptions in `terms`).
2. Update `commandTree` and `knownCliOptions` in `src/cli/arguments.ts`.
3. Validate resources/actions before option checks or unnecessary network/credential calls so cross-command mistakes (e.g. `servermon update start -y` or `servermon describe ai`) still return accurate fuzzy suggestions.
4. Add regression tests in `src/cli/main.test.ts` (and `src/lib/cli/fuzzy.test.ts` if scoring changes), and follow the **CLI release rule** above.

- `docs/` — plans and reference docs (`docs/FUTURE_PLANS.md` is the prioritized
  improvement roadmap; `docs/cli.md` covers CLI usage and setup; `docs/browser-module.md` covers Browser module host requirements; superpowers plans/specs live under `docs/superpowers/`)
- `module_ideas/` — product specs per module (e.g. `fleet_management.md`)
- `prompts/`, `manual_prompts/`, `issues_to_look/` — autonomous run prompts, prompt observability metadata (`prompts/prompts_metadata.json`), manual prompts, and investigation notes
- `CLAUDE.md`, `README.md`, `PRD.md`, `DEPLOY.md`, `AGENTS.md`, `GO_LIVE.md` — project docs
- `Release Artifacts` — prebuilt hub and agent tarballs (see `DEPLOY.md`)

## `src/` Layout

- `src/app/` — Next.js App Router pages + `api/` route handlers (dashboard, settings, fleet, ai-agents, ai-runner, apps, browser, certificates, cli, crons, databases, disk, docker, endpoints, env-vars, file-browser, firewall, guide, hardware, llm, logs, memory, network, nginx, orca, ports, processes, python-environments, scripts, self-service, services, terminal, updates, users, waha, security/system health, etc.)
- `src/app/login/` — sign-in and two-factor forms, interactive robot and local-time day/night landscapes (`LoginScene.tsx`, `login.module.css`, `*.webp`)
- `src/app/api/modules/` — feature-specific API routes (ai-runner, ai-agents, apps, browser, certificates, crons, databases, disk, docker, endpoints, env-vars, file-browser, firewall, hardware, llm, memory, network, nginx, orca, ports, processes, python-environments, script-runner, security, self-service, services, updates, users, waha)
- `src/app/api/auth/` — authentication handlers (login, logout, me, verify, passkey registration/auth; `passkey/register/verify` and `passkey/login/verify` validate `@simplewebauthn/server` payloads with Zod `z.looseObject`)
- `src/app/api/cli/v1/`, `src/lib/cli/` — versioned, bearer-authenticated CLI routes, capability schemas with the published RWX permission contract, scoped operations, and shared CLI fuzzy-matching suggestions (`src/lib/cli/fuzzy.ts`)
- `src/app/api/cli/bundle/`, `src/app/api/cli/install-info/`, `src/lib/cli/release.ts`, `scripts/build-cli.ts` — CLI release artifacts served by the app: bundle redirect, machine-readable install metadata with checksums, and the esbuild bundle build
- `src/app/cli/link/`, `src/app/cli/device/`, `src/app/api/cli/v1/device/`, `src/app/api/settings/cli-device/`, `src/lib/cli/device-login.ts`, `src/models/CliDeviceLogin.ts` — browser loopback approval (`/cli/link`) and cross-machine device-code approval (`/cli/device`) for `servermon auth login --browser` / `--device`
- `src/app/api/settings/cli-tokens/`, `src/components/settings/CliTokenSettings.tsx`, `src/components/settings/CliApprovalControls.tsx`, `src/models/CliToken.ts` — administrator token management and digest storage
- `src/app/api/analytics/` — internal usage analytics and recent event history
- `src/app/api/system/` — system-level actions (diagnostics, reboot, update history)
- `src/app/api/setup/` — initial platform setup and completion handlers
- `src/app/api/health/` — core health and lightweight ping endpoints
- `src/app/api/metrics/` — real-time system metrics SSE streams
- `src/app/api/terminal/` — host terminal session and command management
- `src/components/` — shared UI (including `auth/`, `layout/`, `modules/`, `operations/`, `providers/`, `settings/`, `ui/`)
- `src/components/operations/` — shared operation log dialog, viewer, copy and search controls, and tail viewport behavior
- `src/lib/` — utilities, domain logic, fleet libraries, AI orchestration, and core context providers (`ThemeContext.tsx`, `BrandContext.tsx`, `MetricsContext.tsx`)
- `src/lib/db.ts` — MongoDB connection management and lifecycle hooks
- `src/lib/logger.ts` — structured logging utility with environment-aware levels
- `src/lib/runtime-diagnostics.ts`, `src/lib/server-request-diagnostics.ts` — system health snapshots and Next.js request instrumentation
- `src/lib/runtime-launch-context.ts` — platform and environment detection during server startup
- `src/lib/fetch-utils.ts` — resilient server/client fetch helpers for request timeouts, GET/HEAD/OPTIONS retries, and safe JSON parsing
- `src/lib/polling/` — visibility-aware shared client polling hooks (`useSharedPollingQuery.ts`, `useSharedJsonPollingQuery.ts`)
- `src/lib/session.ts`, `src/lib/session-core.ts`, `src/lib/auth-routes.ts` — JWT session management, cookie handling, and auth guard logic
- `src/lib/themes.ts` — System-wide theme definitions and color palette logic
- `src/lib/crons/service.ts` — internal job scheduling and management
- `src/lib/modules/` — singleton module registry, lifecycle loader, and system event bus (`ModuleRegistry.ts`, `ModuleLoader.ts`, `EventBus.ts`) used by `src/app/api/modules/route.ts`
- `src/lib/ai-agents/` — agent adapters (Claude Code, Codex, Gemini CLI) and session monitoring
- `src/lib/ai-runner/` — automated task supervisor, watchdog, and worker orchestration
- `src/lib/ai-runner/run-as-user.ts` — Run as user isolation and sudo-based execution logic
- `src/lib/ai-runner/git-worktree.ts` — Ephemeral git worktree parallelism for safe concurrent repository executions
- `src/lib/ai-runner/shared.ts` — profile mapping, template validation, and output buffering
- `src/lib/endpoints/` — executors for custom API logic (scripts, webhooks, logic handlers)
- `src/lib/certificates/`, `src/lib/ports/`, `src/lib/memory/`, `src/lib/security/` — service-layer logic for certificates, ports, memory monitoring, and security management
- `src/models/` — Mongoose schemas
- `src/modules/` — feature modules (terminal, processes, logs, metrics, fleet, ai-agents, ai-runner, apps, browser, certificates, crons, databases, disk, firewall, health, llm, nginx, network, hardware, orca, python-environments, script-runner, self-service, endpoints, users, services, security, ports, memory, waha, guide, etc.)
- `src/modules/orca/ui/Fields.tsx`, `src/modules/orca/ui/OrcaServiceActivity.tsx` — shared definition list and service activity panel for Orca page details
- `src/modules/apps/ui/components/AppsOperationLogsDialog.tsx` — expanded live and historical Apps operation log viewer
- `src/models/NetworkSpeedtestResult.ts`, `src/models/NetworkSpeedtestSettings.ts`, `src/models/NetworkAlert.ts`, `src/models/NetworkStatAggregate.ts` — persisted Network module data
- `src/models/CustomEndpoint.ts`, `src/models/EndpointExecutionLog.ts` — persisted endpoint configuration and execution history
- `src/lib/env-vars/` — stateless host environment variable helpers for OS target detection, shell env parsing, user-scope add/delete, and system-scope instructions
- `src/lib/apps/` — managed app deployment helpers for persistent release paths, systemd/Nginx rendering, health checks, runtime/log inspection, operation history, rollback, and Apps service DTOs
- `src/lib/databases/` — Docker-only database templates, managed data path helpers, connection string generation, runtime actions, and explorer sidecar orchestration for MongoDB, PostgreSQL, and MySQL
- `src/lib/docker/` — Docker CLI-backed container, image, network, volume, event, and alert aggregation service with mock-mode support
- `src/lib/network/speedtest.ts`, `src/lib/network/speedtest-scheduler.ts` — speedtest CLI normalization, history persistence, fixed-interval scheduling, and startup scheduler
- `src/server.ts` — custom Next.js server entry (Socket.IO bridge)
- `src/proxy.ts`, `src/proxy.test.ts` — reverse proxy helper + tests
- `src/test/` — shared test setup
- `src/types/` — ambient TypeScript types
- `src/workers/` — standalone background worker entrypoints (`apps-worker.ts`, `script-runner-worker.ts`)

### Fleet Management

- `src/models/` — fleet Mongoose models: Node, FrpServerState, FleetLogEvent, ConfigRevision, PublicRoute, NginxState, AgentUpdateJob, BackupJob, ResourcePolicy, AccessPolicy, RouteTemplate, DiagnosticRun, ImportedConfig, AlertChannel, AlertSubscription, FleetCommandSecret
- `src/lib/fleet/` — pure libraries: enums, status, pairing, toml, toml-parse, nginx, binary, frpProcess, nginxProcess, heartbeat, audit, revisions, templates, install-script, preflight, preflightExecutors, diagnostics, firewall, dns, acme, resourceGuards, resourceGuardMiddleware, access, rbac, import, backup, frpOrchestrator, nginxOrchestrator, applyEngine, orchestrators, reconcile, publicRouteLifecycle, publicRouteProxy, resolveAgentEndpoint, agentClient, agentPtyBridge, tty-bridge, hubAuth, hubTtyBridge, fleetTtyNamespace, eventBus, docsMarkdown, alerts, alertSubscriber, routeSuggestions, servermonBridge, servermonStatus, servermonInstall, servermonAgentCommands, agentUpdateCommand, commandSecrets, domain
- `src/app/api/fleet/` — fleet HTTP routes: nodes (+ `[id]/diagnose`, `/heartbeat`, `/maintenance`, `/pair`, `/reconcile`, `/rotate-token`, `/route-suggestions`, `/servermon` incl. install/recheck/restart, `/updates`, `by-slug/[slug]`), server (+ `/preflight`, `/restart`), routes (+ `[id]/diagnose`), nginx (+ `/import`, `/reload`, `/test`), templates, access-policies, resource-policies, logs, revisions (incl. `[id]/apply` + `[id]/rollback`), backups (incl. `[id]/restore`), emergency, install (incl. `/script`), import, endpoint-exec, public (incl. `/install-script`, `/servermon-bridge`), stream, updates (+ `[id]`), alerts/channels (+ `[id]`), alerts/subscriptions (+ `[id]`), alerts/test
- `src/app/fleet/` — fleet UI pages: dashboard, node detail `[slug]`, onboarding, setup, routes (incl. `[id]` detail), logs, server, nginx, updates, backups, diagnostics, templates, policies, emergency, import, endpoint-runner, alerts
- `src/modules/fleet/` — module definition + UI components (`ui/dashboard/`, `ui/onboarding/`, `ui/details/`, `ui/operations/`); `ui/details/` houses `NodeStatusPanel` (with extracted `AgentUpdateLogsPanel.tsx` and `NodeRebootBanner.tsx`), `NodeServerMonPanel` (install/update logs, with extracted `ServerMonInstallForm.tsx` and `ServerMonInstallLogsPanel.tsx`), and `ProxyRuleTable.tsx` with extracted `ProxyRuleRow.tsx` and `ProxySuggestionsPanel.tsx`; `ui/details/exposeService/` houses the 6-step Expose Remote Service wizard (`ExposeServiceWizard`, `StepIdentity`, `StepTarget`, `StepAccess`, `StepPreview`, `StepDns`, `StepCreate`, `schema.ts`, `index.ts` barrel); `ui/details/terminal/` houses node-specific terminal; `ui/operations/rotate/` holds `RotateTokenFlow` and `RotateAllTokensFlow` for `EmergencyControls`; `ui/operations/AlertChannelManager.tsx` manages alerts with `AlertChannelForm.tsx` and `AlertSubscriptionsCard.tsx`
- `src/modules/fleet/ui/operations/ResourceGuardSettings.tsx` — resource policy settings used by the Fleet policies page, with responsive policy cards and colocated tests
- `src/modules/fleet/ui/operations/IngressStepIndicator.tsx` — step progress presentation for the Fleet ingress setup wizard.
- `module_ideas/fleet_management.md` — full product spec (phases 1-5)

### Disk Module

- `src/app/api/modules/disk/` — disk routes for hardware health, settings, and the capacity explorer; `health/cache.ts` centralizes short-lived health result caching
- `src/models/DiskSettings.ts` — persisted Disk module settings
- `src/modules/disk/` — disk module definition, page, widget, settings modal, hardware health panel, and focused UI components including the Capacity Analysis explorer (`ui/components/CapacityAnalysis.tsx` with extracted `ui/components/CapacityBody.tsx`)
- `src/modules/disk/lib/` and `src/app/api/modules/disk/explorer/` — per-directory `gdu` scans (auto-downloaded with checksum verification when missing), paged directory listings, and confirmed administrator cleanup inside configured directories
- `src/app/disk/` — Disk module page route and route-level tests

### Hardware Module

- `src/app/api/modules/hardware/` — hardware health snapshots and system specification routes
- `src/lib/hardware/` — Hardware detection service with OS-specific fallbacks and mock support
- `src/modules/hardware/` — Hardware module definition, types, widget UI, and tabbed system specifications. `ui/HardwareInventory.tsx` renders memory, storage, GPU and USB details. `e2e/hardware.spec.ts` covers navigation, error recovery and responsive layouts.

### File Browser Module

- `src/modules/file-browser/ui/components/FileBrowserActionModals.tsx` — local input and confirmation dialogs for file actions.

- `src/app/api/modules/file-browser/` — file listing, file read/write, uploads, Git status/history, and settings routes with route-level tests
- `src/app/file-browser/` — File Browser page route and route-level tests
- `src/modules/file-browser/lib/` — host filesystem helpers, path safety, and File Browser data shaping with colocated Vitest coverage
- `src/modules/file-browser/ui/FileBrowserHeaderShortcuts.tsx` — header shortcuts and shared settings fetch helpers.
- `src/modules/file-browser/ui/` — File Browser page shell, settings modal, and focused UI components including breadcrumbs, entry list/actions, tree panel, preview, panel resize handle (`FileBrowserResizeHandle.tsx`), status bars, Git bar (`FileBrowserGitBar.tsx`, `GitBranchSwitcher.tsx`, `GitStatusSection.tsx`), and editor/history modals (`GitHistoryModal.tsx`, `GitCommitList.tsx`, `GitCommitDiffPanel.tsx`)

### Nginx Module

- `src/app/api/modules/nginx/` — Nginx routes for service status, config test/reload, DNS checks, and virtual host list/detail/create/update/delete flows
- `src/lib/nginx/` — Nginx service helpers, virtual host discovery, parser, DNS checks, and managed-config renderer with colocated Vitest coverage
- `src/modules/nginx/` — Nginx module definition, shared types, dashboard/widget UI, and host creation wizard with colocated UI tests

### Network Module

- `src/app/api/modules/network/` — API routes for speedtest results, settings, and historical metrics
- `src/lib/network/` — speedtest CLI normalization, history persistence, fixed-interval scheduling, and startup scheduler
- `src/models/NetworkSpeedtestResult.ts`, `src/models/NetworkSpeedtestSettings.ts`, `src/models/NetworkAlert.ts`, `src/models/NetworkStatAggregate.ts` — persisted Network module data
- `src/modules/network/` — Network module definition, dashboard widget, page route, and history charts with Vitest coverage

### Terminal & Processes

- `src/models/` — Terminal & Processes models: TerminalHistory, TerminalSession, TerminalSettings, SavedCommand, DockerAlert, DockerStatAggregate
- `src/app/api/modules/processes/`, `src/app/api/terminal/`, `src/app/api/modules/docker/` — API handlers for OS processes, host terminal sessions, and Docker container management
- `src/app/api/terminal/commands/route.ts` and `route.test.ts` — saved-command CRUD, Zod input validation, and route regression coverage
- `src/modules/terminal/ui/SavedCommandsModal.tsx` and `ui/components/SavedCommand{List,Form}.tsx` — saved-command modal, list, and create/edit form
- `src/lib/docker/` — Docker service layer for container snapshots/actions, image/network/volume discovery, lifecycle events, persisted alerts, and daily stats aggregation
- `src/modules/processes/`, `src/modules/terminal/`, `src/modules/docker/` — UI modules for process monitoring, web terminal, and Docker management; uses extracted component pattern (e.g., `ProcessList.tsx`, `ProcessListChrome.tsx`, `ContainerTable.tsx`)

### Self-Service & Custom Endpoints

- `src/modules/self-service/`, `src/app/api/modules/self-service/` — Browse and install services/tools with fully managed provisioning (Nginx, SSL, systemd); logic in `engine/`, definitions in `templates/`
- `src/modules/endpoints/`, `src/app/api/modules/endpoints/`, `src/app/api/endpoints/[slug]/` — Define, manage, and execute custom API endpoints with script handlers and webhook proxying
- `src/lib/endpoints/` — Logic executors (script, logic, webhook) and token service for custom endpoints

### Apps

- `src/modules/apps/` — Linux-first managed app deployment module with Apps UI/widget registration and compatibility views over durable queued operations
- `src/modules/apps/ui/components/AppsDeploymentHistory.tsx` — release history and inline deployment output in the app workspace
- `src/modules/apps/ui/components/AppCard.tsx` — app cards and live auto-update countdown; `AppsPage.auto-update.test.tsx` covers countdown behavior
- `src/lib/apps/` — Apps deployment helpers for release paths, env masking, systemd/Nginx rendering, operation enqueue/readiness, lease fencing, expired-operation recovery, and the worker runner
- `src/lib/apps/worker/`, `src/workers/apps-worker.ts` — separately supervised Apps host-mutation consumer; renews fenced operation leases, drains on shutdown, and must be healthy before new mutations are accepted
- `src/lib/apps/auto-update.ts`, `src/lib/apps/auto-update-scheduler.ts` — Git-based auto-update logic and background polling scheduler for managed apps
- `src/modules/apps/ui/components/AutoUpdateStatus.tsx` — visible automatic-update state, attempt/check/deploy timestamps, and worker/scheduler health
- `docs/apps-auto-update.md` — automatic update behavior, status meanings, troubleshooting, and rollout verification
- `src/models/ManagedApp.ts`, `src/models/AppOperation.ts`, `src/models/AppOperationEvent.ts`, `src/models/AppRelease.ts`, `src/models/AppsSettings.ts`, `src/models/AppsWorkerHeartbeat.ts` — persisted app state, durable operation ownership/events, release history/retention settings, and worker readiness
- `src/app/api/modules/apps/` — authenticated Apps routes; asynchronous deploy/update/rollback/delete mutations return `503` without creating an operation when the worker heartbeat is unavailable
- `src/app/apps/` — Apps module page route wrapped in `ProShell`

### Databases

- [Deployment and migration guide](docs/databases.md) with [hub networking](docs/database-gateway.md), [recovery](docs/database-recovery.md) and [isolated Explorer](docs/database-explorer.md)
- `src/modules/databases/` and `src/app/databases/` — local and Fleet database management, health, users, recovery and hub endpoints
- `src/cli/databases.ts`, `src/lib/cli/database-contract.ts` and `src/lib/cli/databases.ts` — CLI commands, schemas and authenticated database dispatch
- Fleet database-hosting enrollment supports CLI `--wait` with Read and Execute permissions; timeout and recovery guidance is in [the CLI guide](docs/cli.md#enroll-and-deploy).
- `src/lib/databases/hosting.ts`, `managedTunnel.ts`, `managedClient.ts` and `src/lib/fleet/databaseHostingAgent.ts` — Fleet enrollment, tunnel credentials and agent setup
- `src/modules/databases/storage.ts` — shared validation for per-instance storage selection
- `src/lib/databases/management.ts`, `auth.ts` and `access.ts` — active admin checks, optional per-admin scopes, recent authentication and command dispatch
- `src/lib/databases/jobs.ts`, `runtime.ts`, `engine*.ts` and `backup*.ts` — leased jobs, owned private Docker instances, verified native TLS and encrypted recovery
- `src/lib/databases/hubInventory.ts` and `src/modules/databases/ui/inventory.ts` — peer-specific endpoint status and host-scoped database inventory
- `src/modules/databases/ui/DatabaseNetwork.tsx` — hub publication, private connection instructions and TLS maintenance
- `src/modules/databases/ui/DatabaseOperationStatus.tsx` and `DatabaseDetailsPanel.tsx` — operation status/health display and expanded connection, explorer, and activity panel extracted from `DatabaseDeploymentCard.tsx`
- `src/lib/databases/discovery.ts`, `src/modules/databases/connections.ts` and `ui/EndpointConnections.tsx` — DNS SRV verification, Cloudflare record lifecycle and public client profiles
- `src/lib/databases/setup.ts` — hub-side coordination for deployment, initial backup and optional publication at creation
- `src/lib/databases/gateway*.ts` — per-database TCP listeners with optional hub UFW rules, DNS and CIDR policy and outbound mTLS connections from paired nodes
- `src/models/ManagedDatabase.ts` — host-local metadata, sealed credentials, jobs, observed state and legacy read-only records
- `src/app/api/modules/databases/` — management API, read-only Fleet previews and isolated local Explorer

### WAHA Instances

- `src/modules/waha/`, `src/app/waha/` — WAHA (WhatsApp HTTP API) instance management: registry
  (connect existing or guided Docker deploy), session management with QR pairing, health and
  container enrichment, and dashboard access via redirect/proxy
- `src/modules/waha/ui/components/CreateInstanceReviewStep.tsx`, `DeployProgressStep.tsx` — review
  summary and deployment progress steps extracted from `CreateInstanceWizard.tsx`
- `src/lib/waha/` — pure WAHA REST client (mockable via `SERVERMON_WAHA_MOCK`), docker
  enrichment, deploy orchestration, and registry service
- `src/models/WahaInstance.ts` — persisted instances with managed-deployment metadata
- `src/app/api/modules/waha/` — admin-guarded routes: instances CRUD/test/deploy, sessions +
  actions, dashboard redirect/proxy

### LLM

- `src/app/llm/`, `src/modules/llm/` — local model management, playground, endpoint setup, charts and dashboard/Fleet summary (`ui/Jobs.tsx` holds the extracted job history panel; `ui/EndpointKeys.tsx` and `ui/EndpointWizard.tsx` hold API key management and the create/edit/clone wizard extracted from `ui/Endpoints.tsx`; `ui/ModelCard.tsx` and `ui/ModelActionModal.tsx` hold the model card and action confirmation dialog extracted from `ui/Inventory.tsx`).
- `src/app/api/modules/llm/`, `src/lib/llm/` — session and live role checks, Mongo collections, monitoring, jobs, Ollama provider and signed Fleet bridge.
- `src/lib/llm/queue.ts` and `queue.test.ts` — instance and endpoint admission, concurrency limits, waiting priorities, and queue regression coverage.
- `src/app/api/llm/endpoints/[slug]/[...path]/` — bearer-only gateway for explicit inference routes.
- `docs/llm.md`, `docs/images/llm/`, `e2e/llm.spec.ts` — setup, operations, client examples and isolated browser smoke test.
- `docs/qwen-3.5-9b-setup.md` — Qwen 3.5 9B setup on a Fleet node with a local or hub-hosted API endpoint.

### Orca

- `src/modules/orca/`, `src/app/orca/` — workspace, setup, Fleet view and dashboard widget; `ui/OrcaNavigation.tsx` renders view tabs and refresh controls, `ui/OrcaBrowserAccess.tsx` presents browser pairing, `ui/OrcaPairedDevices.tsx` lists and revokes paired devices, and `ui/OrcaRuntimeHealth.tsx` shows and copies runtime diagnostics
- `src/app/api/modules/orca/`, `src/lib/orca/` — administrator API, runtime setup, gateway and Fleet integration
- `scripts/servermon-orca-control.sh`, `scripts/orca-service.sh`, `docs/orca.md` — host helpers and operating guide

### AI & Automation

- `src/modules/ai-agents/` — AI agent monitoring; `ui/AIAgentsPage.tsx` displays active sessions, tool catalog, and conversation history across multiple adapters (Claude Code, Codex, Gemini CLI, etc.); `ui/components/ToolModal.tsx` handles per-tool inspection, actions, console output, settings, and sessions
- `src/modules/ai-agents/ui/useAgentsSnapshot.ts` — shared page and widget snapshot polling, visibility handling, cancellation, and retry behavior; covered by `useAgentsSnapshot.test.ts`
- `src/modules/ai-runner/ui/components/RunTimingPanel.tsx` — run timing and state details.
- `src/modules/ai-runner/` — automated task orchestration; `ui/AIRunnerPage.tsx` and `ui/components/` (`AutoFlowView`, `HistoryView`, etc.) manage prompts, profiles (with run-as user support), workspaces, schedules, AutoFlows, logs, prompt templates, worker concurrency, import/export, and schedule visualization; uses supervisor/worker pattern for background execution
- AutoFlow uses `src/modules/ai-runner/ui/components/AutoFlowComposer.tsx` for prompt selection and step settings, `ui/autoflow.ts` for draft preparation, and `src/modules/ai-runner/promptTemplate.ts` for shared browser and API variable resolution.
- AI Runner mobile navigation, deep links, schedules, and settings views live in `src/modules/ai-runner/ui/useRunnerNavigation.ts`, `useRunnerMobile.ts`, `ui/components/RunnerMobileNavigation.tsx`, `RunnerMobileSchedules.tsx`, and `RunnerSettingsIndex.tsx`. Browser coverage lives in `e2e/ai-runner.spec.ts`.
- `src/models/AIRunnerPrompt.ts`, `src/models/AIRunnerPromptTemplate.ts`, `src/models/AIRunnerProfile.ts`, `src/models/AIRunnerWorkspace.ts`, `src/models/AIRunnerSchedule.ts`, `src/models/AIRunnerAutoflow.ts`, `src/models/AIRunnerJob.ts`, `src/models/AIRunnerRun.ts`, `src/models/AIRunnerSupervisorLease.ts`, `src/models/AIRunnerSettings.ts` — persisted AI Runner prompt library, templates, profiles (including `runAsUser` and `runAsUserAuthMode`), reusable workspaces, schedules, AutoFlows, durable job queue, run history, supervisor lease, and global settings
- `src/app/api/modules/ai-agents/` — AI Agent session monitoring, kill signals, and tool execution history
- `src/app/api/modules/ai-runner/` — AI Runner routes for prompts, prompt templates, prompt attachments, profiles (including validation, lock, and test actions), workspaces, schedules (including bulk update), AutoFlows (including start/cancel actions), runs, logs/stream, settings, bundle import/export, directories, and direct run dispatch
- `src/modules/env-vars/` — EnvVars module definition and UI for managing host-level environment variables (stateless, bypassing MongoDB)
- `src/cli/ai-runner.ts`, `src/lib/cli/ai-runner.ts`, `src/lib/cli/ai-runner-contract.ts`, `src/lib/cli/ai-runner-output.ts` — AI Runner CLI subcommands, action schemas, and output formatters
- `src/lib/ai-runner/logs.ts` and `logs.test.ts` — structured run-log parsing with runtime validation and focused coverage
- `docs/ai-runner-module.md` — technical architecture for automation runner

### Script Runner

- `src/lib/script-runner/` — shared run queue, saved-script creation/patching (`scripts.ts` and `scripts.test.ts`), Linux worker, interval and calendar scheduling, storage accounting, and log and history pruning
- `src/modules/script-runner/ui/RunList.tsx` — active and historical run list, pagination, and elapsed-time display
- `src/models/ScriptRunner.ts` — saved scripts with schedule state, run snapshots, variables, variable groups, and worker settings
- `src/app/scripts/`, `src/app/api/modules/script-runner/`, `src/modules/script-runner/`, and `src/workers/script-runner-worker.ts` — administrator-only script, schedule, run, variable, variable group, and settings endpoints, views, and worker entrypoint
- `src/lib/cli/script-runner.ts` — Script Runner worker and schedule status, saved-script start/delete, rerun, run output, metadata and schedule updates, and stop requests
- `src/lib/cli/apps.ts` — CLI app operations: deploy, rollback, and delete queuing with CLI audit identity, plus operation status reads
- `src/lib/cli/endpoints.ts` — CLI custom endpoint operations: create, update, enable/disable, duplicate, delete, and execution log reads
- `src/lib/cli/module-inventory.ts`, `src/lib/cli/host-inventory.ts` — scoped CLI reads for apps (with release history), endpoints, Python environments, disk, and processes

### Python Environments

- `src/modules/python-environments/` and `src/app/python-environments/` — inventory, dependency editor, revision activity, and module registration (`ui/EnvironmentDetails.tsx` holds the extracted overview, dependencies, activity, and delete confirmation panel)
- `src/lib/python-environments/` and `src/models/PythonEnvironment.ts` — host-scoped build state, interpreter discovery, revision promotion, rollback, and retention
- `src/app/api/modules/python-environments/` — authenticated environment operations under the Script Runner administrator guard
- `scripts/servermon-python-env-control.sh` and `scripts/servermon-python-env-build.py` — isolated Linux dependency builds and revision publication under the Script Runner worker

### Browser Module

- `src/modules/browser/` and `src/app/browser/` — temporary administrator-only host Chromium session UI and module registration
- `src/lib/browser/` — Chromium executable discovery and managed installation (`chromium.ts`), launch configuration (`runtime.ts`), unprivileged user launch via `runuser` (`root-launch.ts`), and session lifecycle management (`session-manager.ts`)
- `src/app/api/modules/browser/` and `docs/browser-module.md` — Browser session API routes and host Chromium/sandbox requirements

### Crons Module

- `src/lib/crons/service.ts`, `src/lib/crons/validation.ts` — cron discovery, schedule calculation, create/update/delete actions, manual run tracking, mock-mode support for tests and non-host environments, and shared Zod validation schemas (`isSafeCronRunId` included)
- `src/app/api/modules/crons/` — cron snapshot, create/update/delete, and per-job run routes with focused route coverage
- `src/modules/crons/` — Cron Jobs module definition, widget, page, type contracts, scheduling helpers, and extracted UI panels/forms under `ui/components/` (`CronViewTabs.tsx` handles view tab switching and keyboard navigation)

### Security & System Health

- `src/modules/health/` — Health Monitor module definition and dashboard widget for core CPU, memory, and disk utilization
- `src/modules/hardware/ui/HardwareInfo.tsx` — hardware overview card and row presentation components
- `src/modules/security/`, `src/lib/security/` — WebAuthn passkey management, security settings, and auth audit logs
- `src/modules/certificates/`, `src/lib/certificates/` — SSL/TLS certificate monitoring, expiry alerts, and PEM parsing
- `src/modules/ports/`, `src/lib/ports/` — Host port scanning, service detection, and open port monitoring (`ui/PortAvailabilityChecker.tsx`, `ui/ListeningPortsTable.tsx`, `ui/FirewallRulesCard.tsx`)
- `src/modules/memory/`, `src/lib/memory/` — Real-time memory pressure monitoring, swap usage, and OOM risk detection (`ui/MemoryPage.tsx`, `ui/MemoryStatusSummary.tsx`, `ui/MemoryBreakdownPanel.tsx`, `ui/MemoryTopProcessesTable.tsx`)
- `src/modules/guide/`, `src/modules/guide-registry.ts` — Interactive project walkthroughs and module documentation overlays

### System Services & Firewall

- `src/models/ServiceAlert.ts` — persisted system service alerts and threshold metadata
- `src/modules/services/`, `src/lib/services/` — System services module definition, UI, and service-layer logic for systemd service discovery, status monitoring, resource usage, and state control
- `src/modules/services/ui/useServicesSnapshot.ts` and `ui/components/ServicesViewTabs.tsx` — Services snapshot refresh state and navigation between services, resources, timers, and alerts
- `src/components/modules/Inventory.tsx` — responsive tables shared by Hardware and the Services timers and alerts panels. `e2e/services.spec.ts` covers responsive navigation, service actions, logs, and refresh recovery.
- `src/modules/firewall/`, `src/lib/firewall/` — Firewall module definition, UI, and service-layer logic for monitoring host firewall posture, default policies, and rule exposure
- `src/app/api/modules/services/`, `src/app/api/modules/firewall/` — API routes for host system services and firewall management

### Users, Security & Settings

- `src/models/` — Users & Settings models: User, BrandSettings, QuickAccessSettings, FileBrowserSettings, UpdateHistory, AnalyticsEvent
- `src/modules/users/` — Users & Permissions module definition and UI for managing system users, SSH access, sudo privileges, and ServerMon web access controls
- `src/lib/users/` — user management service and shared Zod validation for user queries and mutations
- `src/modules/updates/`, `src/lib/updates/`, `scripts/run-managed-update.sh` — System Updates module definition, UI (`ui/UpdateProgressPanel.tsx`, `ui/UpdateTrendsChart.tsx`), host-level update discovery, managed update wrapper (`run-managed-update.sh`), run ID validation (`run-id.ts`), scheduling, and package manager integration
- `src/components/settings/UpdateHistoryModal.tsx` — Settings update history list and detail polling, including request cancellation, response validation, and retry handling; colocated tests cover recovery and malformed responses
- `src/app/api/modules/users/`, `src/app/api/modules/updates/`, `src/app/api/settings/` — API routes for users, system updates, and global settings (branding, quick-access)
- `src/lib/passkey-utils.ts`, `src/lib/auth-utils.ts` — Utility functions for WebAuthn passkey registration/authentication and general JWT/session auth logic
- `src/lib/analytics.ts` — Internal analytics event tracking and persistence logic
