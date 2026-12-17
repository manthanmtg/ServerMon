# Database gateway operations

Run one full ServerMon process on the hub. A remote database needs a full installation and a paired Fleet agent on the node. Upgrade the hub, agent and application before enabling publication. Leave the gateway interface unconfigured for private management only.

The hub accepts native TCP clients on one explicitly configured interface. Each database gets its own port. Each connection requires TLS. For a remote database the node opens both the control connection and each data stream to the hub over TLS 1.3 with mutual authentication. This uses separate sockets from FRP, terminal connections, HTTP routing and browser sessions. No database port needs to be exposed on a node.

## Publish during creation

In the hub dashboard, open **Databases → New Database**, choose the deployment host and save the application password. The default creates a private draft. To publish, enable **Network access → Publish through hub**. Enter the DNS name pointing to the hub, select the certificate and choose the allowed client networks. **Host port** belongs to the database machine. **Hub TCP port** is the public port. Leave it blank for automatic allocation or use **Get a port**.

**Manage the hub firewall (UFW)** is selected for new public deployments. Clear it if you manage the firewall separately. **Allow all clients** requires confirmation and permits login attempts from any reachable source. Select **Create and publish** to start. The hub checks the policy, DNS, port and requested UFW support. The host checks backup configuration, deploys privately, verifies the login over TLS and creates an encrypted backup before the gateway publishes. Scheduling can remain off.

The same flow is available through the hub CLI. Use a token with write and execute access. Waiting also requires read access. The interactive prompt accepts the database password.

```sh
servermon create databases --node legion --name orders --engine mongo --data-root /data \
  --publish --hostname orders.example.com --hub-port 27017 \
  --allow 192.0.2.10/32 --manage-firewall --yes --wait
```

Closing the dashboard or timing out in the CLI leaves setup running. Check the deployment card or run `servermon get databases orders --node legion`. Before publication starts, use **Cancel publication** or `servermon run databases cancel-setup orders --node legion --yes` to prevent publication. A deployment or backup already in progress can finish privately. If a step fails, review the card and complete the remaining steps on the existing database. A listening gateway still requires external access checks from an allowed client.

## Endpoint certificates

New publications use **Let’s Encrypt** by default. Existing listeners retain their original trust settings. To migrate, upgrade the full ServerMon app on the database host and hub, disable the listener during a maintenance window, then select **Network & TLS → Endpoint certificate → Let’s Encrypt** and publish again. Update client settings after changing trust modes.

- Point a dedicated DNS hostname directly at the hub interface. Keep inbound TCP 80 reachable by the ACME HTTP challenge. The hub needs a running Nginx, Certbot with its Nginx plugin, OpenSSL, system root certificates, and permissions to run Certbot and read its private keys. Use an existing Certbot account or configure `FLEET_ACME_EMAIL` for registration. Publication uses Certbot’s noninteractive agreement to the ACME terms. Public certificate names are visible in certificate transparency logs.
- The hub runs [Certbot in certificate-only mode](https://eff-certbot.readthedocs.io/en/stable/using.html) with a separate certificate name for each node, database and hostname. It verifies the chain, exact DNS name, key pair and validity before sending the endpoint certificate and key over the authenticated control tunnel. The node keeps that identity in memory. Protect both hosts. The listener state file contains no keys.
- The client TLS session terminates in ServerMon on the database host. ServerMon verifies a separate TLS connection to the loopback engine with the database CA. The engine keeps its private identity for local clients, backups and monitoring. Only publish through trusted hosts. Keep client CIDR restrictions in place.
- The hub checks for changes every five minutes. Within 30 days of expiry it asks Certbot whether renewal is due twice a day. Each new stream uses the refreshed identity after provisioning. Existing sessions can continue. A failed refresh is retried after 15 minutes while the last valid certificate remains usable. An invalid initial identity or expired certificate blocks public access. Check **Network & TLS** and the hub Certbot log. Revoking a listener leaves the dedicated Certbot lineage available for republication. Use Certbot to retire unused lineages after permanent decommissioning.
- For internal DNS, restricted networks or clients requiring direct TLS to the native database, choose **Private CA**. Save **Download private CA certificate** as `ca.crt` in the client working directory. This preserves the original end-to-end TLS path. ServerMon never falls back to this mode after an issuance failure.

## Hub firewall and external access

**Listening** means the hub bound the TCP port and verified its database target. The **Last external TCP connection** timestamp records when a permitted remote peer reached this listener. It resets on restart. It does not prove the client authenticated. To verify access, run a database read from an allowed client with certificate verification enabled.

On a hub with active UFW, select **Manage the hub firewall (UFW)** when publishing. For an existing listener choose **Open in UFW**. Confirm the port and clients. The CLI supports the same choices with a matching client list and port.

```sh
servermon run databases publish orders --node legion --hostname orders.example.com --port 27017 --allow 192.0.2.10/32 --manage-firewall --yes
# Alternatively, for an existing endpoint
servermon run databases open-firewall orders --node legion --port 27017 --allow 192.0.2.10/32 --yes
```

ServerMon appends tagged inbound rules for the selected sources, hub address and TCP port. It leaves UFW activation and existing rules under administrator control. Revocation removes the tagged rules. Failed cleanup retries every 20 seconds and reserves the port until cleanup completes. If a rule disappears, review the policy and select **Repair UFW rules** to restore it. ServerMon does not reopen manually removed rules on restart.

When the option is off, manage firewall rules separately. For timeouts, check any higher-priority deny rules, cloud firewall, routing, and whether the client's public address matches the allowed networks. A managed UFW rule cannot override those restrictions. Keep the database host's private port closed to the internet.

## Connect without typing a port

Under **Databases → More → Network & TLS**, select **Get a port** to fill in a free **Hub TCP port**, type a port to check it, or leave it blank for automatic allocation at publication. A green check means the hub could bind the port at the time of the check. Publication checks again. ServerMon tries the normal client port first (5432 for PostgreSQL, 27017 for MongoDB and 3306 for MySQL), then 15432–15463 in order. To restrict automatic selection, set `SERVERMON_DB_PUBLIC_PORTS=5432,15432,15433` on the hub and restart ServerMon. This ordered list of up to 128 ports replaces the defaults for automatic selection. An explicit port always pins that exact port. Bound ports survive restarts. The allocator checks whether the hub can bind a port. It cannot determine if a firewall or upstream network allows traffic. Test from an allowed client before distributing the URI.

Keep the published target hostname on the database certificate. Supply the password separately. Changing DNS discovery on a listening instance does not require redeployment, password rotation or a new certificate.

### MongoDB

Choose **Manual SRV record** when publishing or select **Enable SRV** on an existing listener. Copy the displayed record into the authoritative zone. For a target of `orders.db.example.com` on port 15432, publish the following record.

```dns
_mongodb._tcp.srv-orders.db.example.com. 60 IN SRV 0 0 15432 orders.db.example.com.
```

For a DNS form in the `example.com` zone, enter service `_mongodb`, protocol `_tcp`, host `srv-orders.db`, priority and weight 0, the actual port, and the fully qualified target. The seed and target are siblings so the SRV record does not shadow a wildcard A record at the TLS hostname. Use a unique seed, a single answer and no TXT options at the seed. ServerMon checks the answer periodically while the listener is healthy. **Recheck SRV** also runs verification. DNS caching can delay updates. A pending, conflicting or unavailable SRV record leaves the direct endpoint usable. Delete manual records at your provider when withdrawing a listener.

Once verified, a [MongoDB SRV client](https://www.mongodb.com/docs/manual/reference/connection-string-formats/) can discover the port. The driver verifies the target using its trust store for Let’s Encrypt or the downloaded certificate for Private CA.

```sh
mongosh 'mongodb+srv://orders_app@srv-orders.db.example.com/orders?authSource=admin&tls=true' --password
```

### PostgreSQL

The direct URI omits the port on 5432. Standard libpq and psql clients use the configured port or their default. For other ports, download **pg_service.conf** and, for Private CA only, **ca.crt** to the same working directory, then run the command below. The [libpq service profile](https://www.postgresql.org/docs/current/libpq-pgservice.html) includes the target, port, application user, database and TLS verification settings. It contains no password. Export it again after host or port changes.

```sh
PGSERVICEFILE=./pg_service.conf psql "service=servermon" -W
```

The optional `_postgresql._tcp.srv-orders.db.example.com` record is for clients that explicitly support SRV discovery. The service file works independently of SRV.

For Let’s Encrypt, use [libpq 16 or newer](https://www.postgresql.org/docs/16/libpq-connect.html) with `sslmode=verify-full` and `sslrootcert=system`. The generated profile explicitly disables SCRAM channel binding because the two TLS sessions have different certificates. Use Private CA when clients require channel binding. Use the standard PostgreSQL SSL negotiation mode.

### MySQL

The generated [MySQL command](https://dev.mysql.com/doc/refman/8.4/en/using-encrypted-connections.html) uses `VERIFY_IDENTITY`. Set `SSL_CERT_FILE` to the client system CA bundle when its location differs from `/etc/ssl/certs/ca-certificates.crt`. Adjust the same path in the URI for your driver.

### Cloudflare-managed SRV

For an authoritative Cloudflare zone, configure these hub service environment variables and restart ServerMon. Keep the token in the protected service environment. Give it DNS edit access only to the intended zone.

- `SERVERMON_DB_DNS_ZONE` holds the authorized DNS suffix, such as `example.com`.
- `SERVERMON_DB_CLOUDFLARE_ZONE_ID` holds the Cloudflare zone ID.
- `SERVERMON_DB_CLOUDFLARE_TOKEN` holds a scoped API token.

Select **Managed SRV · Cloudflare**. ServerMon uses the [DNS records API](https://developers.cloudflare.com/api/dns/records/methods/create/) to create the SRV record. You still control the target A or AAAA records. Existing unrelated records are never overwritten. Revocation stops the listener and removes the matching record only if the ownership comment and record contents still match. Keep the zone and credentials configured through cleanup. Failed cleanup is recorded in the gateway state, retried after restart and blocks republishing that host. Check the hub logs if a record was edited outside ServerMon. For other providers, use manual mode. [Namecheap's setHosts API](https://www.namecheap.com/support/api/methods/domains-dns/set-hosts/) does not list SRV as a supported type.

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
3. Provision the database with that hostname, required TLS and a loopback-only Docker port. Wait for a healthy observation and a completed backup. Publish on an unused hub port from 1024 through 65535 with one to 64 matching-family source CIDRs. Use the smallest practical ranges and restrict the same port in the host firewall. Zero-length prefixes are rejected. To permit login attempts from every address that can reach the listener, select **Allow all clients** and confirm publication. This clears the source restriction for that listener only. TLS, database credentials and firewall rules still apply. ServerMon preserves the access choice on restart. After disabling the listener, publishing it again requires a new opt-in.
4. A listening endpoint has passed DNS, binding and target checks. Confirm external reachability separately. From an allowed source, use full hostname verification with the chosen trust settings. For PostgreSQL, a sample identity check is shown below. Confirm the correct database and user, then check rejection from a denied source, with the wrong CA and with TLS disabled before directing application traffic to it.

```sh
psql 'host=orders.db.example.com port=15432 dbname=orders user=orders_app sslmode=verify-full sslrootcert=system channel_binding=disable' -W \
  -c 'SELECT current_database(), current_user, ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()'
```

## Failure and revocation

- The hub persists the port, node, database ID, hostname and client access policy in `.gateway.json` under the database root. Protect this directory from other writers. Use a single hub process and durable storage. Restarts recheck saved endpoints. A different bind address disables restoration. Revoke all endpoints before changing addresses or restoring old configuration.
- The hub checks DNS and target eligibility every 20 seconds and blocks new clients after 60 seconds without verification. It checks database identity and readiness again for each new stream. There is a 128-connection limit per listener and a one-hour idle timeout. Tunnel heartbeats run every ten seconds. A broken control channel closes data streams. The node retries after five seconds. Authorized endpoints can recover on the next probe.
- Revoke the endpoint on the hub for immediate denial, even while a node is offline. Revocation closes existing sessions and removes saved intent. Verify socket closure and firewall rules. If persistence fails, repair storage and retry revocation before restart. A process restart interrupts active connections. Keep local access for recovery.
- Disable a compromised node in Fleet and revoke its endpoints immediately. Replace compromised certificates and remove the affected issuer from trust before re-enabling the node. Trust material is loaded at startup. Use overlapping trust during planned CA changes. The transport has no automatic certificate issuance or revocation list service.
- A disconnected or timed-out operation may already be accepted. Inspect its operation ID before retrying. Encrypted control messages are bounded at 4 MiB and 64 concurrent requests per node. Transport failures omit remote error text to keep secrets out of logs.

Run `pnpm test databases/gateway fleet/servermonBridge fleet/toml.test --reporter=default` with OpenSSL installed for focused loopback checks. This does not verify a production firewall or replace external engine tests.
