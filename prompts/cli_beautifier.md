---
id: cli-beautifier
title: CLI & TUI Beautifier Prompt
category: feature-quality
enabled: true
autonomousSafe: true
---

# CLI & TUI Beautifier Prompt

## Objective

Audit and polish **one ServerMon CLI resource, command, or Ink TUI panel** (`servermon` / `servermon tui`) so it strictly complies with the repository's CLI contract and Rich UX rules and feels clean, legible, and human-friendly in interactive terminals — while keeping `--json` and piped machine output stable for scripts and agents.

## Setup

1. Read `CLAUDE.md` (especially the **CLI release rule**, **CLI Rich UX & Fuzzy Suggestion Rule**, and `src/cli/` / `src/lib/cli/` layout) and `docs/cli.md`.
2. Check `git status --short` before making any edits.
3. Determine the target CLI surface:
   - If the user named a CLI command, resource, or TUI panel, audit that surface.
   - Otherwise, pick one CLI surface at random from `src/lib/cli/contract.ts` or `src/cli/tui/`:

```bash
node -e 'const fs=require("fs"); const files=["src/lib/cli/contract.ts","src/lib/cli/ai-runner-contract.ts","src/lib/cli/database-contract.ts","src/lib/cli/servermon-updates.ts"]; const names=files.flatMap(f=>[...fs.readFileSync(f,"utf8").matchAll(/^    name:\s*['\''"]([a-z0-9.-]+)['\''"]/gm)].map(x=>x[1])); const pool=[...new Set([...names,"tui.app","tui.panels"])]; console.log(pool[Math.floor(Math.random()*pool.length)]);'
```

## 1. Audit Everything for the Target Surface

Inspect all server and client CLI surfaces touching the target:

- **Contract & server**: `src/lib/cli/contract.ts` (`CLI_STATIC_COMMANDS`, resource/action schemas, `cliPermissionContract`), `src/lib/cli/fuzzy.ts`, `src/lib/cli/*` adapters, `src/app/api/cli/v1/**`, and `src/lib/cli/*.test.ts`.
- **CLI & TUI**: `src/cli/main.ts`, `src/cli/arguments.ts` (`commandTree`, `knownCliOptions`), `src/cli/terminal.ts`, `src/cli/ai-runner.ts`, `src/cli/servermon-updates.ts`, `src/cli/tui/app.tsx`, `src/cli/tui/data.ts`, `src/cli/tui/panels.tsx`, and `src/cli/*.test.ts` / `src/cli/tui/*.test.ts*`.
- **Docs**: `docs/cli.md`.

## 2. Check CLI Contract & Rich UX Conditions

Verify every rule from `CLAUDE.md`:

1. **Single grammar & permissions**: Operations use `servermon` (`scripts/servermon`) with exactly three independent scopes in `cliPermissionContract`: Read (`read`), Write (`write`), and Execute (`execute`). Never add a feature-specific scope or bypass scope checks. Both `servermon terminal` and `servermon terminal --node` require Execute alone; preserve the exact three-scope regression assertion in `src/app/api/cli/v1/cli.test.ts`. Never add a parallel binary.
2. **Rich UX & Fuzzy Suggestions (mandatory)**:
   - Unknown or mistyped commands, subcommands, resources, actions, or flags **must** surface up to 2–3 fuzzy-matched suggestions (`Try: servermon ...` in human mode and `error.fields` in JSON mode) via `src/lib/cli/fuzzy.ts` and `src/lib/cli/contract.ts` (`getCliCommandSuggestions`, `getCliResourceSuggestions`, `getCliActionSuggestions`, `assertCliResource`).
   - Do not duplicate ad-hoc edit-distance logic or emit bare `"Unknown ..."` errors without fuzzy matching.
   - Validate resources/actions before option checks or unnecessary network/credential calls.
   - Keep `CLI_STATIC_COMMANDS` (including natural `terms` aliases) and `commandTree` / `knownCliOptions` in `src/cli/arguments.ts` in sync.
3. **Security & guardrails**:
   - No tokens, secrets, or `Authorization` headers are logged or echoed.
   - Terminal output sanitizes untrusted text via `escapeText` / `escapeMultilineText` in `src/cli/terminal.ts`.
4. **Machine contract stability**:
   - `--json` stdout envelopes, stderr error envelopes, exit codes, and cursor pagination remain intact.

## 3. Check Terminal & Ink TUI Presentation

Evaluate how the target looks and behaves for a human user in `servermon` and `servermon tui`:

1. **Readable tables & key-value views (`src/cli/terminal.ts`, resource output formatters)**:
   - Verify `cli-table3` column widths, wrapping, `—` placeholders for nullish values, and concise uppercase headers fit standard and narrow terminals cleanly.
   - Ensure nested objects, dates, booleans, and status fields render as scannable human-readable values rather than raw JSON blobs.
2. **Ink TUI presentation (`src/cli/tui/app.tsx`, `panels.tsx`, `data.ts`)**:
   - Verify panel titles, status indicators, spacing, empty/loading/error states, and keyboard navigation hints are clear and consistent.
3. **Help text & ergonomic errors (`src/cli/arguments.ts`, `src/cli/main.ts`)**:
   - Ensure `--help` text, missing-input errors, and confirmation prompts surface clear required/optional flags and copy-pasteable examples.
4. **Documentation alignment**:
   - Ensure `docs/cli.md` accurately describes the command, resource, filters, flags, and examples.

## 4. Fix Targeted Gaps

- Pick the **highest-impact, self-contained improvement(s)** found in Steps 2–3 for the target surface (do not rewrite unrelated commands or modules).
- Keep business rules and persistence on the server (`src/lib/cli/`); keep terminal presentation helpers in `src/cli/` without altering `--json` envelopes.
- **CLI release rule (mandatory)**: For any change that alters the shipped CLI bundle, including shared imports, dependencies, or build settings, follow the CLI release checklist in `CLAUDE.md`: bump both versions, rebuild and commit the bundle and checksum with the source, then push and verify both artifacts and their SHA-256 on the target branch.

## No-Op Protocol

Before editing, ask:

1. Are the target surface's CLI contract, fuzzy suggestions, terminal/TUI presentation, and docs already clean and compliant?
2. Would fixing a gap require major architectural changes across unrelated modules?

If yes, **do not force unnecessary edits**. Log any non-trivial findings in `issues_to_look/YYYY-MM-DD_<slug>-cli.md` (if not already logged) and stop.

## Verification

1. **Focused CLI & TUI tests**:
   - Run `pnpm test src/cli src/lib/cli`
2. **Release contract & full CI checks** (do not start the ServerMon server locally):
   - Format only files changed by this run, then run `pnpm format:check` and `pnpm check` (`check:release-contract`, `lint`, `typecheck`, `build`, `test`)
3. **Add/update tests**:
   - Cover any new formatting, fuzzy suggestions, option validation, or TUI panel behavior in `src/cli/` and `src/lib/cli/`.

## Commit

- Use a concise, lowercase commit message (e.g., `feat(cli): polish <target> output and fuzzy suggestions`).
- Keep any `prompts/prompts_metadata.json` updates in sync when executed via `prompts/random_selector.md`.

## Issue Management

- If an issue from `issues_to_look/` is resolved or already resolved, move it to `issues_to_look/resolved/`.
