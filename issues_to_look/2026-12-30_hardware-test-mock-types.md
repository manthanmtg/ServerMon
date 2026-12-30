# Hardware service test mock typing

The type safety enforcer selected `src/lib/hardware/service.test.ts`, where the
`execFile` mock uses a double assertion. Replacing it directly with
`vi.mocked(execFile).mockImplementation(...)` passes the six focused hardware
tests but fails typecheck: the implementation returns `void`, while the real
`execFile` signature returns a `ChildProcess`.

A future change should provide a correctly typed child-process mock while
preserving the callback and promisification behavior, then rerun the focused
tests and typecheck. The attempted change was reverted.
