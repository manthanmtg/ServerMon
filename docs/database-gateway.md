# Database gateway operations

Run one full ServerMon process on the hub. A remote database needs a full installation and a paired Fleet agent on the node. Upgrade the hub, agent and application before enabling publication. Leave the gateway interface unconfigured for private management only.

The hub accepts native TCP clients on one explicitly configured interface. Each database gets its own port. The database presents its own TLS certificate and enforces encrypted sessions. For a remote database the node opens both the control connection and each data stream to the hub over TLS 1.3 with mutual authentication. This uses separate sockets from FRP, terminal connections, HTTP routing and browser sessions. No database port needs to be exposed on a node.

## Automatic transport

Use [Enable database hosting from Fleet](databases.md#enable-database-hosting-from-fleet) for a standard installation. The manual certificate and dedicated port settings in the next section are unnecessary in this mode.

The agent generates the machine's private key locally and reports only its public key. The hub pins that key to the enrollment and checks the current pairing. It issues a 30-day client certificate, renewing during the final seven days. The hub creates a temporary signing authority for the running service. On restart or issuer rollover the next authenticated Fleet heartbeat delivers refreshed trust material. The node reloads it automatically. Reconnection can interrupt active remote sessions. Native database trust and application credentials stay independent.

The full node app connects outbound to `/api/fleet/public/database-tunnel` on the hub's HTTPS origin. Forward WebSocket upgrades, Authorization and the X-ServerMon-Database-Node header. Do not log authorization values. A per-node ticket gates the upgrade. The tunnel then verifies both certificates before processing control messages or forwarding traffic. The hub rejects browser origins. Only configure a separate public TCP listener for applications that need one.

The UI stores the selected hub interface in `.hosting-bind` under the hub database root. The service account needs write access there. A manually supplied `SERVERMON_DB_GATEWAY_BIND` takes precedence. Revoke all listeners before changing an established address.

## Configure the transport manually

Use a dedicated private CA. Keep the signing key offline. Issue the hub a server-authentication certificate with a DNS SAN matching the tunnel hostname. Issue each node a unique client-authentication certificate whose common name is the exact 24-character lowercase Fleet node ID. Restrict the private key files to the ServerMon service account. Use PEM files and include intermediate certificates in the leaf chain. Keep this CA separate from the CA used by native database clients. Synchronize system clocks.

Example hub environment for a private deployment

```sh
SERVERMON_DB_GATEWAY_BIND=10.20.0.5
SERVERMON_DB_TUNNEL_BIND=10.20.0.5
SERVERMON_DB_TUNNEL_PORT=19443
SERVERMON_DB_TUNNEL_CA=/etc/servermon/db-tunnel/ca.pem
SERVERMON_DB_TUNNEL_CERT=/etc/servermon/db-tunnel/hub.pem
SERVERMON_DB_TUNNEL_KEY=/etc/servermon/db-tunnel/hub.key
```

Example remote ServerMon application environment

```sh
SERVERMON_DB_NODE_ID=0123456789abcdef01234567
SERVERMON_DB_TUNNEL_HOST=hub.internal.example.com
SERVERMON_DB_TUNNEL_PORT=19443
SERVERMON_DB_TUNNEL_CA=/etc/servermon/db-tunnel/ca.pem
SERVERMON_DB_TUNNEL_CERT=/etc/servermon/db-tunnel/node.pem
SERVERMON_DB_TUNNEL_KEY=/etc/servermon/db-tunnel/node.key
```

Set the database encryption key separately on each database host. Restart the services after changing configuration or certificates. Control traffic defaults to loopback when a tunnel port is set without a bind address. Omit the tunnel variables on a hub serving only its own local databases. Limit the tunnel port by firewall to expected node sources. The agent-only installation cannot answer database requests.

## Publish and verify

1. Inventory existing raw proxies, firewall translations and unmanaged listeners first. Remove bypasses before publishing. Newly reported managed database and Explorer ports are reserved in Fleet for proxy edits, public routes and proxy rollback. The heartbeat can lag and older agents may omit this list. These checks do not remove already running forwards. Where more than 1,024 ports are reserved, the hub rejects enabled proxy edits until inventory fits.
2. Use an explicit IPv4 or IPv6 address assigned to the hub. All DNS A and AAAA answers for the database hostname must match that one address. Split dual-stack records, wildcard binds, mapped addresses and public NAT addresses absent from the interface are unsupported. A direct connection must preserve the original source IP.
3. Provision the database with that hostname, required TLS and a loopback-only Docker port. Wait for a healthy observation and a completed backup. Publish on an unused hub port from 1024 through 65535 with one to 64 matching-family source CIDRs. Use the smallest practical ranges. Zero-length prefixes are rejected. Restrict the same port in the host firewall.
4. A listening endpoint has passed DNS, binding and target checks. Confirm external reachability separately. From an allowed source, use the database CA and full hostname verification. For PostgreSQL, a sample identity check is shown below. Confirm the correct database and user, then check rejection from a denied source, with the wrong CA and with TLS disabled before directing application traffic to it.

```sh
psql 'host=orders.db.example.com port=15432 dbname=orders user=orders_app sslmode=verify-full sslrootcert=/trusted/orders-ca.pem' -W \
  -c 'SELECT current_database(), current_user, ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()'
```

## Failure and revocation

- The hub persists the port, node, database ID, hostname and CIDRs in `.gateway.json` under the database root. Protect this directory from other writers. Use a single hub process and durable storage. Restarts recheck saved endpoints. A different bind address disables restoration. Revoke all endpoints before changing addresses or restoring old configuration.
- The hub checks DNS and target eligibility every 20 seconds and blocks new clients after 60 seconds without verification. It checks database identity and readiness again for each new stream. There is a 128-connection limit per listener and a one-hour idle timeout. Tunnel heartbeats run every ten seconds. A broken control channel closes data streams. The node retries after five seconds. Authorized endpoints can recover on the next probe.
- Revoke the endpoint on the hub for immediate denial, even while a node is offline. Revocation closes existing sessions and removes saved intent. Verify socket closure and firewall rules. If persistence fails, repair storage and retry revocation before restart. A process restart interrupts active connections. Keep local access for recovery.
- Disable a compromised node in Fleet and revoke its endpoints immediately. Replace compromised certificates and remove the affected issuer from trust before re-enabling the node. Trust material is loaded at startup. Use overlapping trust during planned CA changes. The transport has no automatic certificate issuance or revocation list service.
- A disconnected or timed-out operation may already be accepted. Inspect its operation ID before retrying. Encrypted control messages are bounded at 4 MiB and 64 concurrent requests per node. Transport failures omit remote error text to keep secrets out of logs.

Run `pnpm test databases/gateway fleet/servermonBridge fleet/toml.test --reporter=default` with OpenSSL installed for focused loopback checks. This does not verify a production firewall or replace external engine tests.
