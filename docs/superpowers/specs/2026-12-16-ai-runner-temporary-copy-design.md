# AI Runner — Temporary Copy

## Goal

Add **Temporary Copy** to workspace settings. Each attempt runs in its own disposable copy under `/tmp`. Discard the directory after execution and retain AI Runner's normal logs and history. This is a design proposal only.

## Current state

- `src/lib/ai-runner/queue.ts` resolves saved workspaces by ID or exact enabled path. It checks manual blocking and expands the command against the source path before saving the job.
- `src/lib/ai-runner/supervisor.ts` enforces blocking at dispatch. Git worktrees bypass it. Recovery can find a live command after its worker dies.
- `src/lib/ai-runner/worker.ts` creates Git worktrees from HEAD and changes the launch directory and environment. It still launches the already expanded command. A template containing `cd "$WORKING_DIR"` can therefore point back at the source.
- `src/lib/ai-runner/service.ts` exports a subset of workspace fields and imports directly into the model. History reruns currently submit a path without a workspace ID.

## Requirements and decisions

**Confirmed.** Use a filesystem copy only. Include Git history. Never invoke `git clone`, create a worktree for this mode, or fall back to the source when preparation fails.

**Proposed UI.** Offer a single **Run in** selector with **Original folder**, **Temporary Copy**, and **Git Worktree** (Git only). Show this help text for Temporary Copy.

> Each run gets a fresh copy of this folder in /tmp, including hidden files and Git history. Changes and local commits are discarded when the run ends.

**Should blocking still apply?** Keep the existing Blocking checkbox independent for Original folder and Temporary Copy. Preserve the user's setting when switching between them. With blocking off, parallel jobs receive distinct copies within the global concurrency limit. Keep existing Git Worktree behavior.

**When are files copied?** At worker start, once per attempt. Manual runs, schedules and AutoFlow steps share the same behavior. Each retry and sequential step starts fresh. Steps cannot pass files through a discarded directory.

**Which files are included?** Assume all regular workspace files, including untracked and ignored files, dependencies, dotfiles, and the standalone `.git` directory. No implicit ignore list for build outputs. Keep ServerMon's own active worktrees, linked checkout administration (`.git/worktrees`) and runner artifacts out of the copy. No copy-back.

## Proposed design

1. Add `temporaryCopyEnabled` defaulting to false. Normalize the selector into this flag and `gitWorktreesEnabled`. Reject both true after merging updates. Do not let delayed Git detection or the form's current hidden worktree default override the selection. Keep legacy records and plain custom paths unchanged.
2. Snapshot the setting and original profile invocation template on the job at enqueue. Keep source `workingDirectory` for history and directory suggestions. For a previous copy run, rerun with its workspace ID and a `requireTemporaryCopy` precondition. Reject a missing, disabled or changed mode instead of quietly launching in place.
3. After claiming the job, allocate a private directory with `mkdtemp('/tmp/servermon-ai-<runId>-<attempt>-')`. Save its identity and path on the job before copying. Use a worker-owned parent with an ownership marker outside the writable `workspace/` child. Copy into that child. Check source and destination real paths for overlap. Allocate nothing for skipped or queued jobs.
4. Copy ordinary files independently, preserving executable bits. Never hard-link to the source or dereference symlinks. Preserve safe relative links within the tree. Reject escaping or absolute links, special files and unreadable inputs with a clear error. For run-as profiles, copy with the target user's read permissions and ensure that user can traverse and write the copy without making it public.
5. A self-contained Git repo needs only its files. A local fixture verified that copying preserved history, a branch, a tag, staged and unstaged edits, and untracked files. A commit in the copy left the original HEAD and status unchanged. A copied linked worktree resolved to the original Git directory. Reject external Git metadata such as linked-worktree pointers, external object stores and external worktree paths. For a Git subdirectory without its own metadata, request the repository root instead of widening the copy. Never rewrite the source.
6. Count preparation against the timeout. Keep heartbeats active, support cancellation during copying and recheck cancellation before spawning. Resolve the saved template with the effective directory using `resolveInvocationTemplate`. Set launch `cwd`, `WORKING_DIR` and the recorded execution command consistently. Avoid replacing arbitrary path strings in prompt text. A missing template for a copy job is an error.
7. Give copy attempts distinct exit markers such as `exit-<attempt>.json` under the existing run artifact directory. Persist the attempt-specific path before polling. Never treat a prior attempt's exit as completion of a new one. Keep output and durable launch files outside the copy.
8. Clean up after confirmed exit on success, failure, cancellation, timeout, startup failure and before retry. Wait for pending copy operations or child termination first. Share an idempotent cleanup helper between worker and supervisor. Validate the direct parent, generated basename, ownership marker and attempt identity before recursive deletion. Never delete an arbitrary path from a job field.
9. On stale recovery, preserve live executions. Cover recovered exits, retry branches and terminal branches. Retry failed cleanup on supervisor ticks and log the failure without changing the run result. Reconcile abandoned allocations using validated ownership and job state, never a broad prefix sweep of `/tmp`. Defer deletion if ownership or liveness is uncertain.

## Files to change and implementation phases

Paths in each row share the stated directory.

| Phase | Files                                                                                                              | Work                                                                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `src/models/` — `AIRunnerWorkspace.ts`, `AIRunnerJob.ts`, `AIRunnerRun.ts`                                         | Persist mode, job template, active copy identity and run mode.                                                                        |
| 1     | `src/modules/ai-runner/types.ts`, `src/lib/ai-runner/` — `schemas.ts`, `shared.ts`, `service.ts`                   | DTOs, run precondition, merged validation, mapping and bundle preview/import/export. Reuse existing workspace routes and CLI schemas. |
| 2     | `src/lib/ai-runner/` — new `temporary-copy.ts`, plus `queue.ts`, `artifact-store.ts`, `worker.ts`, `supervisor.ts` | Implement copy and cleanup, snapshot both workspace lookup paths, isolate exit markers, render at launch and recover stale attempts.  |
| 3     | `src/modules/ai-runner/ui/` — `AIRunnerPage.tsx`, `components/HistoryView.tsx`                                     | Accessible selector, help text, mode badge, edit round trip and guarded history rerun.                                                |
| 3     | `src/cli/ai-runner.ts`, `docs/ai-runner-module.md`, `docs/cli.md`                                                  | Display copy mode alongside blocking and explain discarded changes.                                                                   |
| 4     | `package.json`, `src/lib/cli/contract.ts`, `public/cli/`                                                           | For the changed CLI bundle, bump both versions together, run `pnpm cli:build` and include the new versioned bundle and checksum.      |

## Testing plan

- Add `src/lib/ai-runner/temporary-copy.test.ts` with real temporary fixtures. Verify concurrent copies, unchanged source, local Git commits, link handling, partial failures, permission errors, invalid cleanup targets and repeated cleanup.
- Extend adjacent `schemas.test.ts`, `service.test.ts`, `queue.test.ts`, `artifact-store.test.ts`, `worker.test.ts` and `supervisor.test.ts`. Cover legacy settings, import/export, both lookup paths, blocking combinations, quoted placeholders, cancellation during preparation, timeout, spawn errors, retries, stale exit markers, live recovery and cleanup retries.
- Extend `src/modules/ai-runner/ui/AIRunnerPage.test.tsx`, `src/cli/ai-runner.test.ts` and `e2e/ai-runner.spec.ts`. Exercise save/edit and Git detection, rerun after a mode change, schedule and AutoFlow launch. Verify two parallel jobs can edit the same relative file independently and both directories disappear while logs remain.
- Run `pnpm exec vitest run src/lib/ai-runner src/modules/ai-runner src/cli/ai-runner.test.ts`, `pnpm exec playwright test e2e/ai-runner.spec.ts`, `pnpm format:check` and `pnpm check` during implementation.

## Edge cases and risks

- Full copies consume disk and time per concurrent attempt. Check available space, handle disk exhaustion, remove partial copies and log preparation duration. Copying a changing directory is not atomic.
- Copies include secrets, Git remotes and hooks. Commands with explicit external paths, pushes and network operations can still produce lasting effects. This feature provides a disposable working directory only. It does not sandbox the process.
- Retain the source path for history. Keep existing log retention independent of temporary directory cleanup.

## Rollout and rollback

Deploy compatible workers and supervisor before exposing the option. No database backfill is required. Use bundle version 2 when exporting copy-enabled workspaces so older servers reject the bundle instead of silently ignoring the mode. Accept existing version 1 bundles and preserve omitted settings on updates. Before downgrading, pause affected schedules, drain copy jobs, reconcile pending deletions and disable affected workspaces.

## Non-goals

No Git fetching, automatic merging, persistent output folder, shared AutoFlow copy or change to existing Git Worktree execution.

## Implementer handoff checklist

- [ ] Confirm the proposed blocking, copy scope and unsupported Git layout behavior.
- [ ] Complete phases in order and cover the lifecycle tests above.
- [ ] Verify copied Git state, source integrity and cleanup after worker loss on the target host.
- [ ] Complete CLI release checks before deployment.
