# Host Qwen 3.5 9B on a ServerMon Fleet node

This guide sets up Qwen 3.5 9B on **Legion**, an Ubuntu machine with ServerMon, the Fleet agent, a GTX 1050 (4 GB VRAM) and 16 GB RAM. You'll connect it to Ollama, create a hosted endpoint, and call it from an app.

**Use Legion's own ServerMon dashboard for the steps below.** On that dashboard, **This server** means Legion. The Fleet agent can keep running. You don't need a tunnel to connect the local dashboard to Ollama.

| Where                             | Value             |
| --------------------------------- | ----------------- |
| Ollama on Legion                  | `127.0.0.1:11434` |
| Model to download                 | `qwen3.5:9b`      |
| Model name your application sends | `legion-qwen`     |
| Model alias                       | `legion-qwen`     |

Use Legion's ServerMon dashboard for steps 1–4. For public access, choose a gateway in step 6.

## 1. Check Ollama on Legion

On Legion, check Ollama:

```bash
curl -fsS http://127.0.0.1:11434/api/version
```

If the command returns a version, Ollama is running. Skip to step 2. If ServerMon runs in a container, its loopback address is separate, so use the hub gateway described in step 6.

### If Ollama is missing

Install Ollama on Legion using the [official Linux installer](https://docs.ollama.com/linux):

```bash
curl -fsSL https://ollama.com/install.sh | sh
sudo systemctl enable --now ollama
```

Confirm the version check succeeds, then continue. Keep port `11434` private. See **Extra notes** for optional Ollama settings.

## 2. Connect ServerMon and set limits

Sign in as an administrator, open **LLM** at `/llm`, and choose **Add instance**. If the listener is already registered, use **Instances → Edit policy** instead.

1. Select **This server** and set **Loopback port** to `11434`.
2. Set **Display name** to `Legion Ollama`. Leave **Enabled** checked and **Maintenance mode** off.
3. Choose **Test connection**. Look for the Ollama version.
4. Expand **Resource policy and timeouts** and enter the values below. Leave the RAM and disk reserves in place.
5. Choose **Register instance** or **Save changes**.

| Setting            | Starting value |
| ------------------ | -------------: |
| Context tokens     |           4096 |
| Max output tokens  |           1024 |
| Temperature        |            0.7 |
| Keep alive (min)   |             15 |
| Timeout (s)        |            300 |
| Concurrency        |              1 |
| Queue length       |              5 |
| RAM reserve (MiB)  |           4096 |
| Disk reserve (MiB) |           4096 |

The RAM and disk reserves are thresholds, not space ServerMon sets aside. If available RAM falls below 4096 MiB, ServerMon may reject new inference work. If free disk space falls below 4096 MiB, it may block downloads and other disk writes. With 16 GB of RAM, lower the RAM threshold if it prevents Qwen requests while the machine still has memory available for them.

The other starting values allow one active request at a time. Generation may be slow because the model exceeds Legion's 4 GB of VRAM.

## 3. Download and test Qwen

1. Open **LLM → Models** and select **Legion Ollama** in the instance filter.
2. Choose **Pull model**, enter `qwen3.5:9b`, and confirm. Follow the download in **Job history**.
3. When the model shows **On disk**, choose **Load**. Once it shows **Loaded**, choose **Try**.
4. Send a short prompt such as “Explain Linux load average in two sentences.” Wait for a complete answer. The first request can take longer while Ollama loads the model.

## 4. Create the hosted endpoint

Choose **LLM → Endpoints → New endpoint**. Enter the name first because typing it automatically fills the slug and alias.

| Wizard step | What to enter                                                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity    | **Endpoint name** `Qwen 3.5 9B`, **URL slug** `legion-qwen`. Keep the owner and leave **Enabled** checked.                                                                  |
| Routing     | **Instance** `Legion Ollama`, **Local model** `qwen3.5:9b`, **Public model alias** `legion-qwen`, **Protocol** **OpenAI compatible**.                                       |
| Access      | Start with the default quotas. Each application will use its own key.                                                                                                       |
| Limits      | Reuse the [settings from step 2](#2-connect-servermon-and-set-limits), including the 300-second timeout. ServerMon applies the lower of the endpoint and instance timeouts. |
| Review      | Verify the path ends in `/api/llm/endpoints/legion-qwen/v1` and choose **Save endpoint**.                                                                                   |

Select **Test in playground** and repeat the short prompt. Then return to the endpoint.

- In **Client setup**, copy the base URL. For remote clients, use a reachable HTTPS address. If you need a separate hostname, follow the [DNS, TLS and Nginx setup](llm.md#publish-a-model).

## 5. Create an API key

On the endpoint page, open **API keys**. Enter a name such as `legion-chat`, choose the **chat** scope, and select **Create key**. Copy and save the full key now. ServerMon displays it once. If your app uses `GET /v1/models` to discover models, choose the **all** scope instead.

## 6. Access it publicly

Choose one of these options. The **hub is recommended** when Legion does not already have a public HTTPS ServerMon address.

### Option A — Use Legion's ServerMon domain

If Legion already has a public HTTPS ServerMon domain that allows bearer authenticated API requests, use this base URL:

\`\`\`text
https://legion.example.com/api/llm/endpoints/legion-qwen/v1
\`\`\`

Replace the domain with the URL shown in **Client setup**. If the Fleet route redirects API requests to a browser login, use a dedicated inference route or choose Option B.

### Option B — Use the Hub's domain (recommended)

1. Update ServerMon on the hub and the Fleet agent on Legion.
2. On the hub dashboard, open **LLM → Add instance**.
3. Select **Legion** as the server and enter port `11434`.
4. Register the instance, then create the endpoint and API key on the hub.
5. Use the endpoint's base URL from the hub's **Client setup** panel.

This uses the existing Fleet terminal bridge with FRP TLS. Ollama stays on Legion at `127.0.0.1:11434`. Keep port `11434` private. No public FRP rule for Ollama is needed. The hub and Legion store separate endpoint and key configurations, so use one gateway for your applications.

```text
Your app → Hub HTTPS → ServerMon gateway → Private Fleet bridge → Legion Ollama
```

## 7. Use it from your app

Set the base URL from the gateway you chose above, the API key you created in step 5, and model `legion-qwen`. For example:

```bash
export OPENAI_BASE_URL='https://hub.example.com/api/llm/endpoints/legion-qwen/v1'
export OPENAI_MODEL='legion-qwen'
read -rsp 'ServerMon API key: ' OPENAI_API_KEY
echo
export OPENAI_API_KEY

curl -sS --fail-with-body "$OPENAI_BASE_URL/chat/completions" \
  -H "Authorization: Bearer $OPENAI_API_KEY" \
  -H 'Content-Type: application/json' \
  -d "{
    \"model\": \"$OPENAI_MODEL\",
    \"messages\": [{\"role\": \"user\", \"content\": \"Say hello in one sentence.\"}],
    \"stream\": false
  }"
```

For Option A, use Legion's domain in `OPENAI_BASE_URL`. For Option B, use the hub's domain. Configure an OpenAI-compatible **Chat Completions** client with the same base URL, key and model alias. The base URL ends in `/v1`. Check the response and **LLM → Activity** for the request.

Run `unset OPENAI_API_KEY` when finished to clear the key from this shell.

## Troubleshooting

| Symptom                            | What to check                                                                                                                                                                           |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **API offline**                    | Run the version check on Legion. For the standard installation, inspect `sudo journalctl -u ollama -n 50 --no-pager`. If the local check works, verify the selected server and port.    |
| Slow responses or memory pressure  | Unload other models. Try 2048 context tokens on both the instance and endpoint. Repeat the same short prompt and compare timings in **Activity**.                                       |
| **401** or **403**                 | Check the key belongs to this endpoint, has chat access and is still valid. Send the alias `legion-qwen`. Check any IP restrictions.                                                    |
| Browser login page instead of JSON | The URL may be behind a separate Fleet login. Use the hub gateway or the dedicated HTTPS route from [Publish a model](llm.md#publish-a-model).                                          |
| **429** or **503**                 | Check quotas, queued requests, RAM and disk reserves, maintenance mode and instance health. A queued request can wait at most 60 seconds, even when inference has a 300-second timeout. |

## Extra notes

- The [Q4_K_M model](https://ollama.com/library/qwen3.5:9b) download is about 6.6 GB. Leave at least 10 GB free on the model disk.
- To download from Legion's terminal instead, run `ollama pull qwen3.5:9b`, then choose **Instances → Poll now** in ServerMon.
- Check `ollama ps` on Legion to see CPU/GPU allocation. See the [Ollama FAQ](https://docs.ollama.com/faq). A CPU/GPU split is expected with this GPU.
- The optional [ServerMon-managed Ollama installation](llm.md#optional-managed-installation) binds to loopback and disables cloud access. For a standard Ollama service, see [Ollama's configuration instructions](https://docs.ollama.com/faq) to set `OLLAMA_HOST=127.0.0.1:11434` and `OLLAMA_NO_CLOUD=1`.
