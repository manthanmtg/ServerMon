# Test suite cannot load node-pty native module

The test-corrector run on 2026-12-30 ran `pnpm test`: 825 test files passed, 9 were skipped, and four suites failed to load because the local `node-pty` installation had no `pty.node` binary. The affected suites are `src/cli/terminal.integration.test.ts`, `src/lib/fleet/agentClient.test.ts`, `src/lib/fleet/agentClientResilience.test.ts`, and `src/lib/fleet/agentPtyBridge.test.ts`.

The package manager also warned that its dependency verification/install failed. Investigate the local dependency installation and rebuild or reinstall `node-pty`, then rerun the affected suites. No source change was made because the failure is in the local native dependency installation.
