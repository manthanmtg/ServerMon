# Fleet ServerMon panel test import failure

The architecture refactoring prompt attempted to extract the status grid from
`NodeServerMonPanel.tsx`. The focused `NodeServerMonPanel.test.tsx` suite failed
before collecting tests: Vite externalized `node:crypto`, imported by
`src/lib/fleet/toml.ts`, and reported `No such built-in module: node:`. The
extraction was reverted under the selector's verification failure protocol.
Investigate the test environment or its server-only imports before retrying.
