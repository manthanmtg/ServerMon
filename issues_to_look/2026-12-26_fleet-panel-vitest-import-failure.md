# Fleet node panel test fails before execution

The architecture refactoring agent attempted to extract the public route card from
`NodeServerMonPanel.tsx`, but verification failed before any tests ran:

```text
pnpm exec vitest run src/modules/fleet/ui/details/NodeServerMonPanel.test.tsx
Error: No such built-in module: node:
```

Vitest also reported that `node:crypto`, imported by `src/lib/fleet/toml.ts`,
was externalized for browser compatibility. Investigate the test environment and
module import chain before retrying the extraction. The refactor was reverted.
