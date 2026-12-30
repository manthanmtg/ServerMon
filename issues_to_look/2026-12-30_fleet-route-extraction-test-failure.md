# Fleet public route extraction test failure

The architecture refactoring prompt attempted to extract the public route card from
`src/modules/fleet/ui/details/NodeServerMonPanel.tsx` into a focused component.
The focused command `pnpm exec vitest run src/modules/fleet/ui/details/NodeServerMonPanel.test.tsx`
failed before collecting tests with `Error: No such built-in module: node:`. Vite also
reported that `node:crypto` from `src/lib/fleet/toml.ts` was externalized for browser
compatibility. The refactor was reverted under the selector's verification failure protocol.
Investigate the test environment and module imports before retrying the extraction.
