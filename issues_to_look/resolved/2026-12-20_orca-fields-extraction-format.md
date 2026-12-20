# Orca fields extraction formatting failure

The architecture refactoring run extracted the repeated definition-list renderer
from `src/modules/orca/ui/OrcaPage.tsx` into a neighboring component. The focused
Orca setup tests passed, but Prettier reported formatting differences in the new
file. The extraction was reverted under the selector's verification failure
protocol. A future run can format the extracted file before checking it.
