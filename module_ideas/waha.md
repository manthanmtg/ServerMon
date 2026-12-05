# WAHA Instances Module

## Purpose

Manage WAHA (WhatsApp HTTP API) Docker instances from ServerMon: connect or deploy
instances, manage WhatsApp sessions (start/stop/restart/logout/QR), monitor health,
and open the WAHA dashboard.

## Scope

- v1: instance registry (connect + guided Docker deploy), session management,
  health monitoring, dashboard redirect/proxy.
- Later: message sending, inbound webhooks, alert-channel delivery (`waha`
  kind in `ALERT_CHANNEL_KINDS`), AI Runner integration.

## Key endpoints (WAHA API)

- `GET /health` (200 = healthy)
- `GET /api/sessions`, `GET /api/sessions/{session}`
- `POST /api/sessions/{session}/start|stop|restart|logout`
- `GET /api/{session}/auth/qr?format=image` (PNG)
- Auth header: `X-Api-Key`

## Environment variables

- `SERVERMON_WAHA_ROOT` — host root for persistent session data (default `/var/lib/servermon/waha`)
- `SERVERMON_WAHA_MOCK=1` — mock the WAHA API for tests/non-host environments

## Managed deployment

Docker run (built by `src/lib/waha/paths.ts`):

    docker run -d --name servermon-waha-<slug> --restart unless-stopped \
      -p <bind>:<port>:3000 \
      -v <root>/<slug>/sessions:/app/.sessions \
      -e WHATSAPP_API_KEY=<generated> \
      -e WHATSAPP_DEFAULT_ENGINE=WEBJS \
      devlikeapro/waha:<tag>

Deleting a managed instance removes the container and its data path
(guarded to stay under `SERVERMON_WAHA_ROOT`). Connected instances are registry-only.

## Dashboard access

The dashboard endpoint (`/api/modules/waha/instances/{id}/dashboard`) behaves
differently for loopback-bound and non-loopback instances:

- **Non-loopback baseUrl** → the browser gets a 307 redirect to
  `<baseUrl>/dashboard`. The browser needs direct network reachability to the
  instance; WAHA handles its own authentication there.
- **Loopback baseUrl** (the default managed deploy binds `127.0.0.1`) → a
  sandboxed read-only proxied preview: ServerMon serves the dashboard HTML
  itself with a `content-security-policy: sandbox` header (scripts disabled),
  a visible "Read-only preview proxied by ServerMon (sandboxed)" banner, and an
  injected `<base href>`. To get the full dashboard, expose WAHA on all
  interfaces (`0.0.0.0`) during deploy and open it directly.
- Sub-path proxying under the dashboard prefix is best-effort (WAHA's Next.js
  dashboard references absolute `/_next` asset paths that cannot be fully
  rewritten); upstream redirects are mapped back to the proxy base.
- The stored API key is injected only as the `X-Api-Key` header on proxied
  upstream requests — never in the redirect target, and upstream cookies/CSP
  headers are stripped.
