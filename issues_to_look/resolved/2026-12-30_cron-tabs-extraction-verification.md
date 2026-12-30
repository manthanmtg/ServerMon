# Cron view tabs extraction verification failure

The architecture refactoring prompt attempted to extract the Cron Jobs view tabs
from `src/modules/crons/ui/CronsPage.tsx` into a separate component. Focused
verification (`pnpm exec vitest run src/modules/crons/ui/CronsPage.test.tsx`)
failed two tests because the extraction removed the `Clock` import still used
by the page's empty state. The change was reverted under the selector's failure
protocol. A future extraction should retain that import and rerun the focused
tests.
