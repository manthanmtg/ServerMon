# Fleet ServerMon panel test import failure

The architecture refactoring run attempted to extract the install log display from
`NodeServerMonPanel`. The focused test could not run: `pnpm exec vitest run
src/modules/fleet/ui/details/NodeServerMonPanel.test.tsx` fails during import with
`No such built-in module: node:` after Vite externalizes `node:crypto` from
`src/lib/fleet/toml.ts` for browser compatibility. The same failure occurs after
reverting the extraction, before any tests execute.

Investigate the browser-side import chain and test environment or mocks, then rerun
the focused suite before retrying the extraction. The extraction was reverted because
functional parity could not be verified.
