# Deployment Guide

This guide covers every way to deploy ServerMon — from a quick one-liner to a fully configured production setup with a custom domain and SSL.

---

## Prerequisites

| Requirement  | Minimum                                                        |
| ------------ | -------------------------------------------------------------- |
| OS           | Ubuntu 22.04+ or Debian 11+, or macOS 13+ for launchd installs |
| Architecture | x86_64 or ARM64                                                |
| RAM          | 4 GB for production or AI Runner workloads                     |
| Disk         | 1 GB free                                                      |
| Access       | Root or sudo                                                   |
| Ports        | 8912 (app), 80/443 (if using Nginx)                            |

MongoDB and Node.js are installed automatically by the Linux installer. On macOS, install them yourself before setting up the launchd daemon.

---

## Quick Start

Clone the repository and run the installer:

```bash
git clone https://github.com/manthanmtg/ServerMon.git
cd ServerMon
sudo ./scripts/install.sh
```

The interactive installer will walk you through configuration. Once complete, open `http://<your-server-ip>:8912` in a browser to run the setup wizard.

### macOS Always-On Setup

If you are running ServerMon on macOS and want schedules to survive reboot without user login, install it as a LaunchDaemon instead of starting it from Terminal:

```bash
pnpm install
cat > .env.local <<'EOF'
MONGO_URI=mongodb://localhost:27017/servermon
JWT_SECRET=change-this-development-secret
EOF
sudo ./scripts/install-launchd.sh
```

This creates `/Library/LaunchDaemons/com.servermon.servermon.plist`, keeps ServerMon alive with `launchd`, and starts it automatically at boot.

---

## Installation Options

The installer accepts CLI flags for every configuration option. Anything not provided as a flag is prompted interactively (unless `--unattended` is set, in which case defaults are used).

```
Usage: sudo ./scripts/install.sh [OPTIONS]

Options:
  --port PORT          Application port (default: 8912)
  --mongo-uri URI      MongoDB connection string
  --domain DOMAIN      Domain name for Nginx reverse proxy
  --ssl                Enable SSL via Let's Encrypt (requires --domain)
  --skip-mongo         Skip MongoDB installation (use remote MongoDB)
  --unattended         Non-interactive mode, use defaults/flags
  --use-existing-values Use existing config values, no prompts (upgrade shortcut)
  --prebuilt           Use bundled .next and node_modules; skip pnpm install/build
  --keep-last-n-release N
                      Number of release directories to keep during cleanup
  --allow-root         Run service as root (not recommended)
  --uninstall          Remove ServerMon completely
  -h, --help           Show help
```

---

## Deployment Scenarios

### 1. Basic — IP Access Only

The simplest setup. No domain, no Nginx. Access ServerMon directly on port 8912.

```bash
sudo ./scripts/install.sh
```

When prompted:

- **Port**: press Enter for default `8912`
- **MongoDB URI**: press Enter for local `mongodb://localhost:27017/servermon`
- **Domain**: press Enter (leave empty)
- **Nginx**: `n`

Access at: `http://<server-ip>:8912`

### 2. Domain + Nginx (no SSL)

Puts Nginx in front of the app so you can access it on port 80 via a domain.

```bash
sudo ./scripts/install.sh --domain mon.example.com
```

**Before running**, point your DNS A record for `mon.example.com` to your server's public IP.

Access at: `http://mon.example.com`

### 3. Domain + Nginx + SSL (recommended for production)

Full production setup with HTTPS via Let's Encrypt.

```bash
sudo ./scripts/install.sh --domain mon.example.com --ssl
```

**Before running:**

1. Point DNS A record for `mon.example.com` to your server's public IP
2. Ensure ports 80 and 443 are open in your firewall

Access at: `https://mon.example.com`

The certificate auto-renews via a systemd timer installed by Certbot.

### 4. Remote MongoDB

Use a managed MongoDB (Atlas, DigitalOcean, etc.) instead of installing one locally.

```bash
sudo ./scripts/install.sh \
  --mongo-uri "mongodb+srv://user:pass@cluster.mongodb.net/servermon" \
  --skip-mongo
```

Or with everything:

```bash
sudo ./scripts/install.sh \
  --mongo-uri "mongodb+srv://user:pass@cluster.mongodb.net/servermon" \
  --skip-mongo \
  --domain mon.example.com \
  --ssl
```

### 5. Fully Automated (CI/scripts)

Use `--unattended` for zero-prompt installations. All config must be provided via flags.

```bash
sudo ./scripts/install.sh \
  --unattended \
  --port 8912 \
  --domain mon.example.com \
  --ssl
```

Or with remote MongoDB:

```bash
sudo ./scripts/install.sh \
  --unattended \
  --mongo-uri "mongodb://db.internal:27017/servermon" \
  --skip-mongo \
  --domain mon.example.com \
  --ssl
```

---

## What the Installer Does

Step by step, the installer:

| Step | What happens                                                                                                                |
| ---- | --------------------------------------------------------------------------------------------------------------------------- |
| 1    | Installs base packages (`curl`, `git`, `build-essential`, `lsof`)                                                           |
| 2    | Uses system-wide Node.js 20.9+ when available; otherwise installs Node.js 20, plus pnpm if needed                           |
| 3    | Installs MongoDB 7.0 and starts it (skipped with `--skip-mongo`)                                                            |
| 4    | Prepares a timestamped release in `/opt/servermon-releases/`; installs dependencies and builds unless `--prebuilt` is set   |
| 5    | Generates `/etc/servermon/env`, links `/opt/servermon`, and creates the web, Apps worker, and Script Runner worker services |
| 6    | _(optional)_ Installs Nginx, generates reverse proxy config, sets up SSL                                                    |

Files created:

| Path                                                         | Purpose                                         |
| ------------------------------------------------------------ | ----------------------------------------------- |
| `/opt/servermon/`                                            | Symlink to the active release                   |
| `/opt/servermon-releases/`                                   | Timestamped application releases                |
| `/etc/servermon/env`                                         | Environment config (secrets, MongoDB URI, port) |
| `/etc/systemd/system/servermon.service`                      | Web UI and API systemd service                  |
| `/etc/systemd/system/servermon-apps-worker.service`          | Apps deployment worker systemd service          |
| `/etc/systemd/system/servermon-script-runner-worker.service` | Script Runner worker systemd service            |
| `/etc/nginx/sites-available/servermon`                       | Nginx config (if using Nginx)                   |

---

## First-Time Setup

After installation, open the web UI. On first launch you'll see the **Setup Wizard**:

1. **Create admin account** — choose a username and password (min 8 characters)
2. **Configure 2FA** — scan the QR code with Google Authenticator, Authy, or any TOTP app
3. **Verify** — enter the 6-digit code to confirm

You'll then be redirected to the login page. Sign in with your credentials + TOTP code.

---

## Upgrading

Re-running the installer on a server with an existing installation performs an upgrade:

```bash
cd ServerMon
git pull origin main
sudo ./scripts/install.sh
```

The upgrade:

- Preserves your `/etc/servermon/env` (JWT secret, MongoDB URI)
- Preserves your MongoDB data
- Builds a new timestamped release and repoints `/opt/servermon`
- Removes old release directories according to `--keep-last-n-release` (default `2`)
- Stops the Apps and Script Runner workers before the web service and stable release switch
- Starts and verifies the web service and both workers before removing old releases

Your admin account, TOTP configuration, and all data remain intact.

---

## Script Runner on Linux

The installer provisions `servermon-script-runner-worker.service` and a dedicated `servermon-script` account. Open **Scripts** as a ServerMon administrator. Runs start in `/var/lib/servermon-script` by default. A custom directory must be accessible to the execution account. Each script uses the host network, including access to local network services, and can access local files permitted by the execution account.

The worker runs up to two scripts at a time by default. **Scripts → Settings** controls concurrency, log retention, and defaults for new scripts. Each run uses a separate systemd service so a web service restart leaves active scripts running and **Stop** terminates the run's process group. If the worker restarts with active scripts, it stops the remaining processes and reconciles their history. Choose Bash, Python 3, or Node.js in the editor. The Linux installer supplies the interpreters, and the worker reports which runtimes are available. Custom installs must provision the current launcher and put the interpreters in `/usr/local/bin`, `/usr/bin`, or `/bin`. Node.js scripts use CommonJS by default.

Use **Run defaults** to save a script's working directory, arguments, timeout, and environment variables. Override these in **Configure run** for an individual execution, or select **Save as script defaults** to persist the changes. Values are encrypted in the database with a key derived from `JWT_SECRET`. Preserve that secret when moving or restoring ServerMon so saved environments and run snapshots remain readable. Scripts share the execution account, and values printed by a script become part of its output logs.

Create reusable variables and secrets in **Scripts → Env Vars**. Use **New group** to organize saved variables and link them together under **Workspace → Run defaults** or **Configure run**. A variable can belong to several groups and is applied once per run. An inline value with the same name takes precedence.

New runs, including scheduled runs, use the current group membership and variable values at queue time. **Run again** reuses the original linked values. Unlink a group from its saved scripts before deleting it. Deleting a group keeps its member variables. To delete an individual variable, first remove it from any groups and saved scripts that reference it.

Use **Scripts → Schedules** to add a recurring run to a saved script. Choose an interval in five-minute increments, or schedule a daily or Monday–Friday run at a local time in a named timezone. The editor previews the next three calendar occurrences. When a clock change skips the chosen local time, the schedule skips that day. When the local time repeats, it runs once at the first occurrence. Scheduled runs use the latest saved script and linked variables. The worker queues one occurrence after downtime and skips a scheduled occurrence if the script's previous scheduled run is still queued or running. Pause or delete the schedule to stop future occurrences.

Script Runner stores output under `/var/lib/servermon/script-runner`, with up to 8 MiB of capture per run. In **Scripts → Settings**, log retention defaults to three days after completion. Completed run history defaults to the newest 500 runs within 30 days of queueing. When a run ages out or falls past the count limit, the worker removes its history and any remaining output. Queued and running scripts are excluded from pruning.

**Settings → Storage by script** shows completed run counts and retained output bytes, including an aggregate for ad hoc runs and deleted scripts. Set shorter log or history retention and a smaller run count for individual saved scripts. Blank settings inherit the runner defaults, and runner-wide limits still apply.

```bash
systemctl status servermon-script-runner-worker
journalctl -u servermon-script-runner-worker -n 100 --no-pager
```

---

## Python Environments on Linux

Open **Python Environments** to build reusable dependency environments. The Linux installer provisions a checksum-verified uv executable and an unprivileged build account. The module lists compatible system interpreters. To add another version, choose **Install Python version** and enter an exact CPython version supported by the installed uv release. ServerMon keeps managed interpreters in fixed, read-only locations under `/var/lib/servermon/python-interpreters`.

Create an environment with one named package requirement per line. Extras and version constraints are supported. uv resolves wheels from PyPI, installs them from a hash-locked list, and checks dependencies before activating the revision. Each revision retains its `requirements.lock`. **Activity** shows build output and allows restoring an available revision. The active revision remains usable after a failed update.

Choose **Python** in the Scripts workspace to see the environment picker. **Configure run** also supports choosing an environment for one execution. Manual and scheduled runs record the revision when queued. History reruns use their recorded revision while it remains available. The worker keeps the active revision, one rollback revision, and revisions still used by queued or running jobs under `/var/lib/servermon/python-environments`. Unlink saved scripts and let active runs finish before deleting an environment.

---

## Release Artifacts

GitHub releases can include prebuilt tarballs generated by the `Release Artifacts` workflow. The workflow runs only when a `v*` tag is pushed.

Create the next SemVer tag with the release helper:

```bash
./scripts/release.sh patch
```

Use `major`, `minor`, `patch`, or an explicit version such as `v0.2.0`. If no bump argument is provided, the script prompts for one.

Each release publishes:

| Artifact pattern                           | Contents                                    |
| ------------------------------------------ | ------------------------------------------- |
| `servermon-hub-<platform>-<arch>.tar.gz`   | Built hub application with production deps  |
| `servermon-agent-<platform>-<arch>.tar.gz` | Agent package for remote node installation  |
| `SHA256SUMS`                               | SHA-256 checksums for every release tarball |

Supported targets are `linux-x64`, `linux-arm64`, `darwin-x64`, and `darwin-arm64`. Verify the downloaded tarball before extracting it:

```bash
sha256sum -c SHA256SUMS --ignore-missing
```

---

## Uninstalling

```bash
sudo ./scripts/install.sh --uninstall
```

This removes:

- The systemd services (`servermon`, `servermon-apps-worker`, and `servermon-script-runner-worker`)
- `/opt/servermon/` (application files)
- `/etc/servermon/` (config)
- The `servermon` system user
- Nginx site config (if it exists)

It does **not** remove:

- MongoDB (or your database data)
- Nginx itself
- Node.js

To fully clean up MongoDB data after uninstall:

```bash
mongosh --eval 'use servermon; db.dropDatabase()'
```

---

## Managing the Service

The Linux installer manages three units. The web unit serves ServerMon; the Apps
worker is the only supported consumer for queued deploy, update, rollback, and
delete operations; and the Script Runner worker executes queued and scheduled
scripts.

```bash
# Check all required services
sudo systemctl status servermon servermon-apps-worker servermon-script-runner-worker

# View web/API, Apps operation, or Script Runner logs
sudo journalctl -u servermon -f
sudo journalctl -u servermon-apps-worker -f
sudo journalctl -u servermon-script-runner-worker -f

# Restart after config changes
sudo systemctl restart servermon servermon-apps-worker servermon-script-runner-worker

# Stop safely: prevent new host work before stopping the web service
sudo systemctl stop servermon-apps-worker servermon-script-runner-worker servermon

# Start the API first, then its workers
sudo systemctl start servermon servermon-apps-worker servermon-script-runner-worker
```

The worker writes a MongoDB heartbeat every five seconds. New Apps operations
are accepted only while the newest heartbeat is fresh and `running`; otherwise
the mutation endpoint returns `503` and creates no operation record. A worker
that restarts after an interrupted operation waits for the old lease to expire,
then marks that operation `failed` with `WORKER_INTERRUPTED` and releases its
active lock. It never automatically replays uncertain host-side work.

### macOS launchd

```bash
# Check the daemon
sudo launchctl print system/com.servermon.servermon

# Restart it immediately
sudo launchctl kickstart -k system/com.servermon.servermon

# Remove it
sudo ./scripts/install-launchd.sh --uninstall
```

Files used on macOS:

| Path                                                   | Purpose                           |
| ------------------------------------------------------ | --------------------------------- |
| `/Library/LaunchDaemons/com.servermon.servermon.plist` | LaunchDaemon definition           |
| `/Library/Logs/ServerMon/servermon.out.log`            | Standard output log               |
| `/Library/Logs/ServerMon/servermon.err.log`            | Error log                         |
| `scripts/servermon-launchd-wrapper.sh`                 | Loads env and starts `pnpm start` |

---

## Configuration

All runtime configuration lives in `/etc/servermon/env`:

```env
NODE_ENV=production
PORT=8912
MONGO_URI=mongodb://localhost:27017/servermon
JWT_SECRET=<auto-generated>
```

After editing this file, restart the web service and both workers so they load the updated environment:

```bash
sudo systemctl restart servermon servermon-apps-worker servermon-script-runner-worker
```

| Variable     | Description                                        | Default                               |
| ------------ | -------------------------------------------------- | ------------------------------------- |
| `PORT`       | HTTP port the app listens on                       | `8912`                                |
| `MONGO_URI`  | MongoDB connection string                          | `mongodb://localhost:27017/servermon` |
| `JWT_SECRET` | Secret for signing session tokens (auto-generated) | —                                     |
| `NODE_ENV`   | Runtime mode                                       | `production`                          |

Common optional controls:

| Variable                        | Description                                                              | Default                           |
| ------------------------------- | ------------------------------------------------------------------------ | --------------------------------- |
| `LOG_LEVEL`                     | Structured log verbosity (`debug`, `info`, `warn`, `error`)              | `info`                            |
| `SERVERMON_SLOW_REQUEST_MS`     | Slow request logging threshold                                           | `2000`                            |
| `SERVERMON_REPO_DIR`            | Source checkout used by source-mode update actions                       | `/opt/servermon/repo`             |
| `SERVERMON_INSTALL_MODE`        | Update mode, either `source` or `release`                                | `source`                          |
| `SERVERMON_VERSION_TARGET`      | Release tag or `latest` for release-mode updates                         | `latest`                          |
| `SERVERMON_RELEASE_BASE_URL`    | Custom release asset base URL                                            | GitHub Releases URL               |
| `SERVERMON_SOURCE_REF`          | Git branch or ref used by source-mode updates                            | `main`                            |
| `SERVERMON_APPS_ROOT`           | Host data root for managed app releases                                  | `/var/lib/servermon/apps`         |
| `SERVERMON_DATABASES_ROOT`      | Host data root for managed database containers                           | `/var/lib/servermon/databases`    |
| `SERVERMON_PUBLIC_HOST`         | Default public hostname for managed database connection URLs             | unset                             |
| `SERVERMON_PUBLIC_IP`           | Default public IP fallback for managed database connections              | unset                             |
| `PUBLIC_IP`                     | Legacy public IP fallback used when ServerMon-specific values are unset  | unset                             |
| `SERVERMON_AUTO_UPDATE_CONFIG`  | Server auto-update schedule config path                                  | `/etc/servermon/auto-update.json` |
| `SERVERMON_NETWORK_MOCK`        | Set to `1` to use mocked network speedtest data                          | unset                             |
| `SERVERMON_DOCKER_MOCK`         | Set to `1` to use mocked Docker data                                     | unset                             |
| `SERVERMON_FIREWALL_MOCK`       | Set to `1` to use mocked firewall posture data                           | unset                             |
| `SERVERMON_SKIP_STARTUP_JOBS`   | Set to `1` to skip startup jobs (stale session cleanup and schedulers)   | unset                             |
| `SERVERMON_BRANDING_MOCK`       | Set to `1` to use default branding without MongoDB                       | unset                             |
| `SERVERMON_WAHA_ROOT`           | Host data root for WAHA instance session stores                          | `/var/lib/servermon/waha`         |
| `SERVERMON_WAHA_MOCK`           | Set to `1` to use mocked WAHA API responses                              | unset                             |
| `SERVERMON_CHROMIUM_PATH`       | Path to Chromium or Chrome executable for the Browser module             | unset                             |
| `SERVERMON_BROWSER_USER`        | Unprivileged Linux user for Browser module sessions when running as root | `nobody`                          |
| `SERVERMON_UPDATES_MOCK`        | Set to `1` to use mocked system update data                              | unset                             |
| `SERVERMON_ORCA_DISABLED`       | Set to `1` to disable the Orca page, API, Fleet publishing, and setup    | unset                             |
| `WEBAUTHN_RP_ID`                | Override the passkey relying party ID                                    | request host                      |
| `WEBAUTHN_ORIGIN`               | Override the expected passkey browser origin                             | request origin                    |
| `AI_RUNNER_MAX_CONCURRENT_RUNS` | Maximum concurrently executing AI Runner jobs                            | `3`                               |

For additional module-specific environment variables, see:

- [Managed database recovery](docs/database-recovery.md#prepare-storage-and-keys) for backup storage and encryption keys
- [Browser module setup](docs/browser-module.md) for Chromium host requirements
- [LLM endpoint setup](docs/llm.md) for managed Ollama and LLM gateway controls
- [Orca setup](docs/orca.md) for Orca runtime and service configuration

Fleet hub installs may also write these values:

| Variable                              | Description                                                                    | Default                        |
| ------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------ |
| `FLEET_HUB_ORCHESTRATORS_ENABLED`     | Enable hub-managed FRP and Nginx orchestration at startup                      | unset                          |
| `FLEET_HUB_PUBLIC_URL`                | Public hub URL used by install scripts and pair callbacks                      | request host                   |
| `FLEET_HUB_AUTH_TOKEN`                | Shared token for hub and agent trust                                           | generated by installer         |
| `FLEET_NGINX_MANAGED_DIR`             | Directory for hub-managed Nginx snippets                                       | `/etc/nginx/servermon`         |
| `FLEET_NGINX_BINARY`                  | Nginx executable used for config tests and reloads                             | `nginx`                        |
| `FLEET_FRP_VERSION`                   | FRP version downloaded by fleet orchestrators                                  | `latest`                       |
| `FLEET_BINARY_CACHE_DIR`              | Cache directory for downloaded fleet binaries                                  | `/var/lib/servermon/frp-cache` |
| `FLEET_FRPS_CONFIG_DIR`               | Directory for generated FRP server config                                      | `/etc/servermon/frp`           |
| `FLEET_ACME_EMAIL`                    | Email used for ACME certificate requests                                       | unset                          |
| `FLEET_AUTO_APPLY_REVISIONS`          | Set to `true` to auto-apply fleet config revisions                             | unset                          |
| `FLEET_BACKUP_DIR`                    | Directory for generated fleet backups                                          | `./.fleet-backups`             |
| `FLEET_LOG_RETENTION_DAYS`            | Retention (days, 1–3650) for fleet log events, LLM jobs, and LLM audit records | `30`                           |
| `FLEET_METRICS_SAMPLE_RETENTION_DAYS` | Retention (days, 1–3650) for heartbeat metrics samples and LLM host samples    | `14`                           |

---

## Domain & DNS Setup

If you want to access ServerMon via a domain name:

1. **Buy/use a domain** from any registrar (Namecheap, Cloudflare, etc.)
2. **Create an A record** pointing to your server's public IP:

   ```
   Type: A
   Name: mon          (or @ for root domain)
   Value: 203.0.113.1  (your server IP)
   TTL: 300
   ```

3. **Wait for propagation** (usually 1-5 minutes, up to 48 hours)
4. **Run the installer** with `--domain`:

   ```bash
   sudo ./scripts/install.sh --domain mon.example.com --ssl
   ```

### Adding SSL Later

If you installed without `--ssl` and want to add it later:

```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d mon.example.com
```

Certbot will automatically modify your Nginx config and set up auto-renewal.

### Verifying SSL Renewal

```bash
sudo certbot renew --dry-run
```

---

## Local Development

For developing on your own machine (no systemd, no Nginx):

```bash
git clone https://github.com/manthanmtg/ServerMon.git
cd ServerMon
pnpm install
```

Create `.env.local`:

```env
MONGO_URI=mongodb://localhost:27017/servermon
JWT_SECRET=any-dev-secret
```

Start the dev server:

```bash
pnpm dev
```

Open `http://localhost:8912`. The setup wizard will appear on first run.

---

## Troubleshooting

### ServerMon won't start

```bash
# Check the logs
sudo journalctl -u servermon -n 50 --no-pager

# Common issue: MongoDB not running
sudo systemctl status mongod

# Common issue: port already in use
sudo lsof -i :8912
```

### Apps Update stays unavailable or returns worker-unavailable `503`

Check the separately supervised worker before retrying the Apps action:

```bash
sudo systemctl status servermon-apps-worker --no-pager
sudo journalctl -u servermon-apps-worker -n 100 --no-pager
sudo systemctl restart servermon-apps-worker
sudo systemctl is-active servermon servermon-apps-worker
```

Expected behavior:

- a missing, stale, `starting`, `draining`, `stopped`, or `failed` heartbeat
  rejects new work with `503` and leaves the Update button usable;
- queued work is safe for the restarted worker to claim because no host mutation
  has started;
- an expired running operation is terminally failed with
  `WORKER_INTERRUPTED`, is not replayed, and disappears from the active UI
  overlay on the next poll.

After `WORKER_INTERRUPTED`, inspect the worker log and the managed app's current
release, service, and Nginx state before retrying. The legacy executor may have
completed only part of the host mutation.

If an upgrade omitted or broke the worker unit, rerun the authoritative
installer using the stored configuration:

```bash
cd /opt/servermon/repo
sudo ./scripts/install.sh --use-existing-values
sudo systemctl is-active servermon servermon-apps-worker
```

To roll ServerMon itself back to a retained known-good release, first identify
the target explicitly, then stop both units before changing the stable symlink:

```bash
ls -1dt /opt/servermon-releases/*
sudo systemctl stop servermon-apps-worker servermon
sudo ln -sfn /opt/servermon-releases/<known-good-release> /opt/servermon
sudo systemctl start servermon servermon-apps-worker
sudo systemctl is-active servermon servermon-apps-worker
```

Do not delete or requeue an active Apps operation to force the button to unlock.
Allow expired-lease recovery to make the durable record terminal, then inspect
the host state and retry deliberately.

### Can't connect in the browser

```bash
# Verify the service is running
sudo systemctl status servermon

# Check if the port is open
curl -s http://localhost:8912 | head -5

# If using a firewall, open the port
sudo ufw allow 8912    # direct access
sudo ufw allow 80      # Nginx HTTP
sudo ufw allow 443     # Nginx HTTPS
```

### MongoDB connection errors

```bash
# Check MongoDB is running
sudo systemctl status mongod

# Test the connection
mongosh "mongodb://localhost:27017/servermon" --eval "db.stats()"

# Check the configured URI
sudo cat /etc/servermon/env | grep MONGO_URI
```

### Nginx returns 502 Bad Gateway

```bash
# 1. Is ServerMon running?
sudo systemctl status servermon

# 2. Check the health endpoint directly (bypasses Nginx)
curl -s http://localhost:8912/api/health | python3 -m json.tool

# 3. Port mismatch between Nginx and the app?
grep PORT /etc/servermon/env
grep proxy_pass /etc/nginx/sites-available/servermon

# 4. Check Nginx error log for details
sudo tail -20 /var/log/nginx/servermon_error.log

# 5. Is the process hitting memory limits?
sudo journalctl -u servermon --since "10 min" | grep -i "memory\|oom\|killed"
```

### SSE streams stalling or disconnecting

If the dashboard charts freeze or show "Connecting...":

```bash
# Check how many SSE connections are active (max 20)
curl -s http://localhost:8912/api/health | python3 -c "import sys,json; print('SSE connections:', json.load(sys.stdin)['sseConnections'])"

# Verify Nginx is not buffering SSE (should have proxy_buffering off)
grep -A5 "metrics/stream" /etc/nginx/sites-available/servermon

# Check for SSE errors in the app logs
sudo journalctl -u servermon --since "5 min" | grep -i "sse"
```

If connections are at the limit (20), close unused browser tabs.

### SSL certificate errors

```bash
# Check certificate status
sudo certbot certificates

# Force renewal
sudo certbot renew --force-renewal

# Check Nginx config
sudo nginx -t
```

### Reset admin credentials

If you're locked out, drop the users collection and restart to trigger the setup wizard:

```bash
mongosh "mongodb://localhost:27017/servermon" --eval "db.users.drop()"
sudo systemctl restart servermon
```

Then visit the web UI to create a new admin account.

---

## Logging

All ServerMon logs go to journald with structured output (timestamps, log levels, context tags).

### Viewing logs

```bash
# Live log stream
sudo journalctl -u servermon -f

# Live Apps deployment worker logs
sudo journalctl -u servermon-apps-worker -f

# Last 50 lines
sudo journalctl -u servermon -n 50 --no-pager

# Errors only
sudo journalctl -u servermon -p err

# Last 5 minutes
sudo journalctl -u servermon --since "5 min"

# Today's logs
sudo journalctl -u servermon --since today

# Specific time range
sudo journalctl -u servermon --since "2026-03-11 14:00" --until "2026-03-11 15:00"

# Search for a keyword
sudo journalctl -u servermon | grep "metrics"
```

### Log format

Logs follow this structure:

```
TIMESTAMP [LEVEL] [CONTEXT] Message {optional data}
```

Example output:

```
2026-03-11T10:30:00.123Z [INFO] [sse] SSE connection opened (active: 3)
2026-03-11T10:30:02.456Z [ERROR] [metrics] Failed to poll system metrics {...}
2026-03-11T10:30:05.789Z [WARN] [sse] SSE connection rejected: limit reached
```

Context tags tell you which subsystem produced the log:

- `metrics` — system metric polling
- `sse` — SSE stream connections
- `api:processes` — process list API
- `api:analytics` — audit log API

### Health check

The `/api/health` endpoint provides a machine-readable status:

```bash
curl -s http://localhost:8912/api/health | python3 -m json.tool
```

```json
{
  "status": "ok",
  "uptime": 86400,
  "database": "connected",
  "metrics": { "cpu": 12.5, "memory": 45.2 },
  "sseConnections": 2,
  "timestamp": "2026-03-11T10:30:00.000Z"
}
```

| Field            | Meaning                                                   |
| ---------------- | --------------------------------------------------------- |
| `status`         | `ok` (HTTP 200) or `degraded` (HTTP 503)                  |
| `uptime`         | Seconds since the process started                         |
| `database`       | `connected`, `disconnected`, or `error`                   |
| `metrics`        | Latest CPU/memory reading, or `null` if not yet available |
| `sseConnections` | Number of active SSE streams (max 20)                     |

Use this for external monitoring (UptimeRobot, Pingdom, etc.) — alert when status is not `200`.

### Resource limits

The systemd service enforces memory limits to prevent runaway usage:

| Setting           | Value     | Effect                          |
| ----------------- | --------- | ------------------------------- |
| `MemoryHigh`      | 3 GB      | Kernel starts reclaiming memory |
| `MemoryMax`       | 4 GB      | Hard kill if exceeded           |
| `StartLimitBurst` | 5 in 300s | Prevents restart loops          |
| `RestartSec`      | 5s        | Delay between restarts          |

To check current memory usage:

```bash
systemctl status servermon | grep Memory
```

---

## Fleet Management Deployment

ServerMon can run as a **Hub** (master controller) that manages remote **Agents** through an FRP tunnel and Nginx reverse proxy. This section covers the operational setup for a multi-node fleet.

### Required infrastructure

| Requirement    | Detail                                                                                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloud VM       | Public IP, 2+ vCPU, 4+ GB RAM, 20+ GB disk                                                                                                                                         |
| Firewall ports | `80` (HTTP / ACME challenge), `443` (HTTPS), `7000` (FRP control), `8080` (FRP vhost HTTP), `8443` (FRP vhost HTTPS)                                                               |
| DNS            | Wildcard `*.example.com A <vm-ip>` **or** individual A records per custom domain (both work; wildcards let the onboarding wizard auto-provision subdomains)                        |
| Nginx          | System nginx with the hub user holding write access to the managed directory (`/etc/nginx/servermon/` by default) and permission to run `nginx -t` + `nginx -s reload` via sudoers |
| certbot        | Installed on the hub; outbound HTTP 80 reachable from Let's Encrypt for ACME challenges                                                                                            |
| MongoDB        | Local `mongod` or Atlas/compatible cluster. Replica set recommended for production                                                                                                 |
| Time sync      | `chrony` or `systemd-timesyncd` running — FRP heartbeat timestamps must be accurate                                                                                                |

### Environment variables

Add these fleet-specific values to `/etc/servermon/env` for production installs or `.env.local` for local development:

```env
# Master Hub public URL — used by the install script and pair callbacks
FLEET_HUB_PUBLIC_URL=https://hub.example.com

# FRP server configuration (rendered into frps.toml)
FRP_BIND_PORT=7000                   # control plane port, agents dial this
FRP_VHOST_HTTP_PORT=8080             # HTTP vhost that nginx proxies to
FRP_VHOST_HTTPS_PORT=8443            # HTTPS vhost (enable if terminating TLS at FRP)
FRP_AUTH_TOKEN=change-me             # shared secret, must match every agent's frpc.toml
FRP_SUBDOMAIN_HOST=example.com       # parent domain for agent-created subdomains

# Bootstrap token returned to agents during pairing (keep secret)
FLEET_HUB_AUTH_TOKEN=change-me

# Managed nginx paths
FLEET_NGINX_MANAGED_DIR=/etc/nginx/servermon
FLEET_NGINX_BINARY=nginx

# ACME / Let's Encrypt
FLEET_ACME_PROVIDER=certbot
FLEET_ACME_EMAIL=ops@example.com

# Local paths for the hub process
FLEET_BINARY_CACHE_DIR=/var/lib/servermon/frp-cache   # cached frps/frpc binaries
FLEET_BACKUP_DIR=/var/lib/servermon/backups           # hub snapshot output
```

Agent-mode variables (on the remote machine, **not** the hub):

```env
FLEET_AGENT_MODE=true
FLEET_AGENT_HUB_URL=https://hub.example.com
FLEET_AGENT_PAIRING_TOKEN=<one-time-token-from-onboarding-wizard>
FLEET_AGENT_NODE_ID=<node-id-from-hub>
```

### Hub setup steps

1. **Provision the VM** — Ubuntu 22.04+ recommended. Install Node 20+, pnpm, nginx, certbot, and (optional) docker:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
   sudo apt-get install -y nodejs nginx certbot python3-certbot-nginx
   sudo npm i -g pnpm
   ```
2. **Clone, install, build**:
   ```bash
   sudo mkdir -p /opt/servermon && sudo chown $USER /opt/servermon
   git clone https://github.com/manthanmtg/ServerMon.git /opt/servermon
   cd /opt/servermon
   pnpm install --frozen-lockfile
   pnpm build
   ```
3. **Create `/etc/servermon/env`** with the variables above (both core and fleet). Generate strong secrets:
   ```bash
   openssl rand -base64 48    # for JWT_SECRET
   openssl rand -base64 48    # for FRP_AUTH_TOKEN
   openssl rand -base64 48    # for FLEET_HUB_AUTH_TOKEN
   ```
4. **Grant nginx reload permissions** to the `servermon` system user:
   ```
   # /etc/sudoers.d/servermon
   servermon ALL=(root) NOPASSWD: /usr/sbin/nginx -t, /usr/sbin/nginx -s reload, /usr/bin/certbot *
   ```
5. **Start in hub mode**:
   ```bash
   FLEET_HUB_ORCHESTRATORS_ENABLED=true pnpm start
   ```
6. **Run the ingress wizard** — visit `https://hub.example.com/fleet/setup`. The wizard will:
   - render `frps.toml`, start the FRP server (or hand you the command to run it under systemd),
   - verify DNS / port reachability,
   - request a Let's Encrypt certificate for the hub domain.
7. **Onboard the first agent** — visit `/fleet/nodes/new`, name the node, and copy the one-shot install command the wizard produces. Paste it into a shell on the remote machine.

### systemd service unit — hub

`/etc/systemd/system/servermon.service`:

```ini
[Unit]
Description=ServerMon Hub
After=network.target mongod.service

[Service]
Type=simple
User=servermon
WorkingDirectory=/opt/servermon
EnvironmentFile=/etc/servermon/env
ExecStart=/usr/bin/pnpm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now servermon
sudo journalctl -u servermon -f
```

### Docker Compose — hub + mongo

For a containerized deployment keep nginx and certbot on the host (they need kernel and DNS access). Compose runs the hub + mongo:

```yaml
# docker-compose.yml
version: '3.8'

services:
  mongo:
    image: mongo:7.0
    restart: unless-stopped
    volumes:
      - mongo-data:/data/db
    ports:
      - '127.0.0.1:27017:27017'

  servermon-hub:
    build: .
    restart: unless-stopped
    depends_on:
      - mongo
    environment:
      NODE_ENV: production
      MONGO_URI: mongodb://mongo:27017/servermon
      JWT_SECRET: ${JWT_SECRET}
      FLEET_HUB_PUBLIC_URL: https://hub.example.com
      FLEET_HUB_AUTH_TOKEN: ${FLEET_HUB_AUTH_TOKEN}
      FRP_BIND_PORT: '7000'
      FRP_VHOST_HTTP_PORT: '8080'
      FRP_AUTH_TOKEN: ${FRP_AUTH_TOKEN}
      FRP_SUBDOMAIN_HOST: example.com
      FLEET_HUB_ORCHESTRATORS_ENABLED: 'true'
    ports:
      - '8912:8912'
      - '7000:7000'
      - '8080:8080'
    volumes:
      - /etc/nginx/servermon:/etc/nginx/servermon
      - /etc/letsencrypt:/etc/letsencrypt:ro
      - fleet-cache:/var/lib/servermon/frp-cache
      - fleet-backups:/var/lib/servermon/backups

volumes:
  mongo-data:
  fleet-cache:
  fleet-backups:
```

### Agent installation on a remote machine

The onboarding wizard generates a one-shot install command that:

- downloads the latest `servermon-agent-<os>-<arch>.tar.gz` release artifact by default,
- verifies the artifact with `SHA256SUMS`,
- writes `/etc/servermon-agent/install.env` so future updates know whether the agent tracks release artifacts or source builds,
- installs a systemd service on Linux or a launchd service on macOS.

To pin a release, append `--version v0.1.1` to the generated command. To preserve the older source-build flow, append `--build-from-source --source-ref main`.

systemd unit for agent mode:

```ini
# /etc/systemd/system/servermon-agent.service
[Unit]
Description=ServerMon Agent
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/servermon-agent/source
Environment=NODE_ENV=production
Environment=PORT=8918
Environment=FLEET_AGENT_MODE=true
Environment=FLEET_AGENT_PTY_PORT=8918
Environment=FLEET_AGENT_HUB_URL=https://hub.example.com
Environment=FLEET_AGENT_PAIRING_TOKEN=<pairing-token>
Environment=FLEET_AGENT_NODE_ID=<node-id>
ExecStart=/usr/bin/pnpm start
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

The agent performs the pairing handshake against `/api/fleet/nodes/<id>/pair` using its one-time token, receives the hub FRP connection info, and establishes the tunnel. The token is consumed on first use. Fleet-triggered updates use the recorded install mode: release installs download and verify release artifacts, while source installs continue to pull and build from the configured source ref.

### Installing ServerMon on a fleet node

The node detail page includes a ServerMon tab for installing a hub instance on that node. The install source selector supports:

- **Latest release artifact**: downloads `servermon-hub-<os>-<arch>.tar.gz` from the latest GitHub release.
- **Pinned release artifact**: downloads the same hub artifact from a specific tag such as `v0.1.1`.
- **Build from source**: clones or updates the repository and runs the traditional `pnpm install` and `pnpm build` flow.

Release installs verify `SHA256SUMS` before extraction and call `scripts/install.sh --prebuilt`, which skips dependency install and Next.js build because `.next` and production `node_modules` are already in the artifact. Installer output is streamed back through fleet logs and appears below the Start install action in the UI.

The hub installer records its mode in `/etc/servermon/env`:

```dotenv
SERVERMON_INSTALL_MODE=release
SERVERMON_VERSION_TARGET=latest
SERVERMON_RELEASE_BASE_URL=
SERVERMON_SOURCE_REF=main
```

`scripts/update-servermon.sh` uses those values for future updates. Release-installed hubs continue downloading and verifying hub artifacts; source-installed hubs keep using the git pull and build flow.

### Backup and restore

The hub exposes full-fleet backups via the UI and API:

- UI: `/fleet/backups` — click "Create snapshot", download the JSON, or restore.
- API: `POST /api/fleet/backups` creates a snapshot; `POST /api/fleet/backups/<id>/restore` restores one.

Snapshots are stored in `FLEET_BACKUP_DIR` (default `./.fleet-backups`). Include this directory in your host backup strategy.

**Restoring to a new machine:**

1. Provision the new VM exactly as above (same public DNS, same `FLEET_HUB_PUBLIC_URL`).
2. Restore MongoDB dump (`mongorestore`) or point `MONGO_URI` at the original database.
3. Copy `FLEET_BACKUP_DIR` contents to the new host.
4. Start the hub, log in, and call `POST /api/fleet/backups/<id>/restore`. The restore will re-render all FRP and nginx configs and emit an `revision.applied` event for each.

### Troubleshooting

**Preflight check fails.** The ingress wizard runs `/api/fleet/server/preflight`. Common causes:

- Firewall blocks a required port. Verify with `ss -lntp | grep -E '7000|8080|8443|80|443'` on the hub.
- The systemd service user lacks permission to bind low ports (use `AmbientCapabilities=CAP_NET_BIND_SERVICE` in the unit) or to reload nginx (check the sudoers fragment above).
- The nginx managed dir doesn't exist or isn't writable: `sudo install -d -o servermon -g servermon /etc/nginx/servermon`.

**TLS renewal fails.** Certbot logs at `/var/log/letsencrypt/letsencrypt.log`. Check:

- Outbound TCP 80 from the hub is open (Let's Encrypt retries the HTTP-01 challenge from multiple regions).
- The A record for the domain still points at the hub IP (`dig +short <domain>`).
- No conflicting server block is claiming the host (`nginx -T | grep <domain>`).
- Rate-limited: Let's Encrypt limits 5 duplicate certs/week per domain. Use `--staging` to test.

**FRP connection fails.** The agent cannot see the hub or authenticates incorrectly:

- `authToken` in the agent's `frpc.toml` must exactly match `FRP_AUTH_TOKEN` on the hub. Rotate both together.
- `serverPort` (default `7000`) must be reachable from the agent: `nc -zv hub.example.com 7000`.
- Check agent logs: `journalctl -u servermon-agent -n 200`. Look for `auth failed` or `connection refused`.
- If the hub is behind a load balancer, the FRP control port must be TCP-passthrough (not HTTP-terminated).

**Nginx reload fails after a config change.** The apply engine captures `nginx -t` output in the revision's `lastError` and marks the route `nginx_reload_failed`:

- Run `sudo nginx -t` on the hub to see the full error.
- The most common cause is a missing Let's Encrypt cert path for a brand-new domain — the route must go through DNS + ACME first.
- Check `/var/log/nginx/error.log` for runtime issues like duplicate `server_name`.
- Use `POST /api/fleet/revisions/<id>/rollback` (or the UI button) to revert the route to the last known-good revision.

Keep this runbook next to the on-call rotation. Each fleet operator should know how to reach `/fleet/logs` for the live audit stream and `/fleet/backups` for emergency restore.

## Verify a CLI rollout

After deploying a CLI change, inspect `/api/cli/install-info` on the live instance. Confirm
that the version increased, the bundle URL includes that version, and the advertised
SHA-256 matches the deployment artifact. Run `servermon update-self --check` from an older
client and verify that it reports an available update. See the [CLI guide](docs/cli.md#install).
