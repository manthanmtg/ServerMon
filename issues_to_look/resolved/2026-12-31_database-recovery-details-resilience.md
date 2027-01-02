# Database recovery details can become stale

`DatabaseControls` retains the previous database's recovery points and CA while a new details request is pending or fails. The request also has no timeout. This can leave stale recovery information visible after switching databases.

A small fix should associate the fetched details with the database and target that produced them, clear or hide stale details on changes, and cancel or time out requests. An attempt to reset state synchronously inside the effect failed the `react-hooks/set-state-in-effect` lint rule and was reverted. Verify the replacement with focused database UI tests and lint.
