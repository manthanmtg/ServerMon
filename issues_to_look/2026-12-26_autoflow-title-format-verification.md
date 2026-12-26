# AutoFlow title wrapping verification

The visual polish run identified that long unbroken AutoFlow names in the desktop runs view could benefit from the `wrap-anywhere` treatment already used on mobile. The proposed one-line class change was reverted because `pnpm format:check` flagged its formatting. A future attempt can apply the change with Prettier before verification.

The focused `AutoFlowView.test.tsx` tests passed (2 tests). The full check sequence stopped at formatting, before release-contract, lint, typecheck, and build.
