# AI Runner Module

AI Runner turns saved prompts, one-step AutoFlows, schedules, and multi-step AutoFlows into one queue backed by durable run history.

AI Runner is also available through the [ServerMon CLI](cli.md#ai-runner) with existing Read, Write, and Execute token permissions.

## Workspaces

Workspaces are named folder paths, such as `ServerMon Repo` -> `/root/repos/ServerMon`.

Each workspace has:

- `Workspace Name` for selectors and history.
- `Workspace Path` for the actual working directory.
- `Blocking workspace` to allow only one active AI Runner job in that workspace at a time.
- **Run in** offers **Original folder**, **Temporary Copy**, and **Git Worktree** (for Git repositories).
- `Enabled` to hide retired workspaces from new launch forms without deleting history.

Workspaces live in the AI Runner `Settings` tab. Schedule and AutoFlow editors use the same workspace list. Editors still allow a custom path, and the path input uses known directories for autocomplete. If a custom path should become reusable, use `Save workspace` from the editor.

When a workspace is blocking (and worktrees are disabled):

- Manual schedule launches and AutoFlows can queue work, but the supervisor only dispatches one job for that workspace at a time.
- Jobs in other workspaces continue dispatching normally.

### Temporary Copy

Choose **Settings → Workspaces → Edit → Run in → Temporary Copy** for disposable jobs. Each attempt copies the current files to a unique directory under `/tmp` before starting the command. With **Blocking workspace** enabled, jobs still run one at a time. Disable blocking to let parallel jobs use separate copies. Each retry and each AutoFlow step starts fresh.

The copy includes ignored and untracked files, dependencies, secrets, and standalone Git history. Use a repository root with its own `.git` directory. Linked worktrees, external Git metadata, unsupported filesystem entries and unsafe symlinks cause preparation to fail. Allow enough free space per concurrent attempt. Large copies count toward the timeout and files may change while being copied.

Use relative paths or `$WORKING_DIR`. AI Runner discards the copy and local commits on completion, failure, cancellation or timeout. It retains logs and retries pending cleanup after worker loss. Explicit paths, Git pushes, network calls and other external effects persist. A temporary directory does not sandbox the process.

### Git Worktree

When a workspace has Git Worktrees enabled:

- The blocking rule is bypassed, allowing parallel execution.
- Before a job spawns, it creates a temporary directory under `<repo>/.worktrees/ai-runner/` tracking the current HEAD.
- The worker executes the job in this isolated worktree, keeping the main repository's index and working tree clean.
- The worktree is automatically removed when the job completes or fails.

## Prompt Templates

Prompt Templates are reusable wrappers for prompt editors. They are different from Saved Prompts:

- Saved Prompts are complete prompt bodies that can be run or scheduled directly.
- Prompt Templates are inserted into an editor while drafting a saved prompt or AutoFlow step.

Use `<YOUR_PROMPT>` inside a template to mark where the current editor content should be inserted. If the marker is absent, AI Runner appends the current editor content after the template.

Example:

```text
Checkout main, reset code,

<YOUR_PROMPT>

Create PR using gh cli
```

Templates are managed from `Settings` and can be loaded from inline prompt editors across the module.

## Import And Export

The `Settings` tab includes `Export AI Runner` and `Import AI Runner` actions for moving production configuration between ServerMon installs.

Exports are JSON bundles with stable references instead of MongoDB IDs:

- Profiles are referenced by `slug`.
- Workspaces are referenced by `path`.
- Prompts and prompt templates are referenced by `name`.
- Schedules store their prompt/profile/workspace references by those portable keys.

Export can include any combination of:

- Settings.
- Agent Profiles.
- Workspaces.
- Saved Prompts.
- Prompt Templates.
- Schedules.

Run history, logs, jobs, and AutoFlow executions are intentionally excluded because they are runtime state, not reusable configuration.

The export modal can generate JSON, copy it to the clipboard, or download it as a `.json` file.

The import modal supports both pasted JSON and uploaded JSON files. Before applying an import, ServerMon previews:

- Incoming item counts by resource type.
- Conflicts with existing records.
- Missing schedule references.

Each conflict can be skipped or overwritten independently. Imports are blocked when a selected schedule references a prompt, profile, or workspace that is neither already present nor included in the same import selection.

## Schedules

Schedules bind a saved prompt, agent profile, workspace, timeout, retry count, and cron cadence.

The scheduler keeps schedule queueing globally controllable. Turning off `Global Auto-Queue` pauses automatic queue creation without deleting or disabling individual schedules.

Manual `Run Now` on a schedule reuses the schedule's workspace and prompt. Blocking workspace rules still apply at dispatch time.

## AutoFlow

AutoFlow is the primary launch surface. It can start a single prompt immediately or queue a multi-step prompt sequence. It is similar to schedules because it creates durable runs, but it is user-started and step-based rather than cron-based.

AutoFlow supports:

- `Sequential` mode: queue one step, wait for it to finish, then queue the next step.
- `Parallel` mode: queue all pending steps, while still respecting blocking workspaces.
- `Continue after failed step`: continue remaining pending steps after a failure.

The default AutoFlow mode is configured in `Settings`; each AutoFlow can override it in the builder.

Each AutoFlow step has its own prompt, profile, workspace, custom path fallback, and timeout. Step runs appear in normal run history with `autoflow` as the trigger.

To run one prompt, fill the current AutoFlow draft and click `Start AutoFlow`; adding a step first is optional. To run a sequence, add steps and then start the flow. The old standalone `Run` tab was removed so immediate work and multi-step work share the same workspace, prompt template, and queue behavior.

## Queue Behavior

The queue stores runs and jobs separately:

- A run is the user-facing history record.
- A job is the dispatchable unit consumed by the supervisor and worker.

The supervisor loop:

1. Reconciles stale jobs.
2. Queues due schedules.
3. Advances running AutoFlows.
4. Dispatches runnable jobs while enforcing global concurrency and blocking workspaces.

Global concurrency is configured from the AI Runner `Settings` tab as `Max concurrent runs`.
The value defaults to `3`, accepts `1` through `8`, and is still constrained by `Blocking workspace`
when a workspace should allow only one active job at a time.

This keeps the module consistent: schedule launches and AutoFlows all flow through the same durable queue and history surface.
