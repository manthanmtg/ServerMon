# Guidelines sync verification: missing esbuild

The project-guidelines sync selected a small workspace-index update for AI Runner's temporary copies. Repository-wide formatting, the release contract, and lint passed, but `pnpm typecheck` failed because `scripts/cli/build-cli-bundle.ts` could not resolve the `esbuild` module or its type declarations (TS2307). The guideline update was reverted under the selector's failure protocol.

Investigate the local dependency installation and restore the declared `esbuild` dependency before retrying verification. The production build was not run after type checking failed.
