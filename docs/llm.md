# LLM

Use **LLM** at `/llm` to connect Ollama, run a chat locally and give each application a stable URL and a separate credential. The same module runs on a hub or on a full ServerMon installation on a Fleet node. An agent-only machine can host the model with the hub providing the UI and public API.

For a complete example, follow [Host Qwen 3.5 9B on a ServerMon Fleet node](qwen-3.5-9b-setup.md) from installation through your first authenticated chat request.

![Connecting an Ollama host](images/llm/welcome.png)

## Connect a host

1. Run the standard ServerMon custom server with MongoDB and a strong JWT secret. Use one server process per database. The job consumer and monitor start with the normal startup jobs. The initial connection creates indexes automatically, with no manual migration. Back up the database before upgrading.
2. Keep Ollama on `127.0.0.1:11434`. On an existing installation, configure [local-only inference](https://docs.ollama.com/faq) with `OLLAMA_NO_CLOUD=1` in the Ollama service and restart it yourself. ServerMon rejects known cloud models and has no cloud fallback. Only register services you control. In a container, loopback belongs to that container.
3. As an administrator, choose **Add instance**, select **This server** or a paired node and test the connection. An offline host can be registered for installation or recovery. Specify additional allowed listener ports on the target host using `SERVERMON_OLLAMA_PORTS=11434,11435`. Restart the app or agent after environment changes.
4. For a paired node, upgrade both ends, enable the existing Fleet terminal bridge with FRP TLS and keep clocks synchronized. The hub resolves the agent's private FRP listener, signs a fixed operation with the per-agent bridge credential and streams over that connection. The agent checks the signature, timestamp, nonce, operation and local port. No shell session is opened. Keep the listener private. A separate public FRP rule for Ollama is unnecessary and unsafe.
5. In **Models**, choose a local model from inventory or use **Pull model** with a name from the [Ollama registry](https://ollama.com/library). Check the reported capabilities before choosing chat, tools, vision or embeddings. Use **Try** for direct chat. A provider without capability metadata needs an upgrade before inference.

## Optional managed installation

For a clean Linux x86-64 or ARM64 systemd host, install curl, GNU tar, zstd and sha256sum. The app or agent must already run with appropriate root privileges. Do not elevate an unprivileged deployment just for this feature. Configure the following on the target process and restart it.

| Setting                    | Value                                                                                                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SERVERMON_OLLAMA_MANAGE`  | `1` to enable managed installation and controls                                                                                                                  |
| `SERVERMON_OLLAMA_VERSION` | A verified stable release in `major.minor.patch` form                                                                                                            |
| `SERVERMON_OLLAMA_SHA256`  | Lowercase SHA-256 of the matching `ollama-linux-amd64.tar.zst` or `ollama-linux-arm64.tar.zst` from [Ollama releases](https://github.com/ollama/ollama/releases) |

Register port 11434, expand **Installation and service controls**, review the proposed operation and confirm. Watch **Job history**. This downloads a pinned archive over HTTPS, verifies its checksum and extracts it under `/opt/servermon-ollama`. The `servermon-ollama.service` systemd unit uses a dynamic user, state under `/var/lib/servermon-ollama`, loopback binding and cloud disabled. Drivers, existing Ollama units and firewall settings are left alone. GPU access depends on host permissions. For unsupported setups follow the [manual installation guide](https://docs.ollama.com/linux).

Start with concurrency 1, one loaded model, context 4096 and keep-alive 5 minutes. Editing the policy changes ServerMon admission and inference defaults. **Configure** separately previews and applies the managed systemd override, restarts the unit and checks readiness. **Rollback** restores the previous override. Other units are read-only. For upgrades change the pinned version and checksum, restart ServerMon, poll again and confirm **Upgrade**. A failed readiness check attempts to restore the previous build. To revert a completed upgrade pin the previous verified release and run the same operation. Review job logs and `journalctl -u servermon-ollama.service` after a failure.

## Publish a model

Choose **Endpoints → New endpoint**. Use a durable slug, a local model and an independent public alias. Select the protocol, limits and permitted overrides. Copy the base URL from the saved endpoint. Test chat through **Test in playground**, then create a client key. The full key is displayed once. Keep it in the client secret store as `SERVERMON_LLM_KEY`, separate from the URL. Never use a query parameter.

On a ServerMon host already behind HTTPS, its existing origin serves the endpoint. For a dedicated hostname create a DNS record pointing to the hub, provision a certificate, and use the route in **LLM → Settings** inside a dedicated TLS server block. Replace the port for a nonstandard installation. Validate the Nginx configuration before reloading.

```nginx
location ^~ /api/llm/endpoints/ {
    client_max_body_size 5m;
    proxy_pass http://127.0.0.1:8912;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header Authorization $http_authorization;
    proxy_buffering off;
    proxy_read_timeout 1900s;
}
location / { return 404; }
```

Set `SERVERMON_LLM_PUBLIC_URL=https://models.example.com` on the gateway to advertise this origin. It only changes generated client links. The gateway remains reachable on the authenticated API paths of the original origin. For IPv4/CIDR rules, set `SERVERMON_LLM_TRUST_PROXY=1` **only** if all access goes through trusted ingress overwriting X-Real-IP and direct access to the server port is blocked. No cross-origin browser access is enabled. Use keys from a trusted application backend.

```bash
export SERVERMON_LLM_BASE=https://models.example.com/api/llm/endpoints/project/v1
curl -N "$SERVERMON_LLM_BASE/chat/completions" \
  -H "Authorization: Bearer $SERVERMON_LLM_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"project","messages":[{"role":"user","content":"Explain a load average"}],"stream":true}'
```

```python
import os
from openai import OpenAI

client = OpenAI(base_url=os.environ["SERVERMON_LLM_BASE"], api_key=os.environ["SERVERMON_LLM_KEY"])
print(client.chat.completions.create(model="project", messages=[{"role":"user","content":"Hello"}]))
```

**Client setup** also generates JavaScript and [OpenCode custom provider](https://opencode.ai/docs/providers/) configuration. Use the alias shown in the panel. OpenAI support is a subset covering GET `/v1/models`, POST `/v1/chat/completions` (SSE or JSON) and POST `/v1/embeddings` (float or base64). Native endpoints instead allow POST `/api/chat` and `/api/embed`. Set stream explicitly. The adapter maps chat to [Ollama's native API](https://docs.ollama.com/api/chat) to enforce context, output and keep-alive and retain timing information. Only inline PNG, WebP or JPEG data is accepted for vision. Tools are returned for client review. ServerMon never executes them. Unknown parameters and management operations are rejected.

Keys are scoped per endpoint and operation. Only a digest and non-secret prefix are stored. For seamless rotation create a second key, switch the client, verify last use and revoke the old one. **Rotate** invalidates the old secret immediately. Revocation and disabling prevent new requests. Already admitted work, including queued requests, may finish. Quotas count authenticated calls including model listing, using fixed minute and UTC day windows. Limits are shared by all keys for the endpoint. Concurrency is shared across endpoints on the same instance within one ServerMon process. Do not point multiple gateways at the same listener if you rely on this limit.

## Playground recovery

Once ServerMon accepts a turn, you can close the page, switch networks or leave the app. Reopen Playground with the same account and target to see the latest saved reply. The browser retries progress reads automatically. It never resubmits an uncertain prompt. **Stop** cancels generation and keeps the last saved output. **Clear** cancels generation and deletes the conversation.

Instance and endpoint time limits still apply. If the server process restarts during inference, the next read marks the reply interrupted after 45 seconds without a heartbeat. Review the partial answer before regenerating. A provider restart or network interruption between ServerMon and Ollama can also end the run.

## Access, operations and privacy

- Live active ServerMon accounts default to viewer. Grant inference on enabled endpoints using comma-separated user IDs in `SERVERMON_LLM_USERS`. Grant direct inference, model actions and benchmarks with `SERVERMON_LLM_OPERATORS`. Administrators manage hosts, system services, routing, application keys and opt-in AI analysis. Endpoint owner is attribution. Network restrictions apply to external key access.
- **Overview** shows the selected window within the latest 500 events and 300 host samples. Older request records are paged under **Activity**. Polls normally run every minute. A last success older than 150 seconds is marked stale. API reachability and systemd state are separate. A loaded model can be idle. Models sharing layers may inflate summed logical sizes.
- Sizing uses weights plus a 10% allowance and an illustrative 128 KiB of cache per context token. Real KV cache size depends on architecture and precision. Allow for other workloads and CPU offload. Swap is excluded. The first NVIDIA GPU is sampled when nvidia-smi works. Missing values are unavailable. Free disk refers to the configured model filesystem or host root.
- The gateway records queue time, total duration and time to the first content, reasoning or tool delta. Token rates divide Ollama counts by the corresponding nanosecond durations converted to seconds. Cold load is shown separately. Direct traffic bypassing ServerMon is unobserved.
- Subscribe to `llm.alert` in **Fleet → Alerts**. Polls detect offline hosts, low disk or RAM against configured reserves, GPU temperature at least 85 °C twice, a saturated queue, or three failures or slow first tokens over 15 seconds in the last five minutes (latest 100 requests). Alerts are sent on entry and can fire again after recovery.
- Request logs exclude chat content and credentials. Playground keeps one conversation per user and target in `llmConversations`. Text and generated output are encrypted using a key derived from `JWT_SECRET`. Changing that secret makes saved conversations unreadable. Images, system prompts and submitted tool definitions are excluded. Optional browser copies are local to that browser. Clear removes the server conversation and this browser’s copy. Saved benchmark suite versions are private to the creator and persist until deleted. The benchmark queue stores test prompts, output excerpts and versioned run results. Avoid sensitive benchmark data. Warm runs preload, cold runs unload. Only JSON structure is checked automatically. Grade other answers manually. No code is executed.
- Administrators can request an explanation of recent analytics events, alert summaries, a health report or troubleshooting suggestions. Verify the chosen endpoint and check the linked evidence. Inputs are length-limited and redacted on a best-effort basis. Treat conclusions as untrusted.
- MongoDB stores instances with observed inventory, endpoints, hashed keys, jobs, request/audit events and counters in `llm*` collections. Jobs and audit records follow `FLEET_LOG_RETENTION_DAYS` (30 by default). Host samples use `FLEET_METRICS_SAMPLE_RETENTION_DAYS` (14 by default). TTL cleanup is asynchronous. Jobs interrupted by restart need inspection and explicit retry. Cancelled pulls may leave partial data. Unregistering leaves the provider and model files intact.
- For 401 check expiry and key rotation. For 403 check scope, alias, client overrides and IP policy. For 413 reduce the 5 MiB body or 2 MiB image. For 429 respect Retry-After. For 503 check provider reachability, maintenance, reserves, the agent version and tunnel. Do not retry automatically after partial output. If jobs remain queued, check that the custom server is running without `SERVERMON_SKIP_STARTUP_JOBS=1`.
- To roll back ServerMon, stop submissions, drain jobs, disable public ingress, restore the previous app and agent versions and keep the Mongo backup. This does not remove a separately managed Ollama service.

![Streaming playground with a measured local response](images/llm/playground.png)

## Verification

Run `pnpm exec vitest run src/lib/llm` for the isolated provider, queue, agent and gateway tests. To include the Playground persistence checks, set `LLM_TEST_MONGO_URI` to a disposable local database such as `mongodb://127.0.0.1:27017/servermon_llm_chat_test`. For the opt-in Chromium scenario use an empty disposable ServerMon database, a running custom server with the job worker, a Playwright admin storage-state file outside the repo, and an existing small chat model. Set `LLM_E2E_STATE`, `LLM_E2E_MODEL`, and optionally `LLM_E2E_PORT`. Run `pnpm test:e2e e2e/llm.spec.ts --project=chromium` against that already running server on port 8912. The scenario creates registry records and benchmark data, loads a model if needed and revokes its test key. Do not run it against production.
