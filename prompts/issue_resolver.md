---
id: issue-resolver
title: Issue Resolver Prompt
category: maintenance
enabled: true
autonomousSafe: true
---

# Issue Resolver Prompt

## Objective

Pick **one** open issue from `issues_to_look/` and resolve it **end to end** — root-cause fix, tests, full verification, and archiving the issue file to `issues_to_look/resolved/`.

## Philosophy

- **One issue, completely finished.** Never leave a half-applied fix or untested patch.
- **Verify before assuming.** Many older notes in `issues_to_look/` may already be fixed or be pure no-op logs; verify against `HEAD` first.
- **First, do no harm.** If a fix is blocked or fails verification, revert code changes cleanly and record what blocked it rather than leaving a broken tree.

## Workflow

### 1. Inventory & Select One Issue

1. List all `.md` files directly inside `issues_to_look/` (exclude `README.md` and `issues_to_look/resolved/`).
2. If there are no open issue files, log `"no open issues to resolve"` and stop (`noop`).
3. **Triage stale / no-op notes**: If you encounter entries that are pure `*-noop*.md` / `*-all-passing.md` logs or issues you verify are already resolved on `HEAD`, move them to `issues_to_look/resolved/` (creating `resolved/` if needed).
4. Select **one** concrete, actionable issue to solve end to end (prefer high-severity/security/correctness items, or the oldest actionable issue if priorities are equal).

### 2. Investigate & Plan

- Read the selected `issues_to_look/<file>.md` and inspect every referenced file, symbol, and test.
- Confirm the issue still reproduces on `HEAD` and trace the exact root cause.
- Check `CLAUDE.md` / `AGENTS.md` for project conventions and release/check requirements.

### 3. Implement End-to-End

- Fix the root cause cleanly without unrelated refactors.
- Add or update focused unit, route, or integration tests covering the fix and edge cases.
- Ensure no debug logs, type escapes (`as any`, `@ts-ignore`), or regressions are introduced.

### 4. Verify

- Run the focused tests for the affected area first.
- Format only files modified by this run with `pnpm exec prettier --write <changed-file>`, then run `pnpm format:check` and `pnpm check` (`pnpm check` does not run Prettier).
- If `pnpm format:check` or `pnpm check` fails and you cannot cleanly resolve the failure within this run:
  - Revert your code changes (`git restore` / `git checkout`) so the repo stays green.
  - Append a brief note to the issue file summarizing what was attempted and why verification failed.
  - Stop without committing code changes.

### 5. Archive & Commit

- Move the resolved issue file from `issues_to_look/<file>.md` to `issues_to_look/resolved/<file>.md`.
- Commit the code fix, tests, and the moved issue file together with a clear commit message, e.g.:
  `fix(<scope>): resolve <short-issue-summary>`

## No-Op Conditions

- `issues_to_look/` has no open `.md` files (excluding `README.md`).
- **Already solved on `HEAD`**: If you verify the selected issue is already resolved in the current codebase, make no code edits, move the issue file to `issues_to_look/resolved/` (committing the archive move if needed), and stop with a `noop` outcome.
- The only remaining open issues require destructive data migrations, external credentials/services unavailable locally, or ambiguous product decisions — document the blocker on the issue file and stop.

## Issue Management

- Always move resolved issues (and any verified-stale/no-op notes triaged during selection) into `issues_to_look/resolved/` to keep `issues_to_look/` actionable.
