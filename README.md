<div align="center">

# ServerMon

**A secure, modular, self-hosted server monitoring and management platform.**

Real-time metrics · Web terminal · Docker management · File browser · AI agent monitoring
— all through a beautiful, theme-aware web interface.

[![Next.js](https://img.shields.io/badge/Next.js-16.1-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-7.0-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4.2-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![codecov](https://codecov.io/gh/manthanmtg/ServerMon/graph/badge.svg?token=94SEBA831Y)](https://codecov.io/gh/manthanmtg/ServerMon)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

</div>

---

## Highlights

- **Multi-factor authentication** — Argon2 password hashing + TOTP (Google Authenticator compatible)
- **Real-time dashboard** — Live CPU, memory, and network charts via Server-Sent Events
- **35 built-in feature modules** — Terminal, processes, Docker, disk, network, firewall, file browser, services, cron jobs, environment variables, AI agents, self-service installs, and more
- **6 stunning themes** — Light, Obsidian, Monokai, Solarized, Nord, and Cyberpunk
- **One-command deployment** — Interactive installer handles Node.js, MongoDB, Nginx, and SSL
- **Modular architecture** — Error boundaries per widget, shared UI components, and a module registry for easy extension
- **Mobile-friendly** — Responsive layout with touch-optimized navigation

---

## Modules

ServerMon ships with a rich set of modules out of the box:

| Module                  | Description                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| **Dashboard**           | Real-time CPU, memory, and system health widgets with live charts                                       |
| **Terminal**            | Full interactive web terminal powered by xterm.js and node-pty                                          |
| **Processes**           | View, search, and manage running processes                                                              |
| **File Browser**        | Navigate the filesystem, preview files, and edit with a built-in CodeMirror 6 editor (20+ languages)    |
| **Browser**             | Browse the web from the server using a temporary Chromium session. [Host setup](docs/browser-module.md) |
| **Docker**              | Monitor containers, images, volumes, and networks                                                       |
| **Disk**                | Disk usage, I/O performance, and storage health monitoring                                              |
| **Memory**              | RAM and swap pressure analysis with top memory consumers                                                |
| **Metrics**             | Real-time CPU and memory chart widgets backed by the shared metrics stream                              |
| **Health**              | Core health status widgets for CPU, memory, and disk pressure                                           |
| **Network**             | Real-time bandwidth, interface stats, connections, and manual or scheduled internet speed tests         |
| **Services**            | Monitor and manage systemd services                                                                     |
| **Cron Jobs**           | View and manage cron schedules and execution history                                                    |
| **Updates**             | Track available system and package updates                                                              |
| **Apps**                | Deploy and operate local Next.js applications from managed release copies                               |
| **Databases**           | Deploy and operate Docker-based MongoDB, PostgreSQL, and MySQL databases                                |
| **Fleet**               | Centralized management of remote nodes, public routes, and reverse proxies                              |
| **AI Agents**           | Monitor AI coding agent sessions running on the server                                                  |
| **Orca**                | Pair a browser, open native Orca, and manage its local service. [Setup and checks](docs/orca.md)        |
| **LLM**                 | Host Ollama models, issue keys and benchmark inference. [Setup and API](docs/llm.md)                    |
| **AI Runner**           | AI automation with profiles, prompts, workspaces, schedules, schedule visualization, and run history    |
| **Script Runner**       | Save, schedule, and run Bash, Python, and Node.js scripts in the background                             |
| **Python Environments** | Build and manage hash-locked Python environments for saved scripts                                      |
| **Self Service**        | Browse and install managed apps, CLI tools, and services                                                |
| **Endpoints**           | Define and execute custom API endpoints, scripts, and webhook proxies                                   |
| **EnvVars**             | Inspect and update host-level user environment variables with OS-aware system instructions              |
| **Certificates**        | Manage SSL/TLS certificates and renewals                                                                |
| **Ports**               | Monitor open ports and listening services                                                               |
| **Hardware**            | Detailed hardware specifications and health info                                                        |
| **Firewall**            | Monitor host firewall posture, default policies, rule exposure, and risks                               |
| **Nginx**               | Discover loaded virtual hosts, create managed reverse proxies, check DNS, and test/reload config        |
| **Security**            | Security configuration and MFA management                                                               |
| **Settings**            | System configuration, appearance themes, branding, and module management                                |
| **System Logs**         | Search and inspect host and application log output                                                      |
| **Users**               | Manage user accounts, roles, and permissions                                                            |
| **WAHA**                | Manage WAHA (WhatsApp HTTP API) Docker instances, sessions, and dashboards                              |
| **Guide**               | Built-in interactive onboarding and documentation                                                       |

### Internet speed tests

The Network page checks for `speedtest` and `speedtest-cli` on the host. When neither is available, manual and scheduled tests automatically use [Cloudflare’s measurement endpoints](https://github.com/cloudflare/speedtest) over HTTPS. No package installation is required. Each fallback run transfers up to 11.1 MB in each direction plus protocol overhead. Cloudflare sees the server’s public IP address. Results show HTTP latency and single-connection throughput, which can differ from Ookla results.

---

## Quick Start

### Production (Ubuntu/Debian)

```bash
git clone https://github.com/manthanmtg/ServerMon.git
cd ServerMon
sudo ./scripts/install.sh
```

The interactive installer walks you through everything. See [DEPLOY.md](DEPLOY.md) for all options including domain setup, SSL, remote MongoDB, and unattended installs.

### Always-On On macOS

```bash
pnpm install
cat > .env.local <<'EOF'
MONGO_URI=mongodb://localhost:27017/servermon
JWT_SECRET=change-this-development-secret
EOF
sudo ./scripts/install-launchd.sh
```

This installs a system `launchd` daemon so ServerMon starts at boot and scheduled runs do not wait for a user login. See [DEPLOY.md](DEPLOY.md) for setup details and management commands.

### Prebuilt Release Artifacts

Tagged releases publish native Linux and macOS tarballs from GitHub Actions so small machines do not need to run `pnpm build` locally. This is especially useful for Raspberry Pi and other low-memory fleet agents.

Release assets are published at [GitHub Releases](https://github.com/manthanmtg/ServerMon/releases):

| Target      | Hub artifact                        | Agent artifact                        |
| ----------- | ----------------------------------- | ------------------------------------- |
| Linux x64   | `servermon-hub-linux-x64.tar.gz`    | `servermon-agent-linux-x64.tar.gz`    |
| Linux arm64 | `servermon-hub-linux-arm64.tar.gz`  | `servermon-agent-linux-arm64.tar.gz`  |
| macOS x64   | `servermon-hub-darwin-x64.tar.gz`   | `servermon-agent-darwin-x64.tar.gz`   |
| macOS arm64 | `servermon-hub-darwin-arm64.tar.gz` | `servermon-agent-darwin-arm64.tar.gz` |

Verify downloads with `SHA256SUMS`:

```bash
BASE_URL="https://github.com/manthanmtg/ServerMon/releases/latest/download"
ASSET="servermon-agent-linux-arm64.tar.gz"

curl -fLO "$BASE_URL/$ASSET"
curl -fLO "$BASE_URL/SHA256SUMS"
grep "  $ASSET$" SHA256SUMS | sha256sum -c -
```

On macOS, use `shasum -a 256 -c -` for the checksum step:

```bash
grep "  $ASSET$" SHA256SUMS | shasum -a 256 -c -
```

Fleet agent onboarding installs from the latest release artifact by default. The generated curl command accepts these optional flags after `bash -s --`:

```bash
# Pin an agent to a specific release artifact
--version v0.1.1

# Keep tracking the latest release artifact
--release latest

# Preserve the old source-build behavior for machines that should track main
--build-from-source --source-ref main

# Use a custom release asset mirror
--release-base-url https://example.com/servermon/releases/v0.1.1
```

Agent installs write `/etc/servermon-agent/install.env`. Fleet-triggered updates and local colocated-agent updates read that file, so release-installed agents continue updating from release artifacts and source-installed agents continue using `git pull`, `pnpm install`, and `pnpm build`.

The Fleet node detail page can also install a full ServerMon hub on a managed node. That flow now defaults to the matching `servermon-hub-<os>-<arch>.tar.gz` release artifact, verifies it with `SHA256SUMS`, and runs the installer in prebuilt mode so Raspberry Pi-class machines do not build Next.js locally. The same form can pin a release version, use a custom release asset base URL, or switch back to source mode with a selected source ref.

Hub installs write `/etc/servermon/env` with `SERVERMON_INSTALL_MODE`, `SERVERMON_VERSION_TARGET`, `SERVERMON_RELEASE_BASE_URL`, and `SERVERMON_SOURCE_REF`. `scripts/update-servermon.sh` reads those values: release installs keep updating from verified hub artifacts, while source installs continue using the git-based update flow.

### Local Development

```bash
git clone https://github.com/manthanmtg/ServerMon.git
cd ServerMon
pnpm install
```

Create a `.env.local` file:

```bash
cat > .env.local <<'EOF'
MONGO_URI=mongodb://localhost:27017/servermon
JWT_SECRET=any-dev-secret
EOF
```

Start the dev server:

```bash
pnpm dev
```

Open **http://localhost:8912** — the setup wizard will create your admin account on first run.

---

## Managing the Service

The [ServerMon CLI](docs/cli.md) monitors instance health, fleet nodes, apps, custom
endpoints, Python environments, disk usage, and processes. It also manages apps,
endpoints, [Script Runner](docs/cli.md#script-runner), and [AI Runner](docs/cli.md#ai-runner).
Install it from the running instance with one command — no source checkout needed:

```bash
curl -fsSL https://servermon.example.com/cli/install.sh | sh -s -- https://servermon.example.com
```

Create a token in **Settings → CLI access**. Use `--context` to choose a saved
instance and `--format json` for scripts and agents. Open an interactive shell with
`servermon terminal`, or connect to a Fleet node with `servermon terminal --node web-01`.
Both shell commands require the token’s **Execute** permission.

Linux installations run three ServerMon units: `servermon` serves the UI/API,
`servermon-apps-worker` performs Apps deploy, update, rollback, and delete jobs,
and `servermon-script-runner-worker` executes queued and scheduled scripts.
The installer treats them as required services.

```bash
sudo systemctl status servermon servermon-apps-worker servermon-script-runner-worker   # check all services
sudo journalctl -u servermon -f                                                        # UI/API logs
sudo journalctl -u servermon-apps-worker -f                                            # Apps operation logs
sudo journalctl -u servermon-script-runner-worker -f                                   # Script Runner logs
sudo systemctl restart servermon servermon-apps-worker servermon-script-runner-worker  # restart after config changes
sudo ./scripts/install.sh --uninstall                                                  # remove completely
```

If the Apps worker is not healthy, new Apps mutations fail with `503` instead
of creating work that cannot be consumed. Check
`journalctl -u servermon-apps-worker -n 100 --no-pager`, repair the worker, and
retry the action.

macOS `launchd`:

```bash
sudo launchctl print system/com.servermon.servermon
sudo launchctl kickstart -k system/com.servermon.servermon
sudo ./scripts/install-launchd.sh --uninstall
```

---

## Configuration

Runtime config lives in `/etc/servermon/env` (production) or `.env.local` (development):

| Variable     | Required | Description                                        | Default                               |
| ------------ | -------- | -------------------------------------------------- | ------------------------------------- |
| `MONGO_URI`  | Yes      | MongoDB connection string                          | `mongodb://localhost:27017/servermon` |
| `JWT_SECRET` | Yes      | Session token secret (auto-generated by installer) | —                                     |
| `PORT`       | No       | Application port                                   | `8912`                                |
| `NODE_ENV`   | No       | `development` or `production`                      | `production`                          |
| `LOG_LEVEL`  | No       | `debug`, `info`, `warn`, `error`                   | `info`                                |

Common optional controls:

| Variable                        | Description                                                              | Default                             |
| ------------------------------- | ------------------------------------------------------------------------ | ----------------------------------- |
| `SERVERMON_SLOW_REQUEST_MS`     | Slow request logging threshold                                           | `2000`                              |
| `SERVERMON_REPO_DIR`            | Source checkout used by self-update actions                              | `/opt/servermon/repo`               |
| `SERVERMON_INSTALL_MODE`        | Update mode for hub installs, either `source` or `release`               | `source`                            |
| `SERVERMON_VERSION_TARGET`      | Release tag or `latest` for release-mode updates                         | `latest`                            |
| `SERVERMON_RELEASE_BASE_URL`    | Custom release asset base URL for release-mode updates                   | GitHub Releases URL                 |
| `SERVERMON_SOURCE_REF`          | Git branch or ref used by source-mode updates                            | `main`                              |
| `SERVERMON_NETWORK_MOCK`        | Set to `1` to use mocked network speedtest data                          | unset                               |
| `SERVERMON_DOCKER_MOCK`         | Set to `1` to use mocked Docker data                                     | unset                               |
| `SERVERMON_FIREWALL_MOCK`       | Set to `1` to use mocked firewall posture data                           | unset                               |
| `SERVERMON_SKIP_STARTUP_JOBS`   | Set to `1` to skip startup jobs (stale session cleanup, schedulers)      | unset                               |
| `SERVERMON_BRANDING_MOCK`       | Set to `1` to use default branding without MongoDB                       | unset                               |
| `SERVERMON_DATABASES_ROOT`      | Host data root for managed database containers                           | `/var/lib/servermon/databases`      |
| `SERVERMON_PUBLIC_IP`           | Public IP used for Apps DNS instructions (falls back to `PUBLIC_IP`)     | unset                               |
| `SERVERMON_MONGO_EXPRESS_IMAGE` | Docker image used for MongoDB web explorers                              | `mongo-express:1.0.2-20-alpine3.19` |
| `SERVERMON_PGWEB_IMAGE`         | Docker image used for PostgreSQL web explorers                           | `sosedoff/pgweb:0.16.2`             |
| `SERVERMON_PHPMYADMIN_IMAGE`    | Docker image used for MySQL web explorers                                | `phpmyadmin:5.2.2-apache`           |
| `SERVERMON_APPS_ROOT`           | Host data root for managed app releases                                  | `/var/lib/servermon/apps`           |
| `SERVERMON_WAHA_ROOT`           | Host data root for WAHA instance session stores                          | `/var/lib/servermon/waha`           |
| `SERVERMON_WAHA_MOCK`           | Set to `1` to use mocked WAHA API responses                              | unset                               |
| `SERVERMON_CHROMIUM_PATH`       | Path to Chromium or Chrome executable for the Browser module             | unset                               |
| `SERVERMON_BROWSER_USER`        | Unprivileged Linux user for Browser module sessions when running as root | `nobody`                            |
| `SERVERMON_ORCA_DISABLED`       | Set to `1` to disable the Orca page, API, Fleet publishing, and setup    | unset                               |
| `SERVERMON_UPDATES_MOCK`        | Set to `1` to use mocked system update data                              | unset                               |
| `SERVERMON_AUTO_UPDATE_CONFIG`  | Server auto-update schedule config path                                  | `/etc/servermon/auto-update.json`   |
| `WEBAUTHN_RP_ID`                | Override the passkey relying party ID                                    | request host                        |
| `WEBAUTHN_ORIGIN`               | Override the expected passkey browser origin                             | request origin                      |
| `AI_RUNNER_MAX_CONCURRENT_RUNS` | Maximum concurrently executing AI Runner jobs                            | `3`                                 |
| `FLEET_HUB_PUBLIC_URL`          | Public hub URL used by fleet install scripts and pair callbacks          | unset                               |

For managed database backups, configure private backup storage and separate encryption keys on each worker host. See [managed database recovery](docs/database-recovery.md#prepare-storage-and-keys) for the required environment variables, key retention, and restore drills.

For LLM endpoints, `SERVERMON_LLM_PUBLIC_URL` sets the advertised gateway origin. Enable `SERVERMON_LLM_TRUST_PROXY=1` for IP allowlists only when trusted ingress overwrites `X-Real-IP` and direct access to the server port is blocked. See [LLM endpoint setup](docs/llm.md) for details.

See [DEPLOY.md](DEPLOY.md#fleet-management-deployment) for the full fleet hub and agent environment variables.

### Disk capacity analysis

ServerMon looks for `gdu` on its `PATH`, verifying each candidate is dundee/gdu v5.39.0 or newer (a `gdu` that resolves to GNU `du`, as installed by Homebrew coreutils on macOS, is skipped). When no usable `gdu` is found, the first capacity scan automatically downloads a pinned, checksum-verified `gdu` v5.39.0 release from GitHub into a managed directory — `/var/lib/servermon/bin` on Linux in production, `~/.servermon/bin` otherwise (override with `SERVERMON_GDU_BIN_DIR`). Set `SERVERMON_GDU_PATH` to an absolute executable path to skip discovery entirely, or `SERVERMON_GDU_AUTO_INSTALL=false` to require a manual install. [gdu releases](https://github.com/dundee/gdu/releases)

In **Disk → Capacity Analysis**, enter a directory and scan — ServerMon analyzes that directory's top level and its total disk usage. Open folders and use the breadcrumbs to move through the results; each folder opens with its own scan, so whole-disk scans stay fast on any host. Revisiting a recently scanned folder reuses its cached results. Scans stay on the selected filesystem; to inspect a separate mount, scan its mount path. Results are held in memory and expire after 20 minutes without a request.

By default, administrators can permanently delete files and folders from Capacity Analysis anywhere on the filesystem **except protected system paths**. Wholesale protection (the path itself and everything inside it) applies to the operating system and irreplaceable state: `/bin`, `/boot`, `/dev`, `/etc`, `/lib`, `/lib32`, `/lib64`, `/libexec`, `/libx32`, `/lost+found`, `/proc`, `/root`, `/run`, `/sbin`, `/snap`, `/sys`, `/usr/bin`, `/usr/games`, `/usr/include`, `/usr/lib`, `/usr/lib32`, `/usr/lib64`, `/usr/libexec`, `/usr/sbin`, `/usr/share`, `/usr/src`, `/var/db`, `/var/lib/apt`, `/var/lib/containerd`, `/var/lib/docker`, `/var/lib/dpkg`, `/var/lib/etcd`, `/var/lib/incus`, `/var/lib/kubelet`, `/var/lib/libvirt`, `/var/lib/lxd`, `/var/lib/mongodb`, `/var/lib/mysql`, `/var/lib/postgresql`, `/var/lib/redis`, `/var/lib/rpm`, `/var/lib/snapd`, `/var/lib/systemd`, and `/var/spool/cron`. `/home` protects only its own entry, so user home directories stay manageable while `/home` itself cannot be removed in one go. Deleting an ancestor of a protected path (such as `/var`, `/var/lib`, or `/usr`) is blocked because it would remove protected content, and top-level filesystem entries stay protected as well. Everything else — including `/var/log`, `/var/cache`, `/var/lib/servermon`, `/usr/local`, and mount points — is deletable with confirmation. Deletion uses `python3` and runs with the ServerMon service account's filesystem permissions, so entries that user cannot remove stay untouched.

For stricter control, set `SERVERMON_DISK_CLEANUP_ROOTS` to a JSON list of canonical directories, for example `'["/srv/app/cache","/srv/build-artifacts"]'`, and restart ServerMon. This replaces the default behavior entirely: deletion is then only possible for strict descendants of the listed directories (the roots themselves are protected). An invalid or unsafe list disables cleanup.

---

## Tech Stack

| Layer           | Technology                                          |
| --------------- | --------------------------------------------------- |
| **Framework**   | Next.js 16.1 (App Router) + TypeScript (strict)     |
| **Database**    | MongoDB 7+ with Mongoose                            |
| **Validation**  | Zod 4.3                                             |
| **Styling**     | Tailwind CSS 4.2 with CSS variable theming          |
| **Charts**      | Recharts                                            |
| **Terminal**    | xterm.js + node-pty                                 |
| **Code Editor** | CodeMirror 6 (20+ language modes)                   |
| **Real-time**   | Server-Sent Events (metrics) + Socket.IO (terminal) |
| **Auth**        | Argon2 + TOTP + JWT sessions                        |
| **Icons**       | Lucide React                                        |

---

## Themes

Switch between **6 built-in themes** from Settings — every module respects the active theme via CSS variables:

| Theme         | Style                            |
| ------------- | -------------------------------- |
| **Light**     | Clean white, indigo accents      |
| **Obsidian**  | Deep dark slate (default)        |
| **Monokai**   | Classic warm dark                |
| **Solarized** | Ethan Schoonover's light palette |
| **Nord**      | Arctic blue-grey                 |
| **Cyberpunk** | Neon pink synthwave              |

---

## Project Structure

```
src/
├── app/                  # Next.js pages and API routes
│   ├── api/              # REST API endpoints
│   ├── dashboard/        # Dashboard page
│   ├── terminal/         # Terminal page
│   ├── docker/           # Docker management page
│   ├── ...               # Other module pages
│   └── setup/            # First-time setup wizard
├── components/
│   ├── ui/               # Reusable components (Button, Card, Badge, Input, etc.)
│   ├── layout/           # ProShell — sidebar + header layout
│   └── modules/          # Widget registry and error boundaries
├── lib/                  # Theme context, metrics context, session, DB, logger, utilities
├── modules/              # Feature modules — each self-contained with module.ts, ui/, types
├── models/               # Mongoose models
└── types/                # Shared TypeScript types
scripts/
├── install.sh            # One-command production installer
├── install-launchd.sh    # macOS launchd installer
├── servermon.launchd.plist # Reference launchd template
├── servermon-launchd-wrapper.sh # Loads env and starts ServerMon under launchd
├── servermon.service     # Systemd unit file
└── nginx.conf            # Nginx reverse proxy template
```

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                    Browser (React)                   │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌────────┐ │
│  │Dashboard │ │ Terminal  │ │  Docker  │ │  ...   │ │
│  └────┬─────┘ └────┬─────┘ └────┬─────┘ └───┬────┘ │
│       │ SSE        │ WS         │ REST       │      │
└───────┼────────────┼────────────┼────────────┼──────┘
        │            │            │            │
┌───────┴────────────┴────────────┴────────────┴──────┐
│              Next.js Custom Server (Node.js)         │
│  ┌─────────┐ ┌──────────┐ ┌──────────┐ ┌─────────┐ │
│  │  SSE    │ │Socket.IO │ │API Routes│ │Middleware│ │
│  │ Metrics │ │ Terminal  │ │  (REST)  │ │  (Auth) │ │
│  └────┬────┘ └────┬─────┘ └────┬─────┘ └─────────┘ │
│       │           │            │                     │
│  ┌────┴───────────┴────────────┴──────────────────┐ │
│  │           systeminformation / node-pty          │ │
│  └────────────────────┬───────────────────────────┘ │
└───────────────────────┼─────────────────────────────┘
                        │
                   ┌────┴────┐
                   │ MongoDB │
                   └─────────┘
```

**Key design decisions:**

- **Single SSE connection** — `MetricsProvider` opens one `EventSource`; all widgets consume via `useMetrics()`
- **CSS variable theming** — colors flow through CSS variables in `globals.css`, applied via Tailwind's `@theme inline`
- **Error boundaries per widget** — one crashing module never takes down the page
- **Middleware-first auth** — all routes require authentication by default; public routes are an explicit allowlist

---

## Security

ServerMon is designed to be exposed to the internet with confidence:

- **Argon2** password hashing with salting
- **TOTP two-factor auth** (Google Authenticator, Authy, etc.)
- **JWT session tokens** with configurable expiry
- **Middleware-protected routes** — every page and API is authenticated by default
- **Rate limiting** on login attempts
- **No hardcoded secrets** — JWT secrets are auto-generated at install time

---

## Deployment Scenarios

| Scenario                       | Command                                                                  |
| ------------------------------ | ------------------------------------------------------------------------ |
| **Basic** (IP only)            | `sudo ./scripts/install.sh`                                              |
| **Domain + Nginx**             | `sudo ./scripts/install.sh --domain mon.example.com`                     |
| **Domain + SSL** (recommended) | `sudo ./scripts/install.sh --domain mon.example.com --ssl`               |
| **Remote MongoDB**             | `sudo ./scripts/install.sh --mongo-uri "mongodb+srv://..." --skip-mongo` |
| **Fully automated**            | `sudo ./scripts/install.sh --unattended --domain mon.example.com --ssl`  |

See **[DEPLOY.md](DEPLOY.md)** for the full deployment guide including upgrading, troubleshooting, logging, and health checks.

### Publishing Release Artifacts

Release artifacts are built and attached automatically when a `v*` tag is pushed:

```bash
./scripts/release.sh patch
```

`scripts/release.sh` follows SemVer for `major`, `minor`, and `patch` bumps, prompts when no bump is provided, updates `package.json`, commits `chore: release vX.Y.Z`, creates the annotated `vX.Y.Z` tag, and pushes the default branch plus the tag.

The release workflow builds Linux and macOS artifacts on native GitHub-hosted runners, prunes development dependencies after the build, generates `SHA256SUMS`, and publishes the assets to the matching GitHub Release.

---

## Development

```bash
pnpm dev          # Start dev server with hot reload
pnpm build        # Production build
pnpm lint         # ESLint
pnpm typecheck    # TypeScript type checking
pnpm check        # Run all checks (release contract + lint + typecheck + build + test)
```

See **[AGENTS.md](AGENTS.md)** for code conventions, module checklists, and CI requirements.

---

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-module`)
3. Follow the [module checklist](AGENTS.md) for new modules
4. Run `pnpm check` to verify everything passes
5. Open a pull request

---

## License

[MIT](LICENSE)
