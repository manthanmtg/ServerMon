# Database storage fixture typing

The type safety enforcer selected `src/lib/databases/storage.test.ts`, where partial database fixtures use double casts to `IManagedDatabase`. The storage helpers could accept a `Pick` of the fields they actually use, allowing fixtures to use real `ObjectId` values without those casts.

An attempted change passed the five focused storage tests but failed `pnpm typecheck`: one fixture still referenced `IManagedDatabase` after its import was removed (TS2304 at line 57). The code change was reverted under the selector's verification failure protocol. A future attempt should remove both double casts and run typechecking before committing.
