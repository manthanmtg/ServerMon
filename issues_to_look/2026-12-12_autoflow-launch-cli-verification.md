# AutoFlow launch CLI documentation verification

The `cli_beautifier.md` run selected AutoFlow launch. The CLI guide could include a concrete `launch --input ... -y` example and explain its required item fields and Execute permission.

The documentation change was reverted because the focused verification command `pnpm test src/lib/cli/ai-runner.test.ts` failed: that test file does not exist. Locate the relevant existing CLI tests before retrying the documentation improvement.

The repository release-contract check also failed on the unchanged baseline: `public/cli/servermon-0.1.9.mjs` was reported stale against the CLI sources. Investigate and repair the release artifact under the CLI versioning rules before merging changes.
