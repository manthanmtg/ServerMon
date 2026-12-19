# Orca in ServerMon

Orca runs as one local development account. ServerMon presents the upstream browser client in **Orca → Workspace** and can supervise a dedicated installation. Setup is available by default. The Orca service and gateway stay off until configured. A paired browser can execute commands as that account. Restrict it to a single trusted ServerMon administrator.

[Workspace screenshot](images/orca/workspace.png) · [Ubuntu terminal](images/orca/linux-terminal.png) · [Native history](images/orca/history.png) · [Synthetic resume](images/orca/resume.png) · [Beacon after a cold boot](images/orca/after-boot.png)

## Set up in ServerMon

Update the Linux node and its Fleet hub with the normal ServerMon updater. The Linux installer stages two root-owned helpers and creates a dedicated, password-locked account. Guided setup works with a persistent ServerMon signing key, MongoDB and an AMD64 or ARM64 Linux node running systemd, cgroup v2 and apt. Leave the manual Orca variables below unset.

1. Sign in as the intended administrator on the node’s HTTPS dashboard and open **Orca** at `/orca`. Select a Linux account and choose **Install & start Orca**. Leave auto-start selected to enable the account’s systemd user manager after logout and start Orca on boot. ServerMon prepares missing dependencies, downloads and verifies the pinned desktop release, installs the service and checks readiness.
2. Choose **Approve in Fleet** and then **Publish Orca** on the hub. Sign in there if prompted. Fleet waits for the node to report its gateway, checks DNS and applies the proxy, certificate and Nginx changes. Approval applies these revisions immediately even when automatic application is off. Return to the original tab. ServerMon automatically checks that the workspace address reaches this gateway.
3. Choose **Pair browser** on a trusted device. Use **Open workspace** on later visits.

For example, `legion-servermon.hub.example.org` automatically gets `legion-orca.hub.example.org`. The second address isolates the workspace from dashboard cookies. No domain entry or separate build is needed. The gateway listens on loopback port 8919. Never forward the runtime port 6768.

**Existing histories** belong to the selected Linux account. The dedicated `servermon-orca` account starts with an empty home. Choose your developer account before installation to use its existing histories. A non-root ServerMon installation requires host approval for each personal account in `/etc/servermon/orca-users` (root-owned regular file, mode 0600, 0640 or 0644, one username per line). A root installation can also select eligible interactive users under `/home`. Selecting an account gives the owner terminal access to it. The saved owner and account are retained across restarts and service uninstall.

**Fleet requirements** include an active systemd agent with a readable HTTPS hub address, a recent bridge heartbeat, and the standard enabled HTTPS route `<node>-servermon.<Fleet domain>` targeting the local ServerMon app. A wildcard or explicit DNS record must already point the new address at the same hub. Fleet checks IPv4 records. It cannot edit an external DNS zone. If DNS is missing, add the record and retry publication. If the agent is unavailable, configure the generated address using the [HTTPS proxy example](#route-https-and-wss). Existing conflicting routes are left intact.

### Using an existing root development account

**Root gives Orca terminals and agents full control of the machine, including credentials and system files.** A compromise of ServerMon or a trusted browser session can compromise the host. Prefer a dedicated account for projects that do not require this authority.

For a new workspace, update the node with the Linux installer. Open **Orca**, select **root (full system access)**, acknowledge the warning and choose **Install & start Orca**. Root is never preselected. Setup uses Linux UID and GID 0, home `/root`, the normal provider homes there, and the separate Orca service profile `/root/.local/share/servermon-orca/profile`. The same ServerMon owner, browser pairing and loopback restrictions apply. This option cannot change an existing workspace’s account or attach to an external runtime.

- If ServerMon already runs as root, the installed helper can offer this option directly.
- If ServerMon runs unprivileged, the host administrator must deliberately grant it root-level Orca control. Add a line containing exactly `root:full-access` to `/etc/servermon/orca-users` and refresh setup. The file must be root-owned with mode 0600, 0640 or 0644. The parent directory and `/root` must be owned by root and deny group and other writes. Symlinks and plain `root` entries are rejected. Only grant this to a trusted service.
- To retire a root workspace, close its terminals, revoke paired devices, uninstall the managed service and remove the Fleet route. For a delegated installation, remove the approval line afterward. Removing delegation alone blocks helper operations and ends gateway sockets on recheck. It leaves the user service and existing background jobs running.

## Manual setup for custom installations

Use this path for an external runtime, custom ports or alternate profiles. A partial manual configuration blocks guided setup.

### Prepare the host

Use the [Orca 1.4.314 desktop distribution](https://github.com/stablyai/orca/releases/tag/v1.4.314). The module checks the CLI, the local runtime version, PID and owner, the renderer entry digest and a WebSocket upgrade. A server-only installation without the renderer cannot open Workspace. The runtime, profiles and provider credentials stay outside ServerMon. Review [Orca's remote server documentation](https://orca.dev/docs/remote-servers) and [license](https://github.com/stablyai/orca/blob/v1.4.314/LICENSE) before rollout.

On Ubuntu 22.04, install the host dependencies. Later Ubuntu versions may use the corresponding t64 packages.

```sh
sudo apt-get install ca-certificates curl dpkg git lsof procps util-linux libgtk-3-0 libnss3 libasound2 libgbm1
```

For managed mode use a normal non-root developer with an active systemd user manager, cgroup v2 and a private persistent local home. Check `systemctl --user status` in that user's login session. Enable lingering only if the administrator approves running after logout. ServerMon must run as the same account or have its normal Linux root service identity with `runuser` available. The service starts Orca as the developer. Avoid environments that mask process ownership or the user bus.

### Configure access

Set the public flag **before building** and keep it set at runtime. Set the other variables only on the server. Replace the example domains, user and Mongo user ID. Use two distinct HTTPS hostnames under the same site so the host-only cookies work in the iframe. Keep both origins dedicated. Omit trailing slashes and default ports.

```dotenv
NEXT_PUBLIC_SERVERMON_ORCA=1
SERVERMON_ORIGIN=https://monitor.example.org
ORCA_ORIGIN=https://orca.example.org
ORCA_OWNER_ID=0123456789abcdef01234567
ORCA_USER=developer
ORCA_MODE=managed
ORCA_PORT=6768
ORCA_GATEWAY_PORT=8919
```

Use the normal private MongoDB and a strong `JWT_SECRET` of at least 32 characters. The browser cannot change the target, account, executable or profile. Choose one host and one profile per installation. Manual mode requires you to arrange routing. Keep the runtime and gateway ports distinct from the main ServerMon port.

Build with `NEXT_PUBLIC_SERVERMON_ORCA=1 pnpm build` and start the custom server with `pnpm start` from the project directory. Include `scripts/orca-service.sh` in the deployment. A plain Next.js server lacks the gateway. Sign out and back in after enabling the module to obtain the new session ID.

### Route HTTPS and WSS

Keep ServerMon behind its normal TLS endpoint with the real Host header. Forward only the dedicated Orca virtual host to **127.0.0.1:8919**. Never publish port 6768. The following example assumes TLS certificates and a default virtual host that rejects unknown hostnames. Use the map in the Nginx http context.

```nginx
map $http_upgrade $orca_connection {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl;
    server_name orca.example.org;
    ssl_certificate /etc/letsencrypt/live/orca.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/orca.example.org/privkey.pem;
    access_log off;
    client_max_body_size 1k;
    location / {
        proxy_pass http://127.0.0.1:8919;
        proxy_set_header Host orca.example.org;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $orca_connection;
        proxy_read_timeout 90s;
        proxy_send_timeout 90s;
        proxy_buffering off;
    }
}
```

Preserve Origin and cookies to the gateway. For a nonstandard public port include it in Host. Permit the client origin in any parent CSP frame-src and connect-src policies. Do not add a blanket same-origin frame restriction on the dedicated origin. Keep upstream security headers intact. Exclude request bodies, response bodies, cookies, URLs with fragments, and terminal traffic from tracing and analytics.

### Install or attach

- **Managed** — Select **Install Orca** and confirm. The installer uses the pinned architecture-specific SHA-256 recorded from the GitHub release, checks the Debian metadata and renderer, and extracts the package as the developer without executing maintainer scripts. Files live under `~/.local/share/servermon-orca/releases`. The `current` link selects one version. The default Orca profile is `~/.local/share/servermon-orca/profile`. An optional absolute `ORCA_PROFILE` overrides it. For an offline installation place the matching release package in `~/.cache/servermon-orca/orca-ide_1.4.314_amd64.deb` (use `arm64` on ARM). The same hash and metadata checks apply. A bad cache entry fails the operation. The generated user unit is `servermon-orca.service`. It uses upstream supervision and disables automatic pairing output. Auto-start is opt-in under Settings.
- **External** — Set `ORCA_MODE=external` (the default), `ORCA_EXECUTABLE` to the absolute CLI path and `ORCA_PROFILE` to the server's exact `ORCA_USER_DATA_PATH` if customized. The Linux default CLI is `/opt/Orca/resources/bin/orca-ide`. Use the CLI wrapper, not the GUI binary. Start or restart this profile yourself only if needed. Existing processes must use an explicit loopback bind, port and public-address refusal. ServerMon never adopts or stops them.

### Choose provider homes

For managed mode only, set these optional absolute directories on the ServerMon host before installing the user service. Use paths owned by the selected developer. Leave them unset to use the account defaults. For external mode set the upstream variables in Orca's own environment instead.

| ServerMon setting        | Orca environment    | History exercised                        |
| ------------------------ | ------------------- | ---------------------------------------- |
| `ORCA_CODEX_HOME`        | `CODEX_HOME`        | Codex sessions                           |
| `ORCA_CLAUDE_CONFIG_DIR` | `CLAUDE_CONFIG_DIR` | Claude projects                          |
| `ORCA_XDG_DATA_HOME`     | `XDG_DATA_HOME`     | OpenCode JSON storage beneath `opencode` |

Changing the XDG root affects other programs launched by Orca too. The upstream scanner can combine a custom home with the developer's default history. These paths select scan roots and **do not isolate accounts**. Use distinct OS accounts and installations when isolation matters. Gemini and Antigravity CLI were tested at their default locations under `~/.gemini`. No arbitrary Antigravity home override is offered. ServerMon does not read history files. Profile changes invalidate old gateway grants. To change the managed paths, uninstall the service using the old settings, set the new paths and install again. Back up the profile first.

For a test launch, run the following as the developer with a fresh profile.

```sh
export ORCA_USER_DATA_PATH="$HOME/.local/share/orca-fixture"
export ORCA_SERVE_RUNTIME=orcad
/opt/Orca/resources/bin/orca-ide serve --bind 127.0.0.1 --port 6768 --refuse-public --no-pairing
```

## Pair, reconnect and revoke

1. Select **Pair browser** on a trusted device and confirm. This rotates unused offers through the upstream CLI. The web client receives the offer in its URL fragment during navigation. No credentials are written to the iframe attribute, job records or diagnostic output.
2. On subsequent visits use **Open workspace** or **Connect**. Switching module tabs keeps the frame mounted. Use **New tab** if embedding is blocked. The separate tab uses the same access checks. If a browser blocks cookies, fix the site relationship first.
3. Open the native project, select a worktree and choose **Agents** in the right sidebar. Check **Workspace**, **Project** and **All**. Review the provider, account and directory before using **Resume in Worktree**. Full-text search is a separate upstream option. An empty index does not establish that no history exists. Only stores visible to this runtime are available. Custom provider homes and signed-in accounts must be configured for Orca's own process.
4. Use **Settings → List devices → Revoke** to invalidate an Orca device. Re-pair explicitly after revocation. Signing out revokes the ServerMon grant and closes sockets on the next check. It leaves Orca's independent pairing records intact. Reopen Workspace after the gateway grant expires. Sign in again after 24 hours.

## Security and operations

The owner API at `/api/modules/orca` verifies the signed session and active admin in MongoDB. GET returns status and recent activity. POST accepts a small JSON command from the configured parent origin. Install, update, restart, stop, uninstall, pair and revoke require confirmation. Lifecycle requests return 202 with an operation ID or 409 for an active operation. The single local lease lasts 25 minutes in guided setup and 15 minutes for manual configurations and a per-user file lock protects service changes. Interrupted work is reported after lease expiry. Check the actual service before retrying.

The gateway exchanges a 30-second single-use ticket via POST for a Secure, HttpOnly, SameSite=Strict host-only grant tied to the login and configured instance. Only hashes of the random tokens are stored. The grant cannot exceed the signed session expiry at launch. Each asset request and WebSocket upgrade rechecks access. Sockets check again every 10 seconds. The fixed paths are `/orca/client/web-index.html`, approved static directories and the WebSocket path `/orca/client` with optional `?orca-client=web`. The gateway does not forward application cookies or authorization. It limits frames to 16 MiB per message, connections to 32 WebSockets and the owner API to 45 requests per minute per process. Configure additional rate limiting at the TLS edge if needed.

**Diagnostics** reports process metrics, probe timing, WebSocket counts and operation results. Service logs expose only recognized lifecycle events from the latest 60 journal entries, capped at 20 facts. Configure journal rotation on the host. Keep copies of diagnostics private because they include host and path information.

- **Port conflict or profile mismatch** — Check `lsof -nP -iTCP:6768 -sTCP:LISTEN` and `orca-ide status --environment local --json` as the intended user. Resolve the conflict outside ServerMon. Never evict an unknown listener.
- **Missing or incompatible client** — Verify that the CLI runs, its dependencies are installed and the renderer belongs to the pinned distribution. Replacing a daemon with a standalone web build is unsupported.
- **Service unavailable** — Check `systemctl --user status servermon-orca.service`, user bus availability, disk space, the home directory and profile locks. Orca handles bounded retries. Do not force-clear a profile lock or add a second restart loop. Save work before stopping or rebooting. The upstream terminal daemon can live in a separate user scope. Close sensitive agent jobs and shells explicitly. Stopping the web service alone may leave them running.
- **403 or failed exchange** — Verify the exact two origins, host headers, owner ID, role and session. Confirm the gateway port is free and the custom server is running. An anonymous direct request for the web entry should return 403.
- **Upgrade** — Check the upstream version in Settings. Only the release pinned in ServerMon is installable. Back up the private profile while stopped before changing versions. A maintainer must validate both packages, update hashes, the stylesheet preload and the version pin together, and repeat the browser test. The installer records the previous target in `previous`. If activation fails before the new program starts it restores that target. Once startup is attempted, check for data migrations before restoring the previous binary and compatible profile. Never roll back a migrated profile blindly.
- **Uninstall** — Confirm **Uninstall service** under Settings to stop and disable the owned unit and remove its unit file and active link. The profile, staged releases, native histories and provider data remain. For changed ports or profiles uninstall the matching old unit before changing settings. To remove module access, remove the Fleet route or gateway virtual host, set `SERVERMON_ORCA_DISABLED=1` and restart ServerMon. Disabling auto-start leaves the account’s linger setting intact since other user services may rely on it.

## Compatibility evidence and release checks

The release under test was **Orca 1.4.314**. The production ServerMon run used an isolated macOS ARM64 orcad profile, disposable MongoDB and local HTTPS on sibling test hosts. Ubuntu 22.04 ARM64 Docker ran the real Linux package and gateway with a fixture launch response in the ServerMon page. The Linux screenshots above show that split setup. The connection counter belongs to the separate parent process.

The managed test used an Ubuntu 22.04.5 AMD64 systemd guest under QEMU. The production parent ran on the workstation. A TLS bridge forwarded the module requests and the dedicated client origin to the guest over loopback SSH tunnels. The guest ran the bundled route and gateway with an HTTP harness supplying the signed test session and Next's deferred callback. The fixture used a dedicated unprivileged user with lingering enabled. This was an emulated host, separate from Legion.

| Checks  | Evidence and limitations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| E01–E04 | Ubuntu AMD64 rejected a damaged package before activation, staged the verified package, started the user unit and passed CLI, PID, loopback, HTTP hash and WebSocket checks. Ubuntu ARM64 extraction and external attach passed. Automated tests cover missing renderer, foreign owner, incorrect PID, unexpected listener and changed ownership during staging.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| E05–E09 | Chromium loaded the real iframe under HTTPS, paired over WSS and sent and received terminal text. Switching tabs, reload, new tab and saved pairing worked. Automated checks deny direct HTTP and socket requests, viewers, unexpected origins and wrong hosts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| E10–E11 | End-to-end Chromium test revoked the newly created device records, saw Orca's Connect screen and paired again. Logout closed sockets and direct access returned 403. Offline simulation followed by reload recovered without a new offer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| E12–E13 | Native Agents → All listed synthetic Codex, Claude, Gemini, OpenCode and Antigravity CLI sessions. The Antigravity fixture lacked a worktree and appeared under Unknown location. The custom-path test covered Codex, Claude and OpenCode. On Ubuntu ARM64, Resume invoked a recording Codex executable in Beacon with the original ID. The transcript checksum was unchanged. No paid provider request or live account continuation was attempted.                                                                                                                                                                                                                                                                                                                                                                                                    |
| E14–E17 | The real supervised ARM64 runtime recovered from a forced exit with a new PID and matching web entry. After a clean guest shutdown, QEMU stalled at reset. A cold boot of the same disk started the enabled AMD64 user service under UID 1000. The profile and terminal listing persisted, and Chromium reopened Beacon using the saved pairing. A terminal listing does not imply a shell process survived a reboot. Separately, a new Bash PTY kept its PID across a user service restart and remained alive after the managed unit was uninstalled. The upstream terminal host owned that process in another cgroup. Do not rely on this for every session.                                                                                                                                                                                         |
| E18     | Tested AMD64 v1.4.313 → v1.4.314 on a separate clean profile. An injected pre-start failure restored the older target and its verified web entry. The forward update retained the marker, recorded the previous target, rejected a downgrade and passed CLI status, PID, HTTP hash, WebSocket and journal checks. The fixture used the already verified staged releases and a longer emulation timeout. No production profile migration was attempted.                                                                                                                                                                                                                                                                                                                                                                                                 |
| E19–E21 | Verified route restrictions, CSRF checks, binary frames, redaction, single-use ticket exchange, session revocation and denial after changing the target profile, provider home, account or origin. Operating-system accounts remain the isolation boundary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| E22–E24 | Exercised desktop and narrow viewport expand/exit, separate tab, terminal focus, keyboard input and scrollback. The browser clipboard API round-tripped fixture text with explicit permission. Direct terminal paste shortcuts did not produce the expected output. Explorer had no upload or download menu in this run, and a simulated file drop created no file. Use the approved host file tools. The AMD64 stop, disable and uninstall checks removed the unit and active link while preserving the profile marker and all six history checksums. Three fresh Chromium sessions loaded the main stylesheet after adding an explicit preload for this release. Other browsers remain untested. The full repository run passed 6,388 tests and skipped 42. The flagged production build, release contract, lint, formatting and type checks passed. |

Observed Linux runtime RSS was about 429 MiB idle and 558 MiB following terminal activity. These samples reflect one process in a disposable container. They exclude the terminal daemon and child processes. The emulated AMD64 guest showed about 478 MiB runtime RSS soon after startup. CPU usage under emulation was high and is unsuitable for sizing Legion. On a representative host sample `ps -o pid,etime,pcpu,rss,comm -p PID` at idle and during an active terminal, then check the upstream terminal daemon separately.

### Reproduce on a disposable host

Use a fresh non-root test account, synthetic data and a private test database. Do not use production credentials. Run `ORCA_SMOKE_FIXTURE=1 bash scripts/orca-linux-smoke.sh` on a systemd Ubuntu host with the dependencies above. The script stages and starts the pinned package, verifies the loopback entry, cycles auto-start and the user service, and verifies retained state after uninstall. It refuses an existing installation. On AMD64 add `ORCA_SMOKE_UPGRADE=1` to stage both verified releases, inject a failure before starting the new version, check recovery and test a forward upgrade and downgrade denial.

For the browser test use a separate, fresh Linux test account named `fixture`. Before starting Orca, create a synthetic Git repository named Beacon on branch main with one commit. Run the fixture script from the ServerMon checkout. It refuses existing history roots.

```sh
git init -b main "$HOME/Beacon"
git -C "$HOME/Beacon" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -m Fixture
ORCA_SMOKE_FIXTURE=1 python3 scripts/orca-smoke-fixtures.py
```

For a custom-path test set `ORCA_SMOKE_CUSTOM=1` when generating the fixtures, then use `$HOME/profiles/codex`, `$HOME/profiles/claude` and `$HOME/profiles/data` respectively in the table above. Expand the absolute paths before configuring the service. Start the runtime with a disposable `ORCA_PROFILE`. Register the repo and create one disposable shell in that profile. Set `ORCA_CLI` to its absolute CLI path.

```sh
export ORCA_USER_DATA_PATH="$ORCA_PROFILE" ORCA_SERVE_RUNTIME=orcad
"$ORCA_CLI" repo add --path "$HOME/Beacon"
"$ORCA_CLI" terminal create --worktree "path:$HOME/Beacon" --title Smoke
```

Run the following from the repository with the same isolated environment as the test ServerMon process, including the disposable admin ID and signing key. The smoke script signs temporary viewer and admin cookies, rotates the test profile's unused offer and types an arithmetic echo into the fixture terminal. It disconnects the browser, revokes the newly paired records and pairs again. Keep the account exclusive to this test. Use `ORCA_SMOKE_LOCAL=1` only with local self-signed `*.sm.test` origins.

```sh
pnpm test src/lib/orca src/app/api/modules/orca
ORCA_SMOKE_FIXTURE=1 pnpm exec tsx scripts/orca-smoke.ts
```

Before release on Legion, repeat the tests with its user manager, TLS edge and intended provider accounts. Reboot after enabling auto-start, verify ownership and pair persistence, disconnect and reconnect the network, and test stop/restart with a disposable PTY. Check each installed provider's fixture, directory, account and resume ID, including custom homes. Verify clipboard, keyboard shortcuts, file transfers, narrow-screen layout and fallback tab. Test revocation and loss of the admin role. Confirm no secret reaches proxy logs. Exercise a compatible upgrade, a failed upgrade and recovery from a protected profile backup. Uninstall and verify native data remains.
