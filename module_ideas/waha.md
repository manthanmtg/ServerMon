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
