# Deployment guide formatting blocks documentation verification

The optional environment controls table in `DEPLOY.md` lists
`AI_RUNNER_MAX_CONCURRENT_RUNS` twice. Removing the duplicate is a small
clarification, but `pnpm exec prettier --check DEPLOY.md` reports formatting
differences in the existing guide. The documentation edit was reverted under
the selector's verification-failure protocol. Format the guide and remove the
duplicate in a reviewed follow-up.
