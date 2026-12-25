# Script Runner stop guidance

The human-readable response to a running Script Runner stop request suggests polling
`get script-runner.runs` without including the required run ID or executable name.
Include a safe run ID in a complete follow-up command, while retaining the existing
JSON response and sanitizing untrusted values.

A proposed CLI change was reverted because the focused `src/cli/terminal.test.ts`
verification failed on the new stop-response assertion. Investigate terminal table
wrapping when writing the assertion, then follow the CLI bundle release checklist.
