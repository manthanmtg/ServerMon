# Databases production readiness and Fleet design

> Historical review of the previous implementation. The findings, file references and verification below describe that revision. Use the [current deployment guide](databases.md) for supported operations and limitations. The implementation uses a dedicated outbound mTLS tunnel instead of the original FRP proposal.

Reviewed 17 December 2026 at `bc31c49c`. This is a source review and proposed design. No live infrastructure was changed.

**Recommendation — keep new databases private.** Fleet already discovers running databases and can forward their ports. Before offering managed public endpoints, fix the lifecycle and credential issues below, prove recovery, then ship one complete PostgreSQL path. Enable each other engine only after it passes the same checks.

## What an operator can do today

1. On the private machine, run the paired Fleet agent and a healthy full ServerMon installation with Docker and a working local bridge. Use separate ServerMon metadata databases for the hub and node. The [installation guide](fleet-private-servermon-exposure.md) covers the two processes. Its HTTPS example applies to the web app.
2. On that machine, open Databases, create a **Local only** instance and deploy. Check an actual database login locally. The hub's Databases page manages the hub's own Docker host. There is no remote placement selector or remote lifecycle API.
3. On the hub, inspect **Fleet → node → Proxies → Detected proxy candidates**. The [agent](../src/lib/fleet/agentClient.ts#L491) reads the [local bridge](../src/app/api/fleet/public/servermon-bridge/route.ts#L47). The [snapshot](../src/lib/fleet/servermonBridge.ts#L187) advertises a TCP target on node loopback based on the saved running state. An agent alone can forward an explicitly configured port, but lacks this automatic inventory.
4. In an isolated test network with ingress denied by default, **Add proxy → Save changes** would forward a hub TCP port to that target. Check the proposed port against all hub listeners and other nodes first. Saving can interrupt other tunnels. Test from an allowed private source and verify removal afterward. Do not open this raw port to the internet as a shortcut.
5. Leave **Public route** off on the database. It sets Docker's host binding to `0.0.0.0`. Its hostname field affects advertised connection details and MongoDB certificate generation. It creates no DNS, hub listener, access policy or Fleet route. [Normalization](../src/lib/databases/service.ts#L342) · [Docker publish arguments](../src/lib/databases/service.ts#L431) · [Docker port publishing caveats](https://docs.docker.com/engine/network/port-publishing/)

### Why the two routing screens differ

[Proxy suggestions](../src/modules/fleet/ui/details/ProxyRuleTable.tsx#L67) support raw TCP. The editor chooses a port against one node's rules and [saves a generic rule](../src/modules/fleet/ui/details/ProxyRuleTable.tsx#L230) without the database ID. A replacement process on that port could receive traffic. [Fleet Public Routes](../src/lib/fleet/routeSuggestions.ts#L83) excludes database suggestions. Although the model accepts TCP, the [Nginx renderer](../src/lib/fleet/nginx.ts#L129) sends HTTP and the [health check](../src/lib/fleet/publicRouteLifecycle.ts#L63) builds a web URL. A web certificate or ServerMon login page cannot secure a native SQL session.

The [FRP renderer](../src/lib/fleet/toml.ts#L22) uses a wildcard bind address and omits `proxyBindAddr`, which [defaults to the bind address](https://gofrp.org/en/docs/reference/server-configures/). Reachability depends on the deployed configuration and firewall. A separate public gateway can be bypassed if its backend port is also reachable. The [client renderer](../src/lib/fleet/toml.ts#L108) maps `tlsVerify` to a framing option and supplies no trust anchor. [FRP documents peer verification separately](https://gofrp.org/en/docs/features/common/network/network-tls/). The server renderer can also emit two conflicting `transport.tls.force` assignments. Test the generated files with the shipped FRP binaries.

## Immediate checks for an existing installation

- Compare the actual published sockets on each Docker host and hub against inventory, including IPv6 and generic Fleet forwards. Restrict unintended access at the network boundary first. A saved private setting alone is insufficient.
- Inventory potentially colliding database and Explorer names before using stop, deploy, Explorer or delete on affected instances. Verify container IDs and volume paths manually for ambiguous records.
- If PostgreSQL or MongoDB Explorer has been used, treat its stored logs as sensitive. Restrict access, fix logging before reopening Explorer, rotate affected credentials and verify old credentials fail. Avoid copying raw logs into tickets.
- Confirm an independently recoverable backup before changing an existing database. Schedule changes that restart shared tunnels or replace containers in a maintenance window.

## Release blockers

### 1. Credentials and Explorer isolation

- **Reproduced with synthetic data.** Mongo Express and pgweb receive URLs with passwords. The [redactor](../src/lib/databases/service.ts#L302) checks for keywords and misses ordinary URL assignments. [Command logging](../src/lib/databases/service.ts#L868) puts the value into [Explorer logs returned by the admin API](../src/lib/databases/service.ts#L779), even though the connection field is masked. Stop recording argument values, sanitize stdout and failures, restrict historical log access, scrub retained copies under the retention policy and rotate affected credentials through the engine. Check exports and backups too. The review found no evidence about access to actual production credentials.
- [Stored passwords and extra environment values](../src/models/ManagedDatabase.ts#L59) are ordinary fields. [Initialization](../src/lib/databases/service.ts#L387) uses Mongo root, reuses the MySQL application password for root and lets extra variables override managed values. Use versioned encrypted secret references with keys outside the metadata store, per-instance bootstrap secrets, separate least-privilege app, backup and probe users, an environment allowlist and restricted file mounts. Keep secret values out of Docker arguments, labels, Fleet messages and audit records.
- The [proxy](../src/app/api/modules/databases/%5Bid%5D/explore/proxy/%5B%5B...path%5D%5D/route.ts#L33) can pass session cookies and Authorization to sidecars, pass back Set-Cookie and remove frame and content policies. Isolate Explorer on a separate origin with a scoped short-lived session, explicit header allowlists, restricted framing and bounded requests. No public Explorer endpoint. [Failed startup](../src/lib/databases/service.ts#L1158) needs cleanup too. Current [idle cleanup](../src/lib/databases/service.ts#L1033) selects only running records.
- Recheck active user and permissions on every sensitive request, following [LLM management](../src/lib/llm/management.ts#L56). Separate view, operate, publish, restore, rotate and purge permissions. Require recent authentication for destructive and exposure changes. Record actor, target, request ID, revision and outcome.

### 2. Data loss and incorrect exposure

- **Reproduced with a Docker spy.** Stopping `orders` requests forced removal of `servermon-db-explorer-orders`, also the valid database container name for `explorer-orders`. [Database naming](../src/lib/databases/service.ts#L430) · [Explorer naming](../src/lib/databases/service.ts#L875) · [stop](../src/lib/databases/service.ts#L1305). Use immutable IDs, distinct namespaces and owner, kind and generation labels. Verify the inspected container ID and mount before acting. Quarantine ambiguous legacy names.
- **Reproduced with a Docker spy.** A [stopped instance edit](../src/lib/databases/service.ts#L810) can change public to local. [Start](../src/lib/databases/service.ts#L1300) then starts the old container unchanged while the response says loopback. Block drifted starts. Show requested and observed bindings separately. Disallow engine swaps and major upgrades through ordinary edits. Use native credential rotation with login verification instead of rewriting initialization settings.
- [Delete](../src/lib/databases/service.ts#L1317) ignores Docker removal failures, erases the data directory and removes the record. Sibling TLS material can survive. Default to retiring the service and retaining data. Require independent confirmation, a verified recovery point, closed endpoints, absent owned containers and canonical path containment with symlink checks before purge. Preserve a retryable tombstone on failure. Release secrets, certificates and port leases only after cleanup.
- [Deploy](../src/lib/databases/service.ts#L1220) removes the existing container before pulling and treats detached startup as running. [The route](../src/app/api/modules/databases/%5Bid%5D/deploy/route.ts#L21) acknowledges unpersisted work. [Listing](../src/lib/databases/service.ts#L793) trusts saved status. Preflight disk, memory, port, ownership, image digest and backup first. Pull before stopping. Drain clients, stop gracefully, start exactly one writer per data directory, authenticate and query before marking ready. Retain the prior spec and image. Never boot an older engine against migrated files without proven compatibility.

### 3. TLS is incomplete

The [templates](../src/lib/databases/templates.ts#L8) list PostgreSQL 15–17, MongoDB 7–8 and MySQL 8–9. The [URI generator](../src/lib/databases/templates.ts#L71) expresses client preferences. Only the [MongoDB launch branch](../src/lib/databases/service.ts#L444) configures database-side TLS. Do not infer actual server policy from `sslMode`.

| Engine     | Current gap                                                                                                                                                              | Required server and client behavior                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL | No managed server certificate or host rules. [pgweb forces SSL off](../src/lib/databases/service.ts#L513).                                                               | Enable [server TLS](https://www.postgresql.org/docs/17/ssl-tcp.html), enforce ordered [hostssl and plaintext rejection rules](https://www.postgresql.org/docs/17/auth-pg-hba-conf.html) for both address families, use SCRAM and [verify-full](https://www.postgresql.org/docs/17/libpq-ssl.html) with the correct CA.                                                                                                                                          |
| MySQL      | The image may provide TLS, but the module does not enforce it or provision a hostname certificate.                                                                       | Install CA, leaf and key, set `require_secure_transport=ON`, provide driver-specific [VERIFY_IDENTITY settings](https://dev.mysql.com/doc/refman/8.4/en/using-encrypted-connections.html) and verify the negotiated session.                                                                                                                                                                                                                                    |
| MongoDB    | `requireTLS` and a private CA exist. The client receives no managed trust bundle or client certificate. Explorer uses a Docker IP generally absent from the certificate. | Require TLS and hostname checks. Explicitly choose server-authenticated TLS with SCRAM or issue client certificates for mutual TLS. [MongoDB defaults to requiring client certificates in this configuration](https://www.mongodb.com/docs/manual/reference/configuration-options/#mongodb-setting-net.tls.allowConnectionsWithoutCertificates). Test the image entrypoint, file ownership and Explorer using an internal DNS alias covered by the certificate. |

[Mongo certificate checks](../src/lib/databases/service.ts#L207) run at deploy time. Both [database](../src/lib/databases/service.ts#L448) and [Explorer](../src/lib/databases/service.ts#L572) mount the directory containing the CA signing key. Keep signing keys outside both containers. Deliver only the server chain and leaf key to the engine, and public trust material plus any dedicated client identity to clients. Validate DNS/IP inputs before certificate generation. Reissue on hostname change, schedule renewal independently of deploy, stage atomically, reload or restart safely and probe the served fingerprint. Preserve the last valid pair on failure. Overlap trust during CA rotation.

## Proposed hub-managed deployment

Example for a PostgreSQL database named `orders` running on `fleet-02` behind NAT. All ports below are illustrative.

```text
Operator → Hub Databases UI → durable job → paired agent → node database worker → Docker
                                               ↑
                                  agent connects outbound to hub

Application with approved source IP
  → orders.db.example.com:15432       DNS points to the hub
  → hub TCP gateway                   source policy, limits and connection logs
  → hub 127.0.0.1:41001               isolated FRP backend
  → authenticated reverse tunnel      initiated by fleet-02
  → fleet-02 127.0.0.1:5432           private Docker publish
  → PostgreSQL                        presents certificate for orders.db.example.com
```

The application speaks the native protocol all the way to the database. ServerMon and Next.js stay out of the query path. The hub can disable access without stopping the database. Losing the hub breaks this remote path, while applications connected directly on the node can continue. This design has one writer, one data host and one gateway. High availability needs independent gateway redundancy and engine-specific replication, promotion and fencing.

### Operator experience

1. **Create** — choose Hub or a capable paired node, engine, approved version, storage, resource limits, backup policy and application identity. Show free space and verified Docker readiness. Default to private access.
2. **Publish through hub** — choose private network access first or explicitly select a public TCP endpoint. Require allowed source CIDRs and a verified DNS name for public use. Reserve a stable port per hub IP and database. Do not depend on HTTP paths or hostname multiplexing across native clients.
3. **Connect** — show the local and hub addresses separately with observed TLS identity, expiry, latest verification and CA download. Copy a password-free command with a prompt or secret reference. For example, after successful publication an authorized operator could use the following command.

   ```sh
   psql "host=orders.db.example.com port=15432 dbname=orders user=orders_app sslmode=verify-full sslrootcert=/trusted/orders-ca.crt" -W
   ```

4. **Operate** — expose health, endpoints, users, backups, Explorer and audit history on the same instance. Distinguish database readiness, node freshness, tunnel state, external reachability and last successful restore. Provide separate actions for disable endpoint, stop database, retire and purge. Replace the [simulated progress and 90-second polling loop](../src/modules/databases/ui/DatabasesPage.tsx#L108) with persisted job stages. Correct the [full-copy label](../src/modules/databases/ui/DatabaseDeploymentCard.tsx#L243) which currently copies a masked URI.

### Control and ownership

- Factor [service.ts](../src/lib/databases/service.ts) into a common lifecycle worker and engine adapters for initialization, probe, TLS, user rotation, backup, restore and upgrades. Source version and feature choices from one capability contract shared by form and API. Keep Docker paths and commands local to the target.
- Follow the [LLM provider](../src/lib/llm/provider.ts#L26), [signed bridge](../src/lib/llm/bridge.ts#L91) and [persisted jobs](../src/lib/llm/jobs.ts#L52) patterns. Use a dedicated database capability and per-node authenticated channel independent of terminal access. Initially require the existing full installation plus agent. Show older and agent-only nodes as unsupported for managed operations. Add a standalone worker later if needed.
- Hub owns placement, desired revision, jobs and ingress. Node owns storage, secrets, applied revision and runtime observations. A node-local instance stays locally owned until explicit adoption verifies its identity and backup. After adoption, fence conflicting local edits. Reject stale owner generations, disabled or unpaired nodes and maintenance operations outside policy. Keep emergency access revocation available.
- Deliver typed operations with node ID, immutable instance ID, revision, operation ID, expiry and signed request nonce. Never send arbitrary shell commands or Docker arguments. Persist acceptance and outcome at the node. On a lost reply, query status with the same operation ID before retrying. Serialize mutations per instance with renewable leases and fencing. Reconcile abandoned jobs on startup. Never replay a purge based on a timeout.
- Keep heartbeat inventory bounded and paginated on demand. The [current snapshot](../src/lib/fleet/servermonBridge.ts#L70) caps candidates at 100 including ServerMon. Report observation timestamps and explicit unknown states on stale data.

| Proposed record   | Minimum durable state and constraints                                                                                                                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ManagedDatabase   | Instance ID, owner, target, engine, image digest, storage ID, requested and applied revisions, observed binding and health, secret references. Unique target and slug, plus exclusive host port and volume reservations.                                    |
| DatabaseOperation | Actor, action, idempotency key, request hash, expected revision, lease, generation, step, timestamps, sanitized result. Return the existing operation on identical retry. Reject a changed payload with the same key.                                       |
| DatabaseEndpoint  | Instance ID and generation, hub, DNS name, public socket, backend socket, tunnel identity, source policy, certificate reference, desired and observed states, last probes. Atomic hub-wide socket reservations including conflicts with unmanaged services. |
| DatabaseBackup    | Instance, engine and tool versions, consistency mode, recovery time covered, encrypted object reference, key version, checksum, retention and last restore evidence.                                                                                        |

Extend `/api/modules/databases` with target-aware inventory and creation. Keep deploy and action routes as adapters. Return `202 { operationId }` only after durable acceptance. Add operation status and instance-scoped endpoint, backup, restore and credential-rotation routes. Validate all inputs server-side, require expected revisions on changes, return 409 for conflicts and expose retryable unavailability explicitly. Limit list responses to summaries. Fetch sanitized logs separately.

### Publication and revocation

1. Check current authorization, binding, database identity, DNS A and AAAA, certificate names, firewall posture, unique port reservations and backup policy. Reject wildcards in source policy by default. Block generic Fleet rules that would bypass managed database or Explorer policies, including alternate addresses on the same host. Surface existing unmanaged forwards for review.
2. Run a separate database tunnel service with hub proxy listeners restricted to loopback and a reserved backend range. Verify both peers and enforce each node's right to register only its assigned tunnel and ports at the hub. A [shared Fleet token](../src/lib/fleet/hubAuth.ts#L7) alone cannot establish ownership. Do not globally change existing FRP bindings. Isolate database connections from [shared frpc restarts](../src/lib/fleet/agentClient.ts#L974).
3. Stage a validated layer-4 gateway configuration, for example [Nginx stream](https://nginx.org/en/docs/stream/ngx_stream_proxy_module.html) when installed. Apply source restrictions before forwarding, enforce limits and use database-appropriate idle timeouts. Configure IPv4 and IPv6 deliberately. Do not trust client-supplied forwarding headers. Use TCP pass-through with native TLS negotiation.
4. Verify the intended target and authenticated read through the private backend. Enable restricted ingress, then test from an approved external probe and an unapproved source. Verify plaintext refusal, CA chain, hostname and database identity. Mark active only after success. On failure roll back ingress, report the failed stage and retain reservations until closure is confirmed.
5. Disable ingress first on revoke, close existing sessions for emergency revocation, remove tunnel registration, verify socket closure and only then release reservations. An offline node cannot block hub-side denial. Persist a revoked generation so reconnection cannot resurrect it. Fence stale backends on port reuse, identity mismatch or expired authorization. Never fall back to direct binding.

## Recovery and rollout

[Fleet backups](../src/app/api/fleet/backups/route.ts#L30) cover configuration. Database contents need separate engine-consistent backups. Set a maximum tolerable data-loss window and recovery time for each workload before promising a service level. Schedule encrypted off-node copies with retention, checksums and independent key recovery. For tighter recovery windows, validate [PostgreSQL base backups plus WAL](https://www.postgresql.org/docs/17/continuous-archiving.html), [MySQL backups plus binary logs](https://dev.mysql.com/doc/refman/8.4/en/point-in-time-recovery.html), and a supported [MongoDB replica-set backup strategy](https://www.mongodb.com/docs/manual/core/backups/). Do not promise point-in-time recovery for today's standalone containers.

Restore into a fresh isolated instance, verify application reads, permissions and integrity, measure elapsed time and identify the newest recovered transaction. Require explicit cutover and keep the original volume through the rollback window. Prevent concurrent writers during cutover. Alert on stale backups, failed restores, disk pressure, connection saturation, repeated restarts, failed logins, certificate expiry, tunnel churn and policy drift.

| Order | Deliverable                           | Evidence required before advancing                                                                                                                                                                             |
| ----- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Contain immediate risks               | Regression tests for log secrecy, proxy isolation, colliding names, stale binds and failed removal. Inventory live listeners before modifying legacy deployments.                                              |
| 2     | Durable local operations and recovery | Real Docker tests for failed pulls, out-of-space, duplicate deploy, crash recovery, credential rotation, graceful stop and restoration after simulated node loss.                                              |
| 3     | Private Fleet management              | Create, observe, stop and restore PostgreSQL from the hub. Test stale jobs, revoked nodes, lost acknowledgments and control-plane outages.                                                                     |
| 4     | Opt-in PostgreSQL hub endpoint        | Real external client, denied source, wrong CA and name, plaintext refusal, IPv6, certificate renewal, tunnel restart, port contention, offline revocation and long-lived connections during unrelated changes. |
| 5     | MySQL and MongoDB parity              | Repeat the full engine, client, Explorer, backup and network matrix for each advertised version. Keep unsupported combinations disabled.                                                                       |

Migrate additively with feature flags. Classify old instances as local and existing wildcard binds as **legacy direct exposure** until inspected. Preserve working paths and volumes. Require operator-assisted adoption for ambiguous ownership or raw proxies. Disable new publication independently of database operation. Test rollback by closing the new listener while retaining private service. Never silently restore a public binding.

## Verification scope

The focused Vitest run passed 116 tests across 23 files, including 63 Databases tests. Four additional temporary checks used test doubles for Docker, persistence and HTTP to reproduce the two Explorer credential cases, stale start and container-name collision. They were removed after the review. The Docker daemon was unavailable. No live engine startup, public connection, certificate renewal, multi-host failure or restore was verified.

```sh
pnpm test databases fleet/servermonBridge fleet/routeSuggestions fleet/toml fleet/nginx.test fleet/publicRouteLifecycle ProxyRuleTable public/servermon-bridge --reporter=default
```
