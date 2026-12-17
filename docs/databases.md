# Managed databases

ServerMon runs one Docker container per database. Supported versions are PostgreSQL 15, 16 and 17, MySQL 8 and 9, and MongoDB 7 and 8. New instances require native TLS and publish a single private port on the database host's IPv4 loopback address. Enable a hub TCP listener separately for remote applications.

```text
Operator → hub Databases → authenticated control channel → node worker → Docker
Client → orders.db.example.com:15432 on hub → mTLS stream → node 127.0.0.1:5432 → PostgreSQL
         └──── public TLS to ServerMon on the node ─────┘    └── private TLS ──┘
```

The node opens both connections outbound. The gateway runs inside the ServerMon process and forwards TCP. Web routes, FRP and the browser Explorer are independent. A hub outage interrupts remote clients. Applications on the database host can still use the private port.

For terminal and automation workflows, see [Manage databases on a Fleet node](cli.md#manage-databases-on-a-fleet-node).

## Find a database on the hub or its host

On the hub, **Databases → All machines** combines local databases with those managed through connected Fleet hosts. Each card identifies its host. Choose **Create on** in the new database form to set the destination and preview that host's storage path. An unavailable host is excluded from totals and a partial inventory warning identifies enrolled hosts that could not be queried.

On a Fleet host, **This machine** includes both locally managed databases and databases managed by its paired hub. Expand a **Managed by** card to inspect resource usage, health, storage, backup history and the hub endpoint. Use the hub for changes. On automatically enrolled hosts, **Manage on** opens the paired hub with this machine selected. Local CLI `list databases` and `get databases <id>` also include these read-only records.

The hub reports its hostname and this host's listener details every ten seconds over the authenticated database tunnel. The node discards endpoint status on disconnect or after 30 seconds without an update. An older hub also produces **Endpoint status unavailable**. The page refreshes automatically, so changes can take another 30 seconds to appear.

## Choose the data directory

In **Databases → New Database**, the **Data directory** field shows the default on the selected deployment host. Leave it blank to use that default. The host reads `SERVERMON_DATABASES_ROOT` from its service environment (normally `/etc/servermon/env` on Linux). If unset, the default is `/var/lib/servermon/databases`. There is no separate global dashboard setting. Changing this variable does not migrate existing files and can make earlier deployments unavailable.

For a specific database, enter an existing absolute path such as `/data/` on the selected machine. ServerMon creates `/data/<instance-id>/data` at deployment and keeps the TLS and bootstrap files inside the same private instance folder. Purging an instance removes its folder and preserves siblings. The host must have the disk mounted, ServerMon must be able to write there and Docker must be able to bind it. On Linux, use a directory owned by the service user with mode `0700`. Avoid symlinks, writable shared ancestors, other instance folders and overlapping backup paths. Keep the mount available across restarts.

Use `--data-root /data` for CLI creation or restore, or `dataRoot` in a JSON request. A restore creates a separate copy, using the destination host's default if the field is blank. To move existing data, restore to the new location and verify the copy before switching clients. Update both Hub and Fleet ServerMon before selecting custom storage.

## Enable database hosting from Fleet

1. Update the hub, Fleet agent and full ServerMon app to a version with database hosting. Use separate MongoDB metadata stores. If the node only has the agent, install the full app from **Fleet → machine → ServerMon** first. The agent must be paired over HTTPS. Keep the node online and outside maintenance.
2. Sign in to the hub as an active admin with **view**, **operate** and **publish**. Hosting changes require a login within 15 minutes. Select **Fleet → machine → ServerMon → Enable database hosting**. Read the host access and restart confirmation. Schedule the first setup when a restart of the node's ServerMon service is acceptable.
3. Wait for **ready**. Setup may take several Fleet heartbeats, especially if packages must be installed. The hub and node use the existing HTTPS connection for enrollment and establish an outbound WebSocket tunnel with mutual TLS. You do not need to edit environment files, distribute certificates or open a dedicated tunnel port on a standard installation.
4. Click **Manage databases**. Check the selected deployment host and follow steps 5–8 below. Existing local instances remain local until deliberately transferred.
5. For remote clients, choose **Hub interface → Configure gateway** on the hosting card. This selection is shared by all managed database endpoints on this hub. The gateway does not open a database port until you publish an individual instance. Read the [network and DNS requirements](database-gateway.md#publish-and-verify) first.

Automatic setup supports a single Linux systemd installation with the standard root Fleet agent, a healthy local bridge, an active ServerMon service and a writable data directory. The hub needs OpenSSL 3 or newer and a trusted HTTPS certificate. The agent checks Docker and OpenSSL. It can install missing packages using apt on Debian and Ubuntu and start Docker. On other Linux distributions provide the prerequisites before enabling. The service gains Docker access through a service-specific systemd override. Treat Docker access as host administration. No shell commands or package names come from the dashboard.

The default data directory is `/var/lib/servermon/databases`. Unless backup storage is already configured, setup creates `/var/lib/servermon/database-backups` on the same host. **A local backup cannot recover a lost machine.** Arrange independent backups and key escrow before production. See [recovery](database-recovery.md) for how to use a durable remote mount. Configure an interval when creating a database. The default interval of zero disables scheduled backups.

### Troubleshooting and removal

- **Waiting for heartbeat or upgrade** — verify both the agent and full app are updated, the Fleet heartbeat is current and the bridge can read the app's status. The agent-only and manually configured tunnel setups remain separate.
- **Connection pending** — check HTTPS trust, WebSocket forwarding, clocks, the service restart and agent logs. See [automatic transport](database-gateway.md#automatic-transport) for the upgrade path. **Retry setup** keeps the existing keys. Inspect a changed pairing or public key before approving another enrollment.
- **Storage or package failure** — check package repositories, Docker service status, service permissions and free space. A configured backup mount must already exist. Correct the reported problem and choose **Retry setup**. The installer leaves existing manual tunnel settings untouched.
- **Disable hosting** stops hub control, closes the node's hub database endpoints and asks the agent to remove its active tunnel credentials on the next heartbeat. Databases, data, keys, backup schedules, installed packages and service permissions remain in place. Existing Fleet-owned databases become manageable again on re-enrollment. Confirm the state of all hub listeners after a failure.
- The agent keeps the generated encryption keys in the root-only `/etc/servermon/database-hosting/env` file. Escrow these separately along with any manually supplied keys from `/etc/servermon/env`. The systemd override is `/etc/systemd/system/servermon.service.d/70-database-hosting.conf`. Keep these files and the instance-specific CAs through upgrades and recovery.

## Local or manually configured deployment

1. Use a full ServerMon installation with a local Docker daemon, Docker CLI and OpenSSL on each database host. Run one ServerMon process per host with startup jobs enabled. Use distinct MongoDB metadata stores on different machines. Protect the web UI with HTTPS and restrict host and Docker access to trusted administrators.
2. Set `SERVERMON_DATABASES_ROOT` to a durable absolute host directory, default `/var/lib/servermon/databases`. Use an owner-only directory, a real path without symlinks, and storage accessible to Docker bind mounts. Set `SERVERMON_DATABASE_KEY` to a unique 32-byte key in hexadecimal on each database host. Generate it using `openssl rand -hex 32` in a private session. Save it in a secret manager and escrow it independently of the metadata. Replacing it without migrating encrypted data makes credentials and pending commands unreadable.
3. Configure a separate mounted backup directory and independent key using the [recovery guide](database-recovery.md). Test access as the service account. Back up the metadata store and host configuration independently. A backup is also needed for redeploying an existing instance, certificate renewal, transferring ownership, publishing and retiring a running database.
4. For manual remote placement, pair the Fleet agent, configure the two full ServerMon installations using the [gateway guide](database-gateway.md) and restart them. The tunnel uses a separate operator-issued CA. Leave the gateway bind address unset for private-only management. Confirm that the paired node is current, outside maintenance and visible in the hub's Databases target selector.
5. Sign in as an active admin and choose the target in **Deployment host** or in **New Database → Create on**. Select **Get a port** or enter a port. The green check confirms current availability on the selected host. Creation rechecks the port. Set the version, CPU and memory limits, application database and account. Save the password in a secret manager. Give the database the future client DNS name if you plan to publish it. This adds a certificate identity only. Schedule backups at an interval appropriate for the workload. MySQL and MongoDB backups can block writes.
6. Create the draft, deploy it, and check **Health** for an authenticated login, the observed socket, certificate expiry, disk space and latest recovery point. **Network & TLS** provides the native client command and the CA for private connections. New public endpoints default to [Let’s Encrypt](database-gateway.md#endpoint-certificates). Use **Users** for password rotation and the optional read-only account. Existing sessions may persist after a password change.
7. Use **Recovery** to make a backup and restore a fresh private copy. Verify application data and permissions. Before publication, remove any historical forwards, configure DNS and the hub firewall, then use **Network & TLS → Publish through hub**. Select **Get a port** or leave the hub port blank. Supply explicit client CIDRs. Select **Allow all clients** only if you intend to accept login attempts from any reachable IP address. Test allowed and denied clients from outside the hub. **Disable endpoint** closes sessions and leaves the database running.
8. For a local managed instance on a configured node, verify tunnel connectivity first. **Lifecycle → Transfer to paired hub** takes a backup and changes management ownership in place. Only the hub will manage it afterwards. Use the hub’s **Explore** action to [browse Fleet data read-only](database-explorer.md). The isolated writable Explorer remains local.

## Permissions

For dashboard requests, ServerMon checks the current active admin record. [CLI commands](cli.md#manage-databases-on-a-fleet-node) use the standard Read, Write and Execute permissions. Review existing CLI grants before upgrading. By default all active admins have all database permissions. Optionally set `SERVERMON_DATABASE_ACCESS` on the installation serving the UI to a JSON object keyed by the admin's 24-character lowercase user ID. Changes require restarting the service. For example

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

All scopes require `view`. Missing admins are denied when configured. Malformed policy blocks access. Keep an authorized operator available to revoke endpoints. This policy restricts the browser Databases API. Host access, Docker and other administrative tools must be secured separately. The node trusts the paired hub to authorize its remote operators.

| Permission | Allows                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------- |
| view       | List, inspect, read recovery metadata and download the public CA                            |
| operate    | Create, deploy, check, start, stop, restart, renew TLS, schedule or take backups and retire |
| publish    | Publish or revoke a hub endpoint. Ownership transfer also requires operate                  |
| rotate     | Rotate the app credential and manage the read-only user                                     |
| restore    | Create a private copy from a backup                                                         |
| purge      | Permanently remove retired data after recovery checks                                       |
| explore    | Read local and Fleet previews and control the isolated local Explorer                       |

In the dashboard, publication, transfer, manual certificate renewal, credential changes, restore, retirement and purge require a login within the last 15 minutes. Sign in again after upgrading if an older session lacks the login time. Revocation remains available without a fresh login.

## Operations and failure handling

- For planned maintenance on a published instance, record the port, allowed networks and DNS settings first. Open **Network & TLS** and disable the endpoint before deploying, restarting, stopping, transferring or retiring the instance. This disconnects clients. The form retains the previous settings while the card stays mounted with the same hostname. Review the settings and republish manually after maintenance. Recheck DNS and TLS from an allowed client.
- A job acknowledgement means the target persisted the command. Poll the instance for completion. The API accepts a UUID `Idempotency-Key` for jobs and a revision in the action body. Retrying the current command with the same actor, content and key returns its operation ID. Recent older keys are rejected. After an ambiguous response, refresh status before retrying. Create, publish and revoke are separate operations.
- The worker serializes jobs and renews the running lease every 30 seconds. An expired lease marks a job interrupted. Inspect the actual container, volume, generation, TLS and last stage before recovery. Use **Check now** for interrupted credential or simple runtime operations. For interrupted deploy, retirement, transfer, purge or restore, preserve the original files and metadata, fence the previous worker and reconcile manually. Failed restore destinations remain isolated.
- Health checks run in bounded batches about once a minute. Observations older than three minutes lose healthy status. The monitor schedules private engine certificate renewal inside 30 days of expiry. Renewal uses a backed-up container replacement and can interrupt sessions. Plan maintenance for manual renewal and independent CA rotation well ahead of expiry. A host generates an instance-specific CA and retains its signing key outside the containers. Back up that directory securely.
- Alert externally on unavailable targets, failed or interrupted jobs, stale observations, certificate deadlines, disk pressure, overdue backups, recovery drill age and blocked gateways. Budget backup time and monitor queue length under load. Size recovery objectives from actual restore drills.
- Before retirement, disable endpoints, stop application writes, verify that the instance is running and take a final recovery point. Retirement retains files. Purge of deployed data requires the exact instance name. The host [automatically tests the newest backup](database-recovery.md#automatic-purge-verification) in a disposable container if that backup has never been restored. Preserve the metadata independently before purging because the restore UI needs the source record.

## Existing installations and rollback

Legacy records remain visible for inspection. Their old bindings, stored secrets, logs, volumes, sidecars and Fleet forwards are left in place. Check actual listeners, remove unintended exposure, restrict access to historical logs and rotate any exposed credentials. Do not attach new containers to unverified existing data directories. Stop legacy Explorer containers after verifying ownership.

Take and test an independent native backup, provision a separate private managed instance, and import through the engine's native tools with compatible ownership and versions. Verify counts, integrity, TLS and application behavior. Quiesce writes for the final cutover. Keep the old instance fenced until rollback is no longer needed. After writes on the new instance, reconcile them before reverting. Revoke new gateways before rolling back software and preserve the new metadata and keys. Older code cannot safely manage these records.

This deployment has one writer, one data host and one hub. Logical recovery points and manual cutover are supported. Continuous log archiving, point-in-time replay, managed replica provisioning, automatic promotion, leader fencing, redundant gateways, online major-version upgrades and automatic CA rotation are outside the current implementation.

## Verification

Use a disposable Docker environment with bind mounts, supported engine images and OpenSSL. The gateway suite uses isolated loopback listeners, test DNS answers, separate native client containers and an outbound mTLS tunnel. Run staged multi-host checks with real DNS, firewall, service identity and backup storage before opening production access.

```sh
DATABASE_HOSTING_DOCKER=1 DATABASE_JOBS_DOCKER=1 pnpm test databaseHosting jobs.integration managedTunnel --reporter=default
DATABASE_ENGINE_DOCKER=1 DATABASE_GATEWAY_DOCKER=1 DATABASE_RECOVERY_DOCKER=1 DATABASE_JOBS_DOCKER=1 pnpm test databases --maxWorkers=2 --reporter=default
pnpm exec playwright test e2e/database-hosting.spec.ts e2e/databases.spec.ts --project chromium
pnpm format:check
pnpm check
```
