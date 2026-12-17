# Isolated Database Explorer

Explorer is opt-in for local managed databases. Opening Explorer starts a loopback-only Docker sidecar with the application account's permissions. It can read, change and delete application data. Restrict access to the Docker host and its local users. Never expose the sidecar port directly.

## Configure the browser origins

1. Keep ServerMon on its existing HTTPS site. Reserve a wildcard hostname on a different registered domain exclusively for Explorer. Provision wildcard DNS and a trusted wildcard certificate. Use a private network or an authenticated administrative network boundary.
2. Set these variables on the ServerMon host. Use exact HTTPS origins with no trailing slash. Replace the example domains.

   ```sh
   SERVERMON_DATABASE_APP_ORIGIN=https://admin.example.org
   SERVERMON_DATABASE_EXPLORER_ORIGIN=https://*.tools.example.net
   ```

3. Route the wildcard site to the same ServerMon process as the app. Preserve the original Host, Origin, request body and cookies. Reject all paths except the grant exchange and scoped proxy. Disable caching, request-body logging and access logs containing query strings or headers. Terminate TLS before proxying. Do not expose the ServerMon upstream directly. This example assumes a private Nginx server with an existing wildcard TLS configuration.

   ```nginx
   server {
       listen 443 ssl;
       server_name *.tools.example.net;
       ssl_certificate /etc/nginx/tls/tools-chain.pem;
       ssl_certificate_key /etc/nginx/tls/tools.key;
       access_log off;
       client_max_body_size 8m;
       location ~ "^/api/modules/databases/[a-f0-9]{24}/explore/(exchange$|proxy(/|$))" {
           proxy_set_header Host $http_host;
           proxy_set_header X-Forwarded-Proto https;
           proxy_set_header Authorization "";
           proxy_http_version 1.1;
           proxy_buffering off;
           proxy_pass http://127.0.0.1:8912;
       }
       location / { return 404; }
   }
   ```

4. Restart ServerMon. Sign in as an active administrator, open the database's Explorer page and choose **Open Explorer**. Allow a new tab. The new hostname should contain a random label under the wildcard. Check that a read works and that the hub's login and dashboard paths are inaccessible there. Return to ServerMon and select **Stop Explorer**. Confirm the old tab can no longer refresh data.

## Access lifetime and limits

The app sends a one-use POST ticket valid for 30 seconds. The isolated host exchanges it for a Secure, HttpOnly, host-only, SameSite=Strict cookie. Requests check the current administrator, database, sidecar start time, ownership, idle limit and container state. The proxy keeps sidecar session cookies in a bounded server-side jar for each tab's grant. It does not pass browser authentication, upstream cookies or arbitrary headers between sites.

Sessions expire after 30 minutes or on process restart. Closing the tab or signing out of ServerMon alone does not revoke an issued grant. Stop Explorer before leaving the workstation. The grant store is process-local, so clustering without routing both hostnames to the same worker is unsupported. A failed exchange requires opening a new tab. Check the exact origins and host forwarding if the handoff fails.

Explorer traffic is HTTP only. Requests time out after 60 seconds. Uploads are limited to 8 MiB, HTML to 4 MiB and streamed responses to 64 MiB. Use native database tools for large transfers. No WebSocket upgrades, external redirects, service workers or embedding are allowed.
