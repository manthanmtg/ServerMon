# Script executor fixture type check

The script executor test fixture uses double assertions to treat a partial object as a full `ICustomEndpoint` document. The executor accepts the narrower `ScriptExecutionConfig` type, so the fixture can use that type and remove the assertions. An initial attempt failed typechecking because the fixture also included `endpointType`, which is not part of that configuration. Remove that unused field as part of a follow-up and verify the fixture and compiler.

The attempted change was reverted under the random selector's verification failure protocol. The focused script executor tests passed (17 tests); `pnpm typecheck` failed with TS2353 on `endpointType`.
