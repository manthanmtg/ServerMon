# Managed databases

ServerMon runs one Docker container per database. Supported versions are PostgreSQL 15, 16 and 17, MySQL 8 and 9, and MongoDB 7 and 8. New instances require native TLS and publish a single private port on the database host's IPv4 loopback address. Enable a hub TCP listener separately for remote applications.

```text
Operator → hub Databases → authenticated control channel → node worker → Docker
Client → orders.db.example.com:15432 on hub → mTLS stream → node 127.0.0.1:5432 → PostgreSQL
         └────────────── native TLS verified by the client against the database CA ────────┘
```

The node opens both connections outbound. The gateway runs inside the ServerMon process and forwards TCP. Web routes, FRP and the browser Explorer are independent. A hub outage interrupts remote clients. Applications on the database host can still use the private port.

## First deployment

1. Use a full ServerMon installation with a local Docker daemon, Docker CLI and OpenSSL on each database host. Run one ServerMon process per host with startup jobs enabled. Use distinct MongoDB metadata stores on different machines. Protect the web UI with HTTPS and restrict host and Docker access to trusted administrators.
2. Set `SERVERMON_DATABASES_ROOT` to a durable absolute host directory, default `/var/lib/servermon/databases`. Use an owner-only directory, a real path without symlinks, and storage accessible to Docker bind mounts. Set `SERVERMON_DATABASE_KEY` to a unique 32-byte key in hexadecimal on each database host. Generate it using `openssl rand -hex 32` in a private session. Save it in a secret manager and escrow it independently of the metadata. Replacing it without migrating encrypted data makes credentials and pending commands unreadable.
3. Configure a separate mounted backup directory and independent key using the [recovery guide](database-recovery.md). Test access as the service account. Back up the metadata store and host configuration independently. A backup is also needed for redeploying an existing instance, certificate renewal, transferring ownership, publishing and retiring a running database.
4. For remote placement, pair the Fleet agent, configure the two full ServerMon installations using the [gateway guide](database-gateway.md) and restart them. The tunnel uses a separate operator-issued CA. Leave the gateway bind address unset for private-only management. Confirm that the paired node is current, outside maintenance and visible in the hub's Databases target selector.
5. Sign in as an active admin and choose the target **before** selecting **New Database**. Set the version, local port, CPU and memory limits, application database and account. Save the password in a secret manager. Give the database the future client DNS name if you plan to publish it. This adds a certificate identity only. Schedule backups at an interval appropriate for the workload. MySQL and MongoDB backups can block writes.
6. Create the draft, deploy it, and check **Health** for an authenticated login, the observed socket, certificate expiry, disk space and latest recovery point. **Network & TLS** provides the CA download and native client command. Distribute the CA over an authenticated channel and verify the server identity. Use **Users** for password rotation and the optional read-only account. Existing sessions may persist after a password change.
7. Use **Recovery** to make a backup and restore a fresh private copy. Verify application data and permissions. Before publication, remove any historical forwards, configure DNS and the hub firewall, then use **Network & TLS → Publish through hub**. Supply a dedicated port and explicit client CIDRs. Test allowed and denied clients from outside the hub. **Disable endpoint** closes sessions and leaves the database running.
8. For a local managed instance on a configured node, verify tunnel connectivity first. **Lifecycle → Transfer to paired hub** takes a backup and changes management ownership in place. Only the hub will manage it afterwards. For interactive local administration see [isolated Explorer](database-explorer.md). Explorer is unavailable on Fleet-owned instances.

## Permissions

ServerMon checks the current active admin record for requests. By default all active admins have all database permissions. Optionally set `SERVERMON_DATABASE_ACCESS` on the installation serving the UI to a JSON object keyed by the admin's 24-character lowercase user ID. Changes require restarting the service. For example

```json
{
  "0123456789abcdef01234567": ["view", "operate"],
  "abcdef0123456789abcdef01": [
    "view",
    "operate",
    "publish",
    "restore",
    "rotate",
    "purge",
    "explore"
  ]
}
```

All scopes require `view`. Missing admins are denied when configured. Malformed policy blocks access. Keep an authorized operator available to revoke endpoints. This policy restricts the Databases API. Host access, Docker and other administrative tools must be secured separately. The node trusts the paired hub to authorize its remote operators.

| Permission | Allows                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------- |
| view       | List, inspect, read recovery metadata and download the public CA                            |
| operate    | Create, deploy, check, start, stop, restart, renew TLS, schedule or take backups and retire |
| publish    | Publish or revoke a hub endpoint. Ownership transfer also requires operate                  |
| rotate     | Rotate the app credential and manage the read-only user                                     |
| restore    | Create a private copy from a backup                                                         |
| purge      | Permanently remove retired data after recovery checks                                       |
| explore    | Open and control an isolated local Explorer with application account privileges             |

Publication, transfer, manual certificate renewal, credential changes, restore, retirement and purge require a login within the last 15 minutes. Sign in again after upgrading if an older session lacks the login time. Revocation remains available without a fresh login.

## Operations and failure handling

- A job acknowledgement means the target persisted the command. Poll the instance for completion. The API accepts a UUID `Idempotency-Key` for jobs and a revision in the action body. Retrying the current command with the same actor, content and key returns its operation ID. Recent older keys are rejected. After an ambiguous response, refresh status before retrying. Create, publish and revoke are separate operations.
- The worker serializes jobs and renews the running lease every 30 seconds. An expired lease marks a job interrupted. Inspect the actual container, volume, generation, TLS and last stage before recovery. Use **Check now** for interrupted credential or simple runtime operations. For interrupted deploy, retirement, transfer, purge or restore, preserve the original files and metadata, fence the previous worker and reconcile manually. Failed restore destinations remain isolated.
- Health checks run in bounded batches about once a minute. Observations older than three minutes lose healthy status. The monitor schedules leaf renewal inside 30 days of expiry. Renewal uses a backed-up container replacement and can interrupt sessions. Plan maintenance for manual renewal and independent CA rotation well ahead of expiry. A host generates an instance-specific CA and retains its signing key outside the containers. Back up that directory securely.
- Alert externally on unavailable targets, failed or interrupted jobs, stale observations, certificate deadlines, disk pressure, overdue backups, recovery drill age and blocked gateways. Budget backup time and monitor queue length under load. Size recovery objectives from actual restore drills.
- Before retirement, disable endpoints, stop application writes, verify that the instance is running and take a final recovery point. Retirement retains files. Purge of deployed data requires a restore drill of the newest backup and the exact instance name. Preserve the metadata independently before purging because the restore UI needs the source record.

## Existing installations and rollback

Legacy records remain visible for inspection. Their old bindings, stored secrets, logs, volumes, sidecars and Fleet forwards are left in place. Check actual listeners, remove unintended exposure, restrict access to historical logs and rotate any exposed credentials. Do not attach new containers to unverified existing data directories. Stop legacy Explorer containers after verifying ownership.

Take and test an independent native backup, provision a separate private managed instance, and import through the engine's native tools with compatible ownership and versions. Verify counts, integrity, TLS and application behavior. Quiesce writes for the final cutover. Keep the old instance fenced until rollback is no longer needed. After writes on the new instance, reconcile them before reverting. Revoke new gateways before rolling back software and preserve the new metadata and keys. Older code cannot safely manage these records.

This deployment has one writer, one data host and one hub. Logical recovery points and manual cutover are supported. Continuous log archiving, point-in-time replay, managed replica provisioning, automatic promotion, leader fencing, redundant gateways, online major-version upgrades and automatic CA rotation are outside the current implementation.

## Verification

Use a disposable Docker environment with bind mounts, supported engine images and OpenSSL. The gateway suite uses isolated loopback listeners, test DNS answers, separate native client containers and an outbound mTLS tunnel. Run staged multi-host checks with real DNS, firewall, service identity and backup storage before opening production access.

```sh
DATABASE_ENGINE_DOCKER=1 DATABASE_GATEWAY_DOCKER=1 DATABASE_RECOVERY_DOCKER=1 DATABASE_JOBS_DOCKER=1 pnpm test databases --maxWorkers=2 --reporter=default
pnpm exec playwright test e2e/databases.spec.ts --project chromium
pnpm format:check
pnpm check
```
