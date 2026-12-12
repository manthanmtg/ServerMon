# CLI release contract fails on main

The accessibility improver run could not pass `pnpm check:release-contract`: the check reports that `public/cli/servermon-0.1.10.mjs` does not match the current CLI sources. The same failure occurs after reverting the proposed accessibility change.

Investigate the mismatch and follow the CLI release rule: publish a higher package and client version with a rebuilt versioned bundle and checksum if the shipped bundle must change. The accessibility change was reverted because verification failed.
