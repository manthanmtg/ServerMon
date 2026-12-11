# AGENTS.md — Reference to Unified Guidelines

This file is now a pointer to the unified project guidelines.

**For all project rules, coding conventions, and automated agent requirements, please refer to:**
👉 **[CLAUDE.md](CLAUDE.md)**

## CLI release rule

If a change alters the shipped CLI bundle, increase both the package version and
`CLI_CLIENT_VERSION`, then run `pnpm cli:build` and include the versioned bundle and checksum
in the same change. Installed clients only upgrade to a higher version. Follow the release checks
in [CLAUDE.md](CLAUDE.md).
