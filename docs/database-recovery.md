# Managed database recovery

The database worker backs up the selected application database from the running container. Keep the ServerMon metadata database, encryption keys and engine images recoverable independently. Fleet configuration exports do not contain application data.

## Prepare storage and keys

On each host running a database worker, mount private, durable storage outside the database data tree. For example, mount the remote volume at `/mnt/recovery`, then create a host-specific subdirectory on the volume, owned by the service account with mode 0700. Set these variables in the protected service environment and restart the worker.

| Variable                             | Value                                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `SERVERMON_DATABASE_BACKUP_ROOT`     | Existing absolute directory such as `/mnt/recovery/node-02`. Use a real directory that disappears if the mount is lost. |
| `SERVERMON_DATABASE_BACKUP_KEY`      | Independent 32-byte key in hex. Generate with `openssl rand -hex 32` in a private session.                              |
| `SERVERMON_DATABASE_BACKUP_OLD_KEYS` | Optional comma-separated historical hex keys needed for retained backups.                                               |
| `SERVERMON_DATABASE_KEY`             | Separate host key used for credentials and operation payloads.                                                          |

Configure the service to depend on the mount. The worker cannot distinguish local storage from a remote mount. Provision access controls and independent storage snapshots so compromise or deletion on the node cannot destroy every copy. Escrow keys separately from the archive. To rotate, move the previous backup key to the old keys list, install a fresh key, restart and verify both a new backup and a restore of an older backup. Keep each old key through the retention window of all copies, including independent snapshots.

Each source ID has its own directory. Preserve both the `.enc` archive and the matching `.json` manifest. The manifest includes cleartext database name, tool and version, timestamps, recovery evidence, ciphertext size and SHA-256, authenticated with HMAC-SHA-256. The archive uses AES-256-GCM with a distinct HKDF-derived key per UUID and individually authenticated 1 MiB frames. The worker verifies the entire archive before publishing a manifest and before import. During import it authenticates each frame again. Incomplete archives without a manifest and temporary `.part` files are ignored. Investigate orphan files only when the worker is idle.

## Schedule and consistency

In Databases, open the instance recovery controls. Use a manual backup to validate configuration, then configure an interval of 1–168 hours. Zero disables scheduled backups. The monitor checks running, idle instances roughly once a minute and schedules a backup when the interval has elapsed since the last success. The default retention is **seven successful copies per instance**, including manual and lifecycle backups. New copies can displace older ones during repeated deployments. Monitor the last success, operation failures, storage capacity and availability independently.

| Engine     | Snapshot and write impact                                                                                                                                                                                                                                                                                                                    |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL | `pg_dump` custom-format transaction snapshot. Avoid concurrent schema changes. Restore runs as the application user in a single transaction without previous ownership or grants.                                                                                                                                                            |
| MySQL      | `mysqldump` locks the selected database's tables. Plan for blocked writers, pause schema changes and verify routines, events and definers in a drill.                                                                                                                                                                                        |
| MongoDB    | `mongodump` runs under an administrative fsync lock. This pauses writes across the instance. An in-container exit handler unlocks after the dump. After interruption, check writes and lock state before retrying. If a lock remains, have the administrator confirm ownership before issuing `db.fsyncUnlock()` once in the admin database. |

Plan for a maintenance window. The client command timeout is one hour and the MongoDB dump/import command timeout is 55 minutes. Test the largest workload against the real storage path. Only the application database and objects accessible to the application account are covered. Inventory external roles, extensions, dependencies and server configuration separately. Recreate additional readers after restore. These are discrete logical snapshots. No WAL, binary log or oplog replay is performed. Start and completion times bound the capture window. Use an application transaction marker to measure the latest recovered write.

## Restore drill and cutover

1. Record a committed marker before the backup. Wait for the backup job to succeed and record its UUID.
2. Choose **Restore** on the source, select the recovery point and provide a new instance name, unused port and fresh password. The worker provisions a separate loopback-only instance with the same engine, version, database and username. A retired source can be restored. The job uses the source metadata record and backup files, so the original container need not be running.
3. Wait for successful import and an authenticated application probe. The signed manifest records the latest successful probe time and elapsed verification/import milliseconds. Measure full recovery time separately, including provisioning, validation and cutover. Treat a failed destination as untrusted and keep it isolated.
4. Download the new CA and verify the marker, newest transaction, row counts, constraints, indexes and application permissions over TLS. Check that old credentials fail. Keep the original volume until the rollback window has passed.
5. For cutover, stop writes, drain sessions, take and restore a final snapshot, verify it and switch clients explicitly. Keep the previous writer fenced. Reopening it after writes on the new instance requires reconciling those writes first. Retiring a running source takes another backup. Purge requires a successful restore of the newest point and a fresh integrity check.

### Automatic purge verification

For a retired deployment, the host worker checks the newest recovery point. If no restore has succeeded for that point, the worker starts a disposable container from the pinned image with fresh credentials, TLS, no network and no published port. The temporary data uses the same storage volume as the retired instance. Allow space for the restored database and resources for one extra container. No managed copy is created.

The worker restores the archive, verifies login, removes the temporary container and files, and verifies the newest archive again before removing the original. A failed restore or cleanup blocks deletion. If a worker interruption leaves a `.purge-drill` directory, check the operation lease, container ID, ownership labels and mounts before cleaning up. Never delete the original data directory to clear this guard.

Purge retains encrypted backups but removes the instance metadata needed by the restore UI. Preserve the metadata and keys separately if future recovery is needed. Update the database host before relying on automatic verification.

If a host is lost, fence the old worker and restore its ServerMon metadata, host keys and backup mount on a replacement with the same ownership context before starting recovery. Restore from the original instance record into a fresh target. Automatic cross-node failover and importing an orphan archive through the UI are unavailable.

## Live checks

Use a disposable Docker environment with the supported images available, local bind mounts, OpenSSL and enough space for temporary volumes. Run from the repository root.

```sh
DATABASE_RECOVERY_DOCKER=1 pnpm test src/lib/databases/backup.integration.test.ts
DATABASE_JOBS_DOCKER=1 pnpm test src/lib/databases/jobs.integration.test.ts
```

The first test writes a marker, removes each source and its anonymous volume, and imports into a fresh TLS-enabled container. The second uses separate temporary MongoDB metadata and exercises the PostgreSQL job lifecycle. Run a separate disaster recovery drill against the actual remote mount, service identity and escrowed keys.
