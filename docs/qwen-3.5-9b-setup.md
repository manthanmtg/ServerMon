# Host Qwen 3.5 9B on a ServerMon Fleet node

This guide uses **Legion**, an Ubuntu machine running both ServerMon and the Fleet agent, with a GTX 1050 (4 GB VRAM) and 16 GB RAM. You'll run Ollama on Legion, test Qwen in ServerMon, then give an application an OpenAI-compatible chat endpoint.

**Use Legion's own ServerMon dashboard for the steps below.** On that dashboard, **This server** means Legion. The Fleet agent can keep running. You don't need a tunnel to connect the local dashboard to Ollama.

| Where                             | Value                                                         |
| --------------------------------- | ------------------------------------------------------------- |
| Ollama on Legion                  | `127.0.0.1:11434`                                             |
| Model to download                 | `qwen3.5:9b`                                                  |
| Model name your application sends | `legion-qwen`                                                 |
| Example application base URL      | `https://legion.example.com/api/llm/endpoints/legion-qwen/v1` |

If only your hub has a reachable HTTPS address, [use the hub as the gateway](#use-the-hub-as-the-gateway) before starting step 2.

## 1. Check Ollama on Legion

Run these commands in a terminal **on Legion**. ServerMon and Ollama should share the host's network. If ServerMon runs in a container, its loopback address belongs to the container.

```bash
free -h
df -h /
curl -fsS http://127.0.0.1:11434/api/version
```

If the last command returns JSON with a version, Ollama is running. Skip the installation. Check free space on the model volume if it differs from the root filesystem. The [Ollama Q4_K_M build](https://ollama.com/library/qwen3.5:9b) is about **6.6 GB**. Aim for at least **10 GB free** before pulling it.

### If Ollama is missing

For a standard Ubuntu installation, use the [official Ollama Linux installer](https://docs.ollama.com/linux).

```bash
curl -fsSL https://ollama.com/install.sh | sh
sudo systemctl enable --now ollama
```

For a standard `ollama.service`, run `sudo systemctl edit ollama.service` and add these settings in the editable section to keep inference local. Restarting Ollama interrupts active requests.

```ini
[Service]
Environment="OLLAMA_HOST=127.0.0.1:11434"
Environment="OLLAMA_NO_CLOUD=1"
```

```bash
sudo systemctl daemon-reload
sudo systemctl restart ollama
curl -fsS http://127.0.0.1:11434/api/version
```

Confirm the version appears before continuing. If you already use the [ServerMon-managed installation](llm.md#optional-managed-installation), it uses `servermon-ollama.service` and already sets these options. Keep **port 11434 private**.

## 2. Connect ServerMon and set limits

Sign in as an administrator, open **LLM** at `/llm`, and choose **Add instance**. If the listener is already registered, use **Instances → Edit policy** instead.

1. Select **This server** and set **Loopback port** to `11434`.
2. Set **Display name** to `Legion Ollama`. Leave **Enabled** checked and **Maintenance mode** off.
3. Choose **Test connection**. Look for the Ollama version.
4. Expand **Resource policy and timeouts** and enter the values below. Leave the RAM and disk reserves in place.
5. Choose **Register instance** or **Save changes**.

| Setting           | Starting value |
| ----------------- | -------------: |
| Context tokens    |           4096 |
| Max output tokens |           1024 |
| Temperature       |            0.7 |
| Keep alive (min)  |             15 |
| Timeout (s)       |            300 |
| Concurrency       |              1 |
| Queue length      |              5 |

The model exceeds Legion's 4 GB of VRAM. Expect Ollama to use system RAM and possibly split work between the CPU and GPU. These are starting values for one active request at a time. Actual speed depends on available memory and GPU support.

## 3. Download and test Qwen

1. Open **LLM → Models** and select **Legion Ollama** in the instance filter.
2. Choose **Pull model**, enter `qwen3.5:9b`, and confirm. Follow the download in **Job history**.
3. When the model shows **On disk**, choose **Load**. Once it shows **Loaded**, choose **Try**.
4. Send a short prompt such as “Explain Linux load average in two sentences.” Wait for a complete answer. The first request can take longer while Ollama loads the model.

You can also download from Legion's terminal. Use only one download method. After a terminal download, choose **Instances → Poll now** to refresh ServerMon's inventory.

```bash
ollama pull qwen3.5:9b
```

While the model is loaded, run `ollama ps` on Legion. In the [PROCESSOR column](https://docs.ollama.com/faq), a CPU/GPU split means Ollama is using both system memory and VRAM. If you see `100% CPU`, check `nvidia-smi` and the Ollama service logs if you expected GPU acceleration.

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
- In **API keys**, enter a key name such as `legion-chat`, choose the **chat** scope, and select **Create key**. **Copy the full key now.** ServerMon shows it once. Store it in your application's secret manager.
- If your client also calls `GET /v1/models` for discovery, select **all** for that client's key or configure the model alias manually and keep the **chat** scope.

## 5. Verify from the client machine

Run this in Bash on the machine that will call the API. Replace the example URL with the base URL from **Client setup**. Paste the key at the hidden prompt so it stays out of your shell history.

```bash
export OPENAI_BASE_URL='https://legion.example.com/api/llm/endpoints/legion-qwen/v1'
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

Look for the answer in `choices[0].message.content` and a successful request in **LLM → Activity**. Configure your application's OpenAI-compatible **Chat Completions** client with the same base URL, key and model alias. Keep the base URL ending in `/v1` so the client can append `/chat/completions`. After the test, run `unset OPENAI_API_KEY` to clear the key from this shell.

## Use the hub as the gateway

If Legion is private and the hub already serves HTTPS, keep Ollama and the model on Legion. Use the hub for steps 2–5.

1. Update the hub and Legion's Fleet agent to versions supporting the LLM module. Confirm Legion is paired and the [private Fleet terminal bridge with FRP TLS](llm.md#connect-a-host) is working.
2. On the **hub**, choose **LLM → Add instance** and select **Legion** as the server. Keep port `11434`. **This server** on the hub would point to the hub itself.
3. If Qwen is already on Legion, choose **Poll now** and skip the download. Create the endpoint and key on the hub and use its HTTPS base URL.

Use one gateway for this listener. The two dashboards maintain separate endpoint keys and concurrency limits. No public FRP rule for Ollama is needed.

## Troubleshooting

| Symptom                            | What to check                                                                                                                                                                           |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **API offline**                    | Run the version check on Legion. For the standard installation, inspect `sudo journalctl -u ollama -n 50 --no-pager`. If the local check works, verify the selected server and port.    |
| Slow responses or memory pressure  | Unload other models. Try 2048 context tokens on both the instance and endpoint. Repeat the same short prompt and compare timings in **Activity**.                                       |
| **401** or **403**                 | Check the key belongs to this endpoint, has chat access and is still valid. Send the alias `legion-qwen`. Check any IP restrictions.                                                    |
| Browser login page instead of JSON | The URL may be behind a separate Fleet login. Use the hub gateway or the dedicated HTTPS route from [Publish a model](llm.md#publish-a-model).                                          |
| **429** or **503**                 | Check quotas, queued requests, RAM and disk reserves, maintenance mode and instance health. A queued request can wait at most 60 seconds, even when inference has a 300-second timeout. |
