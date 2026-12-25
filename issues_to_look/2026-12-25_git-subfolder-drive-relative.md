# Git subfolder drive-relative paths

The Git subfolder validator accepts a Windows drive-relative path such as `C:projects/app` because `path.win32.isAbsolute` returns false for it. A focused test expecting rejection failed in `src/lib/apps/paths.test.ts` during a test-adder run.

Investigate whether these paths should be rejected consistently across supported platforms, then add coverage for drive-relative paths alongside Windows absolute paths and nested `.git` directories. The test-adder run stopped without changing production code as required by the selector's verification protocol.
