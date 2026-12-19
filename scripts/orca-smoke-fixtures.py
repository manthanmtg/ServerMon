"""Create synthetic histories only in a new disposable Orca test home."""
import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path

home = Path.home().resolve()
if os.environ.get("ORCA_SMOKE_FIXTURE") != "1" or os.geteuid() == 0:
    raise SystemExit("Use an unprivileged test account with ORCA_SMOKE_FIXTURE=1")
if home != Path("/home/fixture") and not (
    home.parent.parent == Path("/tmp").resolve()
    and home.parent.name.startswith("sm-orca-")
    and home.name == "fixture"
):
    raise SystemExit("Use /home/fixture or a fresh /tmp/sm-orca-*/fixture home")

cwd = str(home / "Beacon")
if not (Path(cwd) / ".git").is_dir():
    raise SystemExit("Create the Beacon test repository first")
custom = os.environ.get("ORCA_SMOKE_CUSTOM") == "1"
codex = "profiles/codex" if custom else ".codex"
claude = "profiles/claude" if custom else ".claude"
xdg = "profiles/data" if custom else ".local/share"
roots = [codex, claude, ".gemini", f"{xdg}/opencode"]
for root in roots:
    if (home / root).exists() or (home / root).resolve() != home / root:
        raise SystemExit("Refusing to change an existing or symlinked history root")

os.umask(0o077)
now = datetime.now(timezone.utc)
stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ")
millis = int(now.timestamp() * 1000)


def write(name, *records):
    path = home / name
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x") as stream:
        for record in records:
            print(json.dumps(record), file=stream)


def message(provider):
    return f"Beaconfixture synthetic {provider} conversation"


session = str(uuid.uuid4())
write(
    f"{codex}/sessions/{now:%Y/%m/%d}/rollout-{now:%Y-%m-%dT%H-%M-%S}-{session}.jsonl",
    dict(timestamp=stamp, type="session_meta", payload=dict(
        id=session, timestamp=stamp, cwd=cwd, originator="codex_cli_rs",
        source="cli", cli_version="0.100.0")),
    dict(timestamp=stamp, type="response_item", payload=dict(
        type="message", role="user", content=[dict(type="input_text", text=message("Codex"))])),
    dict(timestamp=stamp, type="event_msg", payload=dict(
        type="user_message", message=message("Codex"))),
)
session = str(uuid.uuid4())
write(
    f"{claude}/projects/{cwd.replace('/', '-')}/{session}.jsonl",
    dict(timestamp=stamp, type="user", sessionId=session, cwd=cwd, uuid=str(uuid.uuid4()),
         parentUuid=None, message=dict(role="user", content=message("Claude"))),
)
session = str(uuid.uuid4())
write(
    f".gemini/tmp/Beacon/chats/session-{now:%Y-%m-%dT%H-%M}-{session[:8]}.jsonl",
    dict(sessionId=session, startTime=stamp, kind="main"),
    dict(id="1", timestamp=stamp, type="user", content=[dict(
        text=f"<session_context>\n- **Workspace Directories:**\n  - {cwd}\n</session_context>")]),
    dict(id="2", timestamp=stamp, type="user", content=[dict(text=message("Gemini"))]),
    dict(id="3", timestamp=stamp, type="gemini", content="Fixture response"),
)
write(
    f".gemini/antigravity-cli/brain/{uuid.uuid4()}/.system_generated/logs/transcript_full.jsonl",
    dict(created_at=stamp, source="USER_EXPLICIT", type="USER_INPUT",
         content=f"<USER_REQUEST>{message('Antigravity')}</USER_REQUEST>"),
    dict(created_at=stamp, source="MODEL", type="PLANNER_RESPONSE", content="Fixture response"),
)
base = f"{xdg}/opencode/storage"
write(
    f"{base}/session/beacon/ses_fixture.json",
    dict(id="ses_fixture", directory=cwd, title=message("OpenCode"),
         time=dict(created=millis, updated=millis)),
)
write(
    f"{base}/message/ses_fixture/msg_fixture.json",
    dict(sessionID="ses_fixture", id="msg_fixture", role="user", time=dict(created=millis),
         content=message("OpenCode")),
)
