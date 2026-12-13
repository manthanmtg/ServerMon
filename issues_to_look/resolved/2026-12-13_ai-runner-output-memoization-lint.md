# AI Runner output memoization blocked by lint

The performance tuner identified that `RunDetailDrawer` joins stdout and stderr on every render when combined raw output is unavailable. Large outputs may therefore be reconstructed when unrelated drawer controls change.

A targeted `useMemo` using the output fields and selected stream passed the focused drawer tests, but `pnpm lint` rejected it: the React compiler inferred a dependency on the entire `run` object because the code indexes it dynamically, while the memo specified individual output fields. The change was reverted under the selector's verification failure protocol.

Consider selecting stdout and stderr without dynamic access before memoizing, then verify the dependency analysis and focused drawer behavior before applying the optimization.
