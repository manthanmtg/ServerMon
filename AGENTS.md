# AGENTS.md — Reference to Unified Guidelines

This file is now a pointer to the unified project guidelines.

**For all project rules, coding conventions, and automated agent requirements, please refer to:**
👉 **[CLAUDE.md](CLAUDE.md)**

## CLI token permissions (mandatory)

ServerMon CLI tokens have exactly three independent permissions: **Read**, **Write**, and
**Execute** (`read`, `write`, `execute`). Every CLI feature must reuse these permissions.
Never add a permission, checkbox, or token flag for an individual command, module, target, or transport.
Both `servermon terminal` and `servermon terminal --node` require **Execute** alone.
Preserve the exact three scopes in the permission contract and its regression checks.

## CLI release rule (mandatory)

The agent changing the shipped CLI owns the bundle release. If the bundle changes, bump
`package.json` and `CLI_CLIENT_VERSION` together, run `pnpm cli:build`, and commit the versioned
bundle and its SHA-256 file with the source changes. Push them together to the target branch
and verify both files on the remote. Never push CLI changes without their matching artifacts
or leave the rebuild to the user. Follow the [CLI release checklist](CLAUDE.md#cli-release-rule-mandatory).
