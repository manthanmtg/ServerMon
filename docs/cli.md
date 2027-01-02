# ServerMon CLI

The CLI supports named contexts for switching between ServerMon instances. Use it to monitor instance health, fleet nodes, apps, custom endpoints, Python environments, disk usage, processes, Script Runner, and AI Runner.

## Install

Install the CLI from a running ServerMon instance — no source checkout and no package manager needed. Node.js 20 or newer is the only requirement on your machine.

```sh
curl -fsSL https://servermon.example.com/cli/install.sh | sh -s -- https://servermon.example.com
```

The installer downloads the self-contained CLI bundle served by that instance, verifies its published SHA-256 checksum, installs it under `~/.local/share/servermon`, and creates a launcher at `~/.local/bin/servermon`. Override the locations with `SERVERMON_CLI_HOME` and `SERVERMON_CLI_BIN`. `servermon --version` reports the installed client version.

Inspect the published version, checksums, and exact commands before installing:

```sh
curl -fsSL https://servermon.example.com/api/cli/install-info
```

The same install, usage, and update commands are available in the web UI under **Settings → CLI access** — the info button in the card opens them with this instance's URLs filled in.

`/api/cli/bundle` is a redirect entrypoint that always points at the current build, and the versioned asset under `/cli/` can be downloaded directly. To update an installed CLI, run `servermon update-self`; the install one-liner also works and keeps saved contexts. A deployment can point `SERVERMON_CLI_BUNDLE_URL` at an internal mirror.

### Development

From a ServerMon source checkout with the project dependencies installed, run `./scripts/servermon --help`. Add the checkout's `scripts` directory to your `PATH` to run it as `servermon` from any directory. When a change alters the served bundle, bump the package version and `CLI_CLIENT_VERSION` together, then run `pnpm cli:build`. Commit the new versioned bundle and checksum with the source change. The release contract rejects a changed bundle published under the previous version.

Use `servermon COMMAND --help` for command-specific options, such as `servermon auth login --help`.

If a command, resource, or action is unknown, the CLI suggests close matches from its supported
command and action catalog when it can identify them. For example, `servermon reboot` suggests
`servermon run system reboot -y`, while misspelled resource or action names show the corrected
command form. Suggestions include required inputs and confirmation flags; they are guidance only,
and actions run only when you enter a suggested command. JSON errors expose suggestions in
`error.fields` for agents.

On the instance you want to connect to, sign in as an administrator and open **Settings → CLI access**. Give the token a name, choose a 30- or 90-day expiry, select its permissions, and click **Create token**. Copy it when it appears and paste it at the CLI login prompt, or save it in your automation secret manager. Each token is revealed once.

**Read**, **Write**, and **Execute** are independent permissions on one instance token. Select Read for read-only access, or combine it with Write and Execute. Each command requires its declared permission. Script metadata and schedule changes require Write. Opening interactive shells on the instance or Fleet nodes, managing script definitions, viewing script source or run output, running or stopping scripts, rebooting the host, and deploying, rolling back, or deleting apps require Execute.

Use the same panel to check expiry and permissions, rotate a token, revoke access, or remove an expired or revoked entry. Rotating issues a replacement with the same lifetime and permissions. Rotation and revocation invalidate the previous credential on its next request. Tokens issued before permission selection retain their read access.

### Environment token

Server configuration also supports a read-only token for provisioning without the browser. To set it up, generate a token and its SHA-256 digest in a private terminal.

```sh
node -e 'const {randomBytes,createHash}=require("node:crypto"); const token="servermon_pat_"+randomBytes(32).toString("base64url"); console.log(token); console.log("SERVERMON_CLI_TOKEN_SHA256="+createHash("sha256").update(token).digest("hex")); console.log("SERVERMON_CLI_TOKEN_EXPIRES_AT="+new Date(Date.now()+30*86400000).toISOString())'
```

Put the two `SERVERMON_CLI_*` lines in the server's runtime environment (`/etc/servermon/env` in a standard production install, `.env.local` in local development) and restart ServerMon. Store the token itself in your secret manager. Each instance can accept one environment token alongside its Settings-managed tokens. Change or remove the environment digest and restart to revoke that credential.

## Contexts

```sh
servermon auth login --browser --context prod --server https://servermon.example.com
servermon auth login --device --context remote --server https://servermon.example.com
servermon auth login --context staging --server https://servermon-staging.example.com
servermon context list
servermon auth status --context prod
servermon list fleet.nodes --context prod --filter status offline
servermon --context staging run system health
servermon auth logout --context staging
```

`auth login` supports three sign-in flows:

- **`--browser`**: Starts a one-time loopback receiver on `127.0.0.1` and opens `/cli/link` in your local browser. Once you approve the token name, expiry, and permissions as an administrator, the plaintext token is delivered directly to the CLI and never displayed.
- **`--device`**: For SSH sessions or machines without a local browser. Prints a verification URL (`/cli/device`) and a short code (`ABC-123`). Open that URL in any browser (on your laptop or phone), sign in as an administrator, and approve or deny. The server seals the minted token with AES-256-GCM until the CLI picks it up once via polling.
- **Manual / pipe**: Without `--browser` or `--device`, `auth login` prompts with echo disabled and validates the token before saving. Pass `--token-stdin` to read it from a pipe.

Saved credentials live in separate mode-0600 files under `${XDG_CONFIG_HOME:-$HOME/.config}/servermon/contexts/`.

An explicit `--context NAME` selects only that saved credential. Without `--context`, the CLI uses the `SERVERMON_SERVER` and `SERVERMON_TOKEN` environment pair when present, then the saved `default` context. Both environment values must be supplied together. Remote instances require HTTPS. Loopback HTTP works for local development.

## Interactive shell

Use CLI 0.1.33 or later with an updated ServerMon instance. Both the instance shell and Fleet shells require **Execute**. Existing tokens with Execute work immediately. Read is only needed to list nodes.

```sh
servermon auth login --browser --context prod --server https://servermon.example.com
servermon --context prod terminal
servermon --context prod terminal --node web-01
```

Without `--node`, the shell uses the instance's terminal settings, including the configured login user. Without a login user it runs as the service account. With `--node`, supply a Fleet slug or ID. The Hub must have Fleet orchestrators enabled and the agent's terminal bridge must be reachable through FRP. The shell runs as the agent account. Either account may be root. A failed node selection never opens a shell on the Hub.

Run from an interactive terminal. Window resizes and Ctrl+C go to the remote shell. Use `exit` or Ctrl+D to close it. The CLI returns the shell exit status. Disconnecting ends the session. Use `tmux` on the target for work that needs to survive disconnects. The instance's terminal idle timeout applies to CLI sessions. Token expiry closes the connection and ServerMon checks for rotation and revocation every 15 seconds.

The CLI exchanges the token at `POST /api/cli/v1/terminal` for a single-use ticket valid for 30 seconds. The proxy must forward WebSocket upgrades on `/api/socket/`. No SSH listener is required.

## Terminal dashboard

```sh
./scripts/servermon --context prod tui
```

The dashboard opens in an interactive terminal. The selected context supplies the server and token. The token's read access determines which views appear. Overview shows live host health, CPU, memory, uptime, and database status. Fleet, Script Runner, AI Runner and Databases provide paginated lists with record details. Use `servermon tui --node fleet-01` to select a database host. The TUI is read-only.

Switch views with **Tab**, the left and right arrows, or the displayed number. Use **↑/↓** to select a row, **Enter** for details, **Esc** to go back, and **p/n** to page. Press **r** to refresh or **q** to quit. Overview refreshes every 15 seconds.

## Discovery and input

```sh
servermon --context prod modules
servermon --context prod describe fleet.nodes list
servermon --context prod get fleet.nodes web-1
servermon --context prod run fleet.nodes metrics web-1 --format json
printf '%s\n' '{"status":"offline","limit":20}' |
  servermon --context prod list fleet.nodes --input - --format json
```

`describe` shows the action's input schema. Use flags and positional arguments or supply the complete input as a JSON object with `--input FILE` or `--input -`. The default size limit is 128 KiB. AI Runner actions that accept larger inputs publish their byte limit as `inputLimit` in discovery.

Paginated lists default to 50 records and accept up to 100. Follow `meta.nextCursor` with `--cursor` until it is null, keeping the same resource and filters. Each request reflects the current data. The node `status` uses ServerMon's computed fleet status. Metrics can be null before the first sample. Use `capturedAt` to check how recent a sample is.

For `fleet.nodes`, the `status` filter accepts `online`, `offline`, `connecting`, `degraded`, `maintenance`, `disabled`, `unpaired`, or `error`. The `metrics` action returns the node slug and its latest heartbeat sample: `cpuLoad`, `ramUsedBytes`, `uptimeSeconds`, and `capturedAt`. Individual measurements may also be null. The timestamp is in UTC; memory is in bytes and uptime is in seconds.

## Apps, endpoints, and Python environments

These commands require a token with **Read**. Lists are paginated. Apps and endpoints use slugs for lookup. Python environments use the ID from the list.

```sh
servermon --context prod list apps --filter status running
servermon --context prod get apps storefront
servermon --context prod list endpoints --filter method POST --filter type webhook
servermon --context prod get endpoints billing-hook
servermon --context prod list python-environments --format json
# Replace environment-id with an id from data in the list response.
servermon --context prod get python-environments "environment-id" --format json
```

Apps report their stored deployment status, domain, port, TLS setting, and last deployment time. Endpoints show their method, type, enabled state, execution count, and last response status. Python environments are limited to the ServerMon host and listed in name order. Each summary shows its `id`, active Python version, latest build stage, and total revision disk usage in bytes. If the desired environment is not on the first page, pass the response’s `meta.nextCursor` to the list command with `--cursor` until it is null. The detail action accepts the `id`, not the environment name, and includes revision history, newest first.

## Manage databases on a Fleet node

Use CLI 0.1.27 or later with an updated Hub. Point your context at the Hub. A paired machine needs the Fleet agent and the full ServerMon service. Check the [hosting requirements and backup storage](databases.md#enable-database-hosting-from-fleet) before enabling it. Setup may install packages and restart the node's ServerMon service.

Use the same CLI token as other modules. **Read** covers inspection, **Write** covers database creation and **Execute** covers hosting, deployment, publication and lifecycle actions with `--yes`. Waiting for completion also needs Read. Existing tokens work without account linking or browser approval. Review existing grants before upgrading, including automation tokens. The dashboard's per-admin policy and recent sign-in checks apply to browser sessions.

### Enroll and deploy

The default target is the Hub. Repeat `--node` with the Fleet slug or immutable ID for each remote command. Database selectors accept a name, slug or ID. Use IDs for automation. The following example uses an interactive terminal.

```sh
servermon run fleet.nodes database-hosting fleet-01
servermon run fleet.nodes enable-database-hosting fleet-01 --yes --wait
servermon create databases --node fleet-01 --name orders --engine postgres --version 17 \
  --username orders_app --database orders --hostname orders.db.example.com \
  --memory 2048 --cpus 2 --backup-hours 24
servermon run databases deploy orders --node fleet-01 --yes --wait
servermon run databases health orders --node fleet-01 --yes --wait
servermon list databases --node fleet-01
servermon get databases orders --node fleet-01 --ca-file orders-ca.pem
```

Add `--data-root /data` to create or restore under an [existing directory on the selected host](databases.md#choose-the-data-directory). ServerMon assigns `/data/<instance-id>/data` to the new instance. Omit the option to use the host default. Check the resulting `dataPath` with `get databases`.

Choose `postgres`, `mysql` or `mongo`. Omit `--version` or `--port` for template defaults. Creation reserves a private TLS instance. Deployment starts it. The CA exporter requires a new path. Keep this CA for private connections. Passwords are entered twice without echo. In automation, pipe a JSON object containing the `password` field from your secret manager to `--input -`, or use `--input FILE` with a protected file. Each field can be supplied only once. Use `--format json` for structured output and `servermon describe databases restore` for input schemas.

For Fleet enrollment, `--wait` is supported by `enable-database-hosting` and `retry-database-hosting`. It requires Read as well as Execute and accepts `--timeout` in seconds (1–86400, default 600). If waiting times out or enrollment needs attention, inspect the node and correct the reported problem before retrying setup:

```sh
servermon run fleet.nodes database-hosting fleet-01
servermon run fleet.nodes retry-database-hosting fleet-01 --yes --wait
```

Retry setup keeps the existing keys. Inspect a changed pairing or public key before approving another enrollment; see the [hosting troubleshooting guide](databases.md#enable-database-hosting-from-fleet).

Database jobs return an operation ID. Use `--wait` with Read access and optionally `--timeout 900` (seconds, default 600). A timeout leaves the job running. Inspect the latest operation with `get databases`. For a retry, reuse the same UUID in `--idempotency-key` with the identical job while it remains the latest operation. Use `--revision` to reject stale updates. Transfer and purge can remove the source from view, so check the destination or inventory separately.

### Publish and revoke

Follow the [DNS, firewall and TLS checks](database-gateway.md#publish-and-verify). Select an actual Hub interface reported by `database-hosting` once, if the gateway is unconfigured. Replace the example IPs and hostname. The bind address is shared across the Hub. Take a backup and verify health before publication. Repeat `--allow` for each permitted network. Only use `--allow all` if every client that can reach the listener should be able to attempt authentication. This option cannot be mixed with CIDRs. TLS and database authentication remain required.

New endpoints default to `--tls-mode letsencrypt`. Review [Certbot requirements and client compatibility](database-gateway.md#endpoint-certificates) first. Choose `--tls-mode private` for database CA trust and use `--ca-file ca.crt` when exporting the client settings. Existing listeners keep their original trust mode until republished.

```sh
servermon run fleet.nodes database-gateway fleet-01 --bind 192.0.2.15 --yes
servermon run databases backup orders --node fleet-01 --yes --wait
servermon run databases publish orders --node fleet-01 --hostname orders.db.example.com \
  --port 15432 --allow 203.0.113.10/32 --yes
servermon list databases.endpoints
servermon run databases revoke orders --node fleet-01 --yes
```

`list databases.endpoints` reads the hub’s published routes, including routes whose target is offline. Add `--node fleet-01` to filter by node, or `--node hub` for hub routes. The list is paginated: use `--limit` and follow `meta.nextCursor` with `--cursor`, keeping the same node filter, until it is null. Use the `nodeId` and `id` from the results for revocation during a node outage. Withdraw a route before stopping, restarting, redeploying, renewing, transferring or retiring its database.

### Automatic ports and database discovery

Use `servermon run databases gateway-port orders --node fleet-01` to find a free hub port. Add `--port 15432` to check a specific port. The check does not reserve the port. Omit `--port` at publication for automatic allocation. Choose `--srv manual` for a DNS record you create yourself or `--srv cloudflare` on a hub with Cloudflare DNS configured. Leave out `--srv` to use a direct connection. Enable or retry discovery on an existing listener with `configure-srv`.

```sh
servermon run databases publish orders --node fleet-01 --hostname orders.db.example.com \
  --allow 192.0.2.14/32 --srv manual --yes
servermon run databases configure-srv orders --node fleet-01 --srv manual --yes
servermon get databases orders --node fleet-01 --format json
```

Look for `data.connections.record.text` to configure DNS, `data.endpoint.srv.state` to check verification, and `data.connections.srvUri` for verified MongoDB connections. For PostgreSQL, export the client settings to new files and use libpq’s service name. Keep the working directory private.

```sh
servermon get databases orders --node fleet-01 --service-file pg_service.conf
PGSERVICEFILE=./pg_service.conf psql "service=servermon" -W
```

See [gateway setup and verification](database-gateway.md#connect-without-typing-a-port) for port selection, provider setup, DNS cleanup and client compatibility.

### Recovery and maintenance

List recovery points with a database name, slug, or immutable ID. The list requires **Read**;
each recovery point's `id` is the UUID to pass as `--backup-id` when restoring. Results default
to 50 per page; use `--limit` (up to 100) and follow `meta.nextCursor` with `--cursor` to see
additional results. Keep the same database and node when requesting the next page.

```sh
servermon list databases.backups --node fleet-01 --database orders
servermon run databases restore orders --node fleet-01 --backup-id "$BACKUP_ID" \
  --name orders-drill --port 55432 --yes --wait
servermon run databases configure orders --node fleet-01 --backup-hours 12 --yes --wait
servermon run databases rotate-password orders --node fleet-01 --yes --wait
servermon run databases renew-certificate orders --node fleet-01 --yes --wait
```

Restore creates a separate instance. Verify the recovered data and keep independent backups and escrowed keys. The same `run databases ACTION ID` syntax supports `set-reader`, `drop-reader`, `start`, `stop`, `restart`, `retire` and `purge`. Purge requires the exact `--confirm-name` and a successful restore drill of the newest recovery point. The database host automatically tests an unverified recovery point in a disposable container during purge. Check the instance status until the record disappears. Run `transfer` against the local ServerMon context on an enrolled node to hand an existing local database to its Hub. Hosting also supports `retry-database-hosting` and `disable-database-hosting`. Disabling withdraws the node's routes and preserves its data. The interactive database Explorer requires a browser session.

## Manage endpoints from the CLI

Create sends the complete record as JSON input (`--input FILE` or `--input -`, 128 KiB envelope cap — the model's full 100 KB script content fits). Supply `slug` to choose the identifier used by later commands; if omitted, it is generated from `name`. Update merges the patch over the stored record with the slug inside the input; slug renames stay in the web UI.

```sh
servermon --context prod create endpoints --input hook.json
printf '%s\n' '{"name":"Billing hook","slug":"billing-hook","method":"POST","endpointType":"webhook","webhookConfig":{"targetUrl":"https://example.com/hook"}}' |
  servermon --context prod create endpoints --input -
printf '%s\n' '{"slug":"billing-hook","timeout":5000,"enabled":false}' |
  servermon --context prod update endpoints --input -
servermon --context prod run endpoints enable billing-hook
servermon --context prod run endpoints disable billing-hook
servermon --context prod run endpoints duplicate billing-hook
servermon --context prod run endpoints delete billing-hook -y
```

Enable, disable, and duplicate require **Write**; delete requires **Execute** and explicit confirmation with `-y`.

### Endpoint execution history

`logs` requires **Read** and returns metadata pages — method, status code, duration, trigger source — with `--limit`, `--cursor`, and `--filter status success|error` until `meta.nextCursor` is null. Reading the full content of one execution (captured stdout, stderr, bodies, error) requires **Execute** and the log id from the metadata page.

```sh
servermon --context prod run endpoints logs billing-hook --limit 20
servermon --context prod run endpoints logs billing-hook --filter status error
servermon --context prod run endpoints output billing-hook --execution "$log_id"
```

Endpoints are invoked by their callers over HTTP at `/api/endpoints/<slug>`; the CLI manages them, it does not execute them.

`get apps` also includes the app's current release and its release history (id, status, and timestamps), newest first. Use a release id from this history as the rollback target.

## Manage apps from the CLI

Deploy, rollback, and delete queue an operation with the Apps worker, exactly like the buttons in the web UI. They require a token with **Execute** and explicit confirmation with `-y` or `--yes`, including in automation. The command returns the queued operation with its id, status, and phase.

```sh
servermon --context prod run apps deploy storefront -y
servermon --context prod run apps rollback storefront --release 20261208-101500-abc123 -y
servermon --context prod run apps delete storefront -y
```

Poll the operation with its id using Read access (`apps.operations` supports `get`; omit `--format json` in a terminal for a readable status table) until `status` is `succeeded`, `failed`, `cancelled`, or `unchanged`:

```sh
servermon --context prod get apps.operations op_0f6e4b1c-90ab-4c1e-8d2f-3f4a5b6c7d8e --format json
```

Deploy rebuilds the app from its latest local or git source, matching the deploy action in the web UI. Rollback reactivates a previous release; the release id comes from `servermon get apps <slug>`. Delete removes the app and its resources. Only one operation can run per app at a time; a conflict exits with code 6 and reports the active operation. When the Apps worker is unavailable, the command exits with code 9 and the operation is not queued.

## Disk and processes

These commands require **Read** and query the host serving the selected context. Disk lookups use the exact mount point from the list. SMART status and temperature depend on the host and device.

```sh
servermon --context prod list disk
servermon --context prod get disk /
servermon --context prod run disk health
servermon --context prod list processes --filter sort memory --limit 10
servermon --context prod list processes --filter search node
servermon --context prod get processes 421
servermon --context prod run processes summary
```

Process lists default to the top 50 by CPU usage and accept up to 100. Use `sort memory` to rank by resident memory. The `search` filter matches a case-insensitive name substring or an exact PID. Results reflect a snapshot of the host process table.

## Reboot the ServerMon host

Issue a token with **Execute** in **Settings → CLI access**. The command requires explicit confirmation with `-y` or `--yes`, including in automation.

```sh
servermon --context prod run system reboot -y
```

The selected ServerMon host reboots. The command reports `requested` when the reboot command succeeds and `simulated` in development and test mode. If the connection closes during a reboot request, check the host before retrying.

## Script Runner

On Linux, scripts run as the unprivileged `servermon-script` account. They can use Unix sockets, including the system bus, subject to socket permissions and service policies. Access to the Docker socket is not granted automatically; granting it gives scripts effectively root-level control of the host. Configure script environment variables in Script Runner, since it does not inherit the invoking user's environment.

These commands require a token with **Read**, like the other monitoring resources.

```sh
servermon --context prod run script-runner status
servermon --context prod list script-runner.scripts --filter language bash
servermon --context prod get script-runner.scripts "$script_id"
servermon --context prod run script-runner.scripts schedule "$script_id"
servermon --context prod list script-runner.runs --filter scriptId "$script_id" --filter status failed
servermon --context prod get script-runner.runs "$run_id" --format json
```

The script inventory includes ID, title, folder, language, and update time. The `language` filter accepts `bash`, `python`, or `node`. Run history includes status, timestamps, and exit code, with the newest entries first. Its `status` filter accepts `queued`, `running`, `succeeded`, `failed`, `stopped`, `timed_out`, or `interrupted`.

Both lists default to 50 records per page; use `--limit` to request up to 100. Follow `meta.nextCursor` with `--cursor` until it is null, keeping the same resource and filters for each page.

Use a token with Write permission to change a saved script's title or folder. Use an Execute token to request a stop for a queued or active run. For active runs, check `stopRequestedAt` and `status` to track the request.

```sh
servermon --context prod update script-runner.scripts "$script_id" --title "Nightly health check" --folder Operations
servermon --context prod run script-runner.runs stop "$run_id"
```

### Manage saved scripts

Use a token with **Execute** to create scripts, read their source, change their execution settings, or delete them. The source command displays the code in the terminal. With `--format json`, it also returns settings such as the working directory, arguments, attachments, and linked variable IDs. Inline environment values stay private.

```sh
servermon --context prod create script-runner.scripts --input - <<'JSON'
{"title":"Health check","language":"python","cwd":"/tmp","source":"print('ok')\n"}
JSON

servermon --context prod get script-runner.scripts "$script_id" --source

servermon --context prod update script-runner.scripts "$script_id" --input - <<'JSON'
{"source":"print('healthy')\n"}
JSON

servermon --context prod run script-runner.scripts delete "$script_id" -y
```

Use the ID returned by `create` or shown in the inventory. Create requires `title`, `source`, and an absolute server-side `cwd`. Updates apply only the fields you supply. For the full JSON schemas, run `servermon describe script-runner.scripts create --format json` or `servermon describe script-runner.scripts edit --format json`.

### Run output

Reading captured run output requires a token with **Execute** — output is where scripts print secrets, tokens, and internal details. The command returns one page of timestamped entries with `status`, and `meta.nextCursor` to continue while more pages exist.

```sh
servermon --context prod run script-runner.runs output "$run_id" --format json
servermon --context prod run script-runner.runs output "$run_id" --cursor 4096
```

Expired logs report that they have been removed. In terminal table mode, output renders as sanitized timestamped `[stdout]`/`[stderr]` lines with the run status and `Next cursor:` when more pages remain.

## Run scripts from the CLI

Starting and rerunning saved scripts queue work on the script worker. These commands require a token with **Execute** and explicit confirmation with `-y` or `--yes`, including in automation. They return the queued run with its ID, status, and launch details.

```sh
servermon --context prod run script-runner.scripts start "$script_id" -y
servermon --context prod run script-runner.runs rerun "$run_id" -y
```

Poll the run with Read access using `get script-runner.runs "$run_id" --format json` until `status` leaves the queued or running states. When the script worker is offline, the command exits with code 9 and nothing is queued. When the run id is already in use, the command exits with code 6.

Read a script's schedule with **Read** access; updating or removing it requires **Write**. Send the complete schedule as JSON input: either `intervalMinutes` from 5 to 525600 in five-minute increments, or a `calendar` with `frequency` (`daily` or `weekdays`), `time` as HH:MM, and a named `timeZone`.

```sh
printf '%s\n' '{"id":"'"$script_id"'","enabled":true,"intervalMinutes":30}' |
  servermon --context prod update script-runner.schedules --input -
printf '%s\n' '{"id":"'"$script_id"'","enabled":true,"calendar":{"frequency":"daily","time":"04:30","timeZone":"UTC"}}' |
  servermon --context prod update script-runner.schedules --input -
servermon --context prod run script-runner.scripts schedule "$script_id"
servermon --context prod run script-runner.schedules delete "$script_id" -y
```

`update script-runner.schedules` replaces the schedule timing and enabled state in one request. You can also pass the script ID positionally (`servermon update script-runner.schedules "$script_id" --input -`) instead of including `"id"` in the JSON payload. For an existing script without a schedule, the read returns an object with its `id` and `schedule: null`. Removing a schedule with `delete` requires confirmation and does not delete the script itself.

## Updating

```sh
servermon update-self            # verified download + in-place replacement
servermon update-self --check    # report only
```

`update-self` connects to the server of the selected context, compares your client version against the one the server publishes, streams the bundle if the server publishes a higher version, verifies the server-published SHA-256, smoke-tests the download, and replaces the installed bundle in place. Saved contexts and tokens are untouched. Nothing is replaced before the download passes checksum and the smoke test, so a failed update leaves the previous version intact and working. Source checkouts are not updated this way; pull and rebuild instead.

If a CLI older than 0.1.4 reports that the downloaded bundle did not run correctly, run the [install one-liner](#install) once to get the fixed updater. The installer preserves saved contexts and tokens.

## ServerMon app and agent updates

`servermon updates` manages updates for the **ServerMon app** (`app`) and the colocated **Local agent** (`agent`) on the selected hub. (Use `servermon update-self` to update the CLI client itself.)

### Permissions and platform limits

- **Read** covers `updates` / `updates status`, `updates history`, `updates show`, and `updates schedule show`.
- **Execute** covers `updates start`, `updates logs`, `updates schedule set`, and `updates schedule disable` because starting updates or configuring daily schedules can install host code, and update logs may contain sensitive output.
- For the full workflow (`start` followed by `wait` and `logs`), issue a token with both **Read** and **Execute**.
- Managed CLI updates require a Linux systemd installation with `systemd-run` and `scripts/run-managed-update.sh`. On hosts without the managed updater, `updates status` explains the limitation and `updates start` fails with `UPDATE_UNAVAILABLE` (exit 6).

### Commands and restart recovery

```sh
servermon --context prod updates status
servermon --context prod updates start app --yes
servermon --context prod updates start agent --yes
servermon --context prod updates wait "$run_id" --timeout 900
servermon --context prod updates logs "$run_id"
servermon --context prod updates history app --limit 20
servermon --context prod updates show "$run_id"
servermon --context prod updates schedule show
servermon --context prod updates schedule set app --time 03:00 --timezone Asia/Kolkata --yes
servermon --context prod updates schedule disable agent --yes
```

An app update may briefly restart the ServerMon hub, and an agent update may briefly interrupt agent reporting:

- `updates start` issues one request with a client-generated run ID and prints the `wait` and `logs` commands. If the connection drops after submitting, it prints the `show` and `wait` commands for the same context without re-submitting.
- `updates wait` polls every 2 seconds (default timeout 900s, range 1–3600s) and retries transient transport failures up to the deadline. Pressing `Ctrl+C` exits with 130 and leaves the server-side update running.
- Outcomes are reconciled on disk independently of the hub process. Only a verified exit code `0` completes `wait` with exit 0; failures return `UPDATE_FAILED` (exit 6), and missing durable outcomes return `UPDATE_OUTCOME_UNKNOWN` (exit 9).

## AI Runner

AI Runner uses the same ServerMon token and context as every other CLI resource. Read covers run status and stored configuration. Write covers configuration changes. Execute covers launches, cancellations, captured output, complete profile details, and bundle export. Discover the actions your token can use with `servermon modules`, and use `servermon describe RESOURCE ACTION --format json` for command usage, inputs, permissions, and confirmation requirements. `describe ai-runner.runs` shows the available commands in a terminal table. JSON discovery includes the same commands and identifies `wait` as a client-only action.

### Run a task from an assistant or script

This example uses `jq` to extract the run ID from the JSON response.

```sh
servermon --context prod list ai-runner.profiles --format json
servermon --context prod list ai-runner.workspaces --format json
run_id=$(servermon --context prod run ai-runner.runs start --input task.json -y --format json | jq -r '.data._id')
servermon --context prod run ai-runner.runs wait "$run_id" --timeout 600 --format json
servermon --context prod run ai-runner.runs output "$run_id" --format json
```

Discover known directories and check whether a path is a Git repository before creating a workspace:

```sh
servermon --context prod run ai-runner.workspaces directories
printf '%s\n' '{"path":"/srv/projects/app"}' | servermon --context prod run ai-runner.workspaces detect-git --input -
```

Both actions require read access. The directory check runs on the ServerMon host.

To run in a disposable workspace, use `servermon update ai-runner.workspaces WORKSPACE_ID --input workspace.json` with `{"temporaryCopyEnabled":true,"gitWorktreesEnabled":false}`. Set `blocking` separately to control concurrent runs. Each attempt copies the directory, including standalone Git history, into `/tmp` and discards local changes afterward. See [Temporary Copy](ai-runner-module.md#temporary-copy). To delete a workspace along with linked schedules, pass `{"force":true}` via `--input -` or a JSON file alongside `-y`.

In `task.json`, set `agentProfileId` and either `workspaceId` or `workingDirectory`. Send a saved `promptId` or an inline `content` string. Optional fields include `timeout` in minutes and attachment references. Read the returned run ID from `data._id`. Pass `--idempotency-key KEY` on starts or schedule run-now requests and reuse the same key and payload after a transport failure. A different payload with the same key returns `CONFLICT`. Keys are retained with run history.

`wait` returns the last run or AutoFlow status with `data.timedOut`. The timeout is in seconds and does not cancel the job. In scripts, inspect `data.status` and `data.exitCode` to determine whether the task succeeded. Use `run ai-runner.runs cancel ID` to request cancellation. Use `list ai-runner.runs --filter status failed` to find failures.

Use `--stream combined|stdout|stderr` to select run output and `--cursor` to resume. `meta.nextCursor` signals another available page. `data.resumeCursor` also works at the current end of a running job. Use `--follow` for live output or runner logs. With `--format json`, follow mode emits one JSON envelope per line.

### Manage AI Runner

| Resource                                          | Actions                                                                          |
| ------------------------------------------------- | -------------------------------------------------------------------------------- |
| `ai-runner`                                       | Runner `status` and queue counts (`servermon run ai-runner status`)              |
| `ai-runner.runs`                                  | List, get, active, start, wait, output, cancel                                   |
| `ai-runner.profiles`                              | List, get, details, create, update, lock, delete, validate, validate-saved, test |
| `ai-runner.prompts`, `ai-runner.prompt-templates` | List, get, create, update, delete                                                |
| `ai-runner.workspaces`                            | List, get, create, update, delete, directories, detect-git                       |
| `ai-runner.schedules`                             | List, get, create, update, bulk-update, enable, disable, toggle, delete, run-now |
| `ai-runner.autoflows`                             | List, get, create a draft, update, launch immediately, start, wait, cancel       |
| `ai-runner.settings`                              | Get and update settings                                                          |
| `ai-runner.logs`                                  | Recent structured entries and resumable raw output                               |
| `ai-runner.attachments`                           | Upload local files with repeatable `--file PATH` or provide base64 files in JSON |
| `ai-runner.bundle`                                | Export, preview import conflicts, apply an import                                |

Use `-y` for launches, profile tests, deletes, and bundle import. Start a saved AutoFlow with `run ai-runner.autoflows start ID -y`. Use `--input FILE` or `--input -` for configuration changes, and use the attachment references returned by upload in task and AutoFlow inputs. Keep bundle exports private because profile environment values are included.

To manage a reusable prompt template, save the following as `template.json`. The `<YOUR_PROMPT>` marker inserts the current editor content when the template is used in AI Runner; see [prompt templates](ai-runner-module.md#prompt-templates).

```json
{
  "name": "Code review",
  "description": "Review changes for safety and clarity.",
  "content": "Review the following changes: <YOUR_PROMPT>",
  "tags": ["review"]
}
```

```sh
servermon --context prod create ai-runner.prompt-templates --input template.json --format json
servermon --context prod list ai-runner.prompt-templates
servermon --context prod get ai-runner.prompt-templates TEMPLATE_ID
servermon --context prod update ai-runner.prompt-templates TEMPLATE_ID --input template.json
servermon --context prod run ai-runner.prompt-templates delete TEMPLATE_ID -y
```

Replace `TEMPLATE_ID` with the `_id` returned by create or list. Listing and reading require Read; creating, updating, and deleting require Write. Deletion requires confirmation with `-y`.

To create and run an AutoFlow, save a JSON file such as `flow.json`, replacing the profile ID and working directory with values from your host:

```json
{
  "name": "Review changes",
  "items": [
    {
      "name": "Summarize",
      "promptContent": "Summarize the changes in this repository.",
      "agentProfileId": "PROFILE_ID",
      "workingDirectory": "/srv/projects/app",
      "timeout": 30
    }
  ]
}
```

```sh
servermon --context prod create ai-runner.autoflows --input flow.json --format json > flow-result.json
flow_id=$(node -p "JSON.parse(require('node:fs').readFileSync('flow-result.json', 'utf8')).data._id")
servermon --context prod run ai-runner.autoflows start "$flow_id" -y
servermon --context prod run ai-runner.autoflows wait "$flow_id" --timeout 600 --format json
```

Read the saved flow ID from `data._id` in the create response. The item timeout is in minutes; the wait timeout is in seconds. To create and start in one request, use `run ai-runner.autoflows launch --input flow.json -y` instead.

To preview bundle conflicts before importing, wrap the exported bundle with `selectedResources`:

```sh
servermon --context prod run ai-runner.bundle export --format json |
  jq '{bundle: .data, selectedResources: ["profiles", "prompts"]}' |
  servermon --context prod run ai-runner.bundle preview --input -
```

To import, save that same wrapped input as `bundle-import.json` and review the preview first.
For each conflict you want to overwrite, add its exact `resource` and `key` from the JSON
preview to a `decisions` array, for example:

```json
"decisions": [{ "resource": "profiles", "key": "codex", "overwrite": true }]
```

Place `decisions` alongside `bundle` and `selectedResources` in the input object. Conflicts
without an `overwrite: true` decision are skipped; new resources are created. Resolve any
missing references before importing: an invalid preview prevents all import changes. Then run:

```sh
servermon --context prod run ai-runner.bundle import --input bundle-import.json -y
```

Export requires Execute, preview requires Read, and import requires Write. The input file
contains the exported configuration, including profile environment values, so keep it private
and remove it when finished.

## Permission contract (RWX)

Every CLI action declares exactly one of three global permissions.

| Scope       | Covers                                                                                                                                                                                                                                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Read**    | Observing host and service state: health, fleet nodes, databases, apps and their operations, endpoints, Python environments, disk, processes, Script Runner inventory, schedules, and run history. Never changes anything.                                                                                                                                              |
| **Write**   | Modifying stored records: database creation, script title/folder, script schedules, and endpoint records (create, update, enable/disable, duplicate).                                                                                                                                                                                                                   |
| **Execute** | Opening interactive shells on the instance and Fleet nodes. Queueing, triggering, or stopping host work: host reboot, database hosting and lifecycle changes, app deploy/rollback/delete, script start/rerun/delete, run stop, endpoint delete, ServerMon app/agent update start, schedule set/disable, and reading captured run, update, or endpoint-execution output. |

The rules, as agents see them in `GET /capabilities` (`data.permissions`):

- A token carries any subset of the three permissions; the server filters the catalog to actions the token can use and rejects anything else with `INSUFFICIENT_SCOPE` (HTTP 403, exit 4). Discovery hides disallowed actions entirely.
- Interactive shells open directly. The following actions require explicit `--yes`/`-y`, including in automation: `system.reboot`, apps deploy/rollback/delete, `script-runner.scripts start/delete`, `script-runner.runs rerun`, `endpoints.delete`, schedule removal, and AI Runner actions marked with `confirmation` in discovery.

## Output and API

The CLI defaults to tables in a terminal and JSON when stdout is redirected. Tables wrap to fit the terminal, and wide records switch to a field-and-value layout on narrow screens. Use `--format json` explicitly in automation. Outside of follow mode, JSON success is one `{success, data, meta}` document on stdout. Failure is one `{success, error, meta}` document on stderr, with empty stdout. `meta` includes `apiVersion` and `requestId`. A degraded instance or an offline node is a successful observation and returns its status in `data`.

If a token is invalid, expired, or revoked, the CLI returns `INVALID_TOKEN` and exits with code 3. Sign in again for the selected context or replace `SERVERMON_TOKEN` in the environment.

| Exit | Meaning                                              |
| ---- | ---------------------------------------------------- |
| 0    | Successful command, including empty lists            |
| 2    | Invalid input, unknown resource, or unknown action   |
| 3    | Missing, invalid, or expired credential              |
| 4    | Token lacks the permission required by the action    |
| 5    | Requested record not found                           |
| 6    | Conflicting app operation already active             |
| 8    | CLI disabled, incompatible server, or refused bundle |
| 9    | Request or transport failure                         |

The HTTP interface lives under `/api/cli/v1`. Send `Authorization: Bearer <token>` and `X-ServerMon-CLI-Version: 1`. `GET /session` reports the token's permissions and expiry. `GET /capabilities` describes actions allowed by the token. Each action declares a scope, which the server checks before dispatch. `POST /resources/<resource>/<action>` accepts the action arguments as a JSON object. For example, send `{"slug":"web-1"}` to `/api/cli/v1/resources/fleet.nodes/metrics`.

### Cron jobs

Cron inventory, commands, and captured output require an execute-scoped token. Use
`servermon list crons` to inspect the snapshot (including whether crontab is available),
`servermon get crons ID` for a job, and `servermon run crons runs ID` for manual run history.
Create a current-user job with `servermon create crons --input job.json`; the JSON fields are
`minute`, `hour`, `dayOfMonth`, `month`, `dayOfWeek`, and `command`. For example:

```json
{
  "minute": "0",
  "hour": "3",
  "dayOfMonth": "*",
  "month": "*",
  "dayOfWeek": "*",
  "command": "/usr/local/bin/backup"
}
```

Schedule fields and `command` are strings. Update one or more of those fields or the boolean
`enabled` using `servermon update crons ID --input changes.json`. Job IDs can change when
the schedule or command changes, so list jobs again after editing. Run or delete a user job
with `servermon run crons start ID -y` or `servermon run crons delete ID -y`. System jobs
are visible but cannot be edited or run through these actions. Mutations fail when the host
crontab is unavailable, even if the snapshot contains demonstration data.
