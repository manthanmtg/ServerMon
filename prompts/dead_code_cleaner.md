---
id: dead-code-cleaner
title: Dead Code Cleaner Prompt
category: code-quality
enabled: true
autonomousSafe: true
---

# Dead Code Cleaner Prompt

## Objective

Find and remove **dead code** — unused exports, unreachable functions, orphaned files, commented-out blocks, and stale dependencies — to keep the codebase lean and navigable.

## Philosophy

Dead code is mental clutter. It misleads future developers (and AI agents), inflates the bundle, and makes the codebase feel heavier than it is. Removing a little each run keeps things clean.

## Workflow

### 1. Scan for Dead Code

Pick one category per run:

- **Unused exports**: Functions, constants, or types exported but never imported anywhere.
- **Commented-out code**: Large blocks of `// old implementation` that serve no purpose.
- **Orphaned files**: Files in `src/` that are not imported by any other file.
- **Stale dependencies**: Packages in `package.json` that are no longer imported anywhere in `src/`.
- **Unused CSS**: Classes defined in stylesheets but never referenced in components.

### 2. Verify It's Actually Dead

- **Search thoroughly**: Use ripgrep to confirm the export/file/dependency is genuinely unused. Check dynamic imports, string-based references, and test files.
- **Be conservative**: If there's any ambiguity, do NOT remove it. Log it to `issues_to_look/` with your analysis.
- **Respect the CLI release rule**: Check `CLAUDE.md` before removing code under `src/cli/`, `src/lib/cli/`, or shared modules imported by the CLI. Any change that alters the shipped CLI bundle requires bumping both versions and rebuilding the bundle and checksum via `pnpm cli:build`; otherwise leave the candidate untouched and log it to `issues_to_look/`.

### 3. Remove (Small Batches)

- Remove **at most 5 dead items** per run.
- If removing something requires changing other files, keep the total diff under 30 lines.

### 4. No-Op Conditions

- If you scan the codebase and cannot confidently identify any truly unused exports, files, or commented-out code, **stop** — log "codebase is free of dead code" and no-op.
- If the only remaining candidates are ambiguous (e.g., dynamically referenced string keys) and cannot be proven dead, log them to `issues_to_look/` and no-op.
- If a known dead code issue is already documented in `issues_to_look/` and you cannot safely fix it, no-op.

### 5. Verify

- Run `pnpm format:check` and `pnpm check` — both must pass cleanly.
- If anything breaks, revert immediately and log to `issues_to_look/`.

### 6. Commit

- Commit with a message like: `chore: remove unused processStats export from utils`
- List what was removed and why in the commit body.

## Issue Management

- If an issue from `issues_to_look/` is resolved or found to be resolved, move it to the `issues_to_look/resolved/` directory to keep things clean.
