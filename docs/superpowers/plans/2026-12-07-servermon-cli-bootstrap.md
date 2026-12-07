# ServerMon CLI Bootstrap Implementation Plan

**Goal.** Ship a read-only CLI for inspecting ServerMon health, fleet nodes, and the latest reported node metrics across named instances.

**Architecture.** Use one versioned HTTP API for terminal and automation clients. A shared TypeScript and Zod catalog describes and validates each action. A bearer credential grants read-only access to the CLI routes. Named local contexts associate one credential with one server origin.

## 1. Establish the API

- Add a shared contract in `src/lib/cli/contract.ts` and versioned handlers for `GET /session`, `GET /capabilities`, and `POST /resources/:resource/:action` under `src/app/api/cli/v1/`.
- Test the authentication boundary, expiration, request size and shape, capability discovery, and errors with a stable envelope. Restrict the browser proxy exception to these CLI routes.
- Extract the existing health snapshot so the public health route and the CLI use the same calculations. Preserve the public route's readiness status codes.
- Read fleet nodes and heartbeat metrics from an explicit projection. Use live computed status and paginate in slug order. Verify that sensitive model fields never enter CLI responses.

## 2. Build the client and named contexts

- Add the executable `scripts/servermon` and TypeScript client under `src/cli/`. Test the executable against a local HTTP fixture as well as testing parser errors and transport errors.
- Select an explicitly named context with `--context` from before or after a command. Otherwise use an environment credential pair when present, then fall back to the saved `default` context.
- Validate a credential with `auth login` before saving it in a private per-context file. Add `auth status`, `auth logout`, and `context list`. Test that a token from one server is never sent to another server.
- Implement `modules`, `describe`, `list`, `get`, and `run`. Validate file and stdin input against the action schema. Keep machine output to a single JSON document on the appropriate stream.

## 3. Document and verify

- Document server provisioning, context selection, command examples, output, and exit codes in `docs/cli.md`. Link it from the README and update the workspace index.
- Run targeted tests and the repository's format, lint, type, build, test, and release contract checks. Keep CLI distribution through the checkout for this initial slice.
