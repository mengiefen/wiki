# Slack Integration

Collect messages from your Slack workspace, classify them, and surface next-action recommendations.

---

## How it works

```
Slack workspace
      │
      │  Events API HTTP POST
      ▼
Webhook endpoint (FastAPI)
      │
      ├──► Signature verification (HMAC-SHA256)
      │
      ▼
Message normaliser
      │
      ├──► Dedup (event_id seen-set in Redis / SQLite)
      │
      ▼
LLM classifier (Gemini / Claude)
      │
      ├──► category: action-required | FYI | question | noise
      ├──► urgency: high | medium | low
      └──► next_action: "Reply to Alice about the deploy" | null

Task store (SQLite)
```

---

## Slack app setup

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App → From manifest**.

2. Paste this manifest:

```yaml
display_information:
  name: Productivity Assistant
  description: Personal AI assistant for task extraction

features:
  bot_user:
    display_name: ProductivityBot
    always_online: true

oauth_config:
  scopes:
    bot:
      - channels:history       # read public channel messages
      - channels:read          # list public channels
      - groups:history         # read private channel messages
      - im:history             # read DMs to the bot
      - mpim:history           # read group DMs
      - users:read             # resolve user IDs to names
      - chat:write             # send messages (optional)

settings:
  event_subscriptions:
    request_url: https://YOUR_HOST/api/v1/productivity/slack/events
    bot_events:
      - message.channels
      - message.groups
      - message.im
      - message.mpim
  interactivity:
    is_enabled: false
```

3. Install the app to your workspace. Copy **Bot User OAuth Token** (`xoxb-…`) and **Signing Secret** to `.env`.

---

## Required scopes

| Scope | Purpose |
|---|---|
| `channels:history` | Read public channel messages |
| `groups:history` | Read private channel messages |
| `im:history` | Read direct messages |
| `mpim:history` | Read group DMs |
| `channels:read` | List channels (to resolve names) |
| `users:read` | Resolve user IDs to display names |
| `chat:write` | Optional — post summary replies |

---

## Implementation

### `app/adapters/productivity/slack_adapter.py`

```python
import hashlib
import hmac
import time
from dataclasses import dataclass

import httpx
from fastapi import HTTPException, Request

from app.core.config import settings


@dataclass
class SlackMessage:
    event_id: str
    channel: str
    user_id: str
    text: str
    ts: str
    thread_ts: str | None = None


class SlackAdapter:
    """Receive and fetch Slack messages via the Events API.

    Args:
        bot_token (str): Slack bot OAuth token (xoxb-…).
        signing_secret (str): Slack app signing secret.
    """

    BASE = "https://slack.com/api"

    def __init__(self, bot_token: str, signing_secret: str) -> None:
        self._token = bot_token
        self._secret = signing_secret
        self._http = httpx.AsyncClient(
            headers={"Authorization": f"Bearer {bot_token}"},
            timeout=10,
        )

    def verify_signature(self, request_body: bytes, timestamp: str, signature: str) -> None:
        """Verify a Slack webhook signature (HMAC-SHA256).

        Args:
            request_body (bytes): Raw request body.
            timestamp (str): X-Slack-Request-Timestamp header value.
            signature (str): X-Slack-Signature header value.

        Raises:
            HTTPException: 401 if signature is invalid or timestamp is stale.
        """
        if abs(time.time() - int(timestamp)) > 300:
            raise HTTPException(status_code=401, detail="Stale timestamp")
        base = f"v0:{timestamp}:{request_body.decode()}"
        expected = "v0=" + hmac.new(
            self._secret.encode(), base.encode(), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(expected, signature):
            raise HTTPException(status_code=401, detail="Invalid signature")

    async def get_channel_history(
        self, channel: str, limit: int = 50, oldest: str | None = None
    ) -> list[SlackMessage]:
        """Fetch recent messages from a channel.

        Args:
            channel (str): Channel ID (e.g. C01234ABC).
            limit (int): Maximum number of messages to return.
            oldest (str | None): Fetch messages after this Unix timestamp.

        Returns:
            list[SlackMessage]: Normalised message list.
        """
        params = {"channel": channel, "limit": limit}
        if oldest:
            params["oldest"] = oldest
        resp = await self._http.get(f"{self.BASE}/conversations.history", params=params)
        resp.raise_for_status()
        data = resp.json()
        messages = []
        for m in data.get("messages", []):
            if m.get("type") != "message" or m.get("bot_id"):
                continue
            messages.append(SlackMessage(
                event_id=m["client_msg_id"],
                channel=channel,
                user_id=m.get("user", "unknown"),
                text=m.get("text", ""),
                ts=m["ts"],
                thread_ts=m.get("thread_ts"),
            ))
        return messages

    async def resolve_user(self, user_id: str) -> str:
        """Resolve a Slack user ID to a display name.

        Args:
            user_id (str): Slack user ID (U…).

        Returns:
            str: Display name, or the user ID if lookup fails.
        """
        resp = await self._http.get(f"{self.BASE}/users.info", params={"user": user_id})
        if resp.status_code == 200:
            return resp.json().get("user", {}).get("real_name", user_id)
        return user_id
```

### `app/entrypoints/api/productivity/slack.py`

```python
import json
from fastapi import APIRouter, BackgroundTasks, Header, Request

from app.adapters.productivity.slack_adapter import SlackAdapter, SlackMessage
from app.application.productivity.analyse_slack_message import analyse_slack_message
from app.core.config import settings

router = APIRouter(prefix="/api/v1/productivity/slack", tags=["slack"])
_adapter = SlackAdapter(settings.SLACK_BOT_TOKEN, settings.SLACK_SIGNING_SECRET)


@router.post("/events")
async def slack_events(
    request: Request,
    background_tasks: BackgroundTasks,
    x_slack_request_timestamp: str = Header(...),
    x_slack_signature: str = Header(...),
):
    """Handle Slack Events API webhook.

    Verifies the signature, responds to URL verification challenges, and
    dispatches message events for background analysis.
    """
    body = await request.body()
    _adapter.verify_signature(body, x_slack_request_timestamp, x_slack_signature)

    payload = json.loads(body)

    # URL verification challenge (one-time during app setup)
    if payload.get("type") == "url_verification":
        return {"challenge": payload["challenge"]}

    event = payload.get("event", {})
    if event.get("type") in ("message", "app_mention") and not event.get("bot_id"):
        msg = SlackMessage(
            event_id=payload.get("event_id", ""),
            channel=event.get("channel", ""),
            user_id=event.get("user", ""),
            text=event.get("text", ""),
            ts=event.get("ts", ""),
            thread_ts=event.get("thread_ts"),
        )
        background_tasks.add_task(analyse_slack_message, msg)

    return {"ok": True}
```

### `app/application/productivity/analyse_slack_message.py`

```python
from app.adapters.productivity.slack_adapter import SlackMessage
from app.adapters.productivity.task_store import TaskStore
from app.adapters.ai.gemini_adapter import GeminiAdapter


SYSTEM_PROMPT = """
You are a personal productivity assistant. Classify the Slack message below.

Return JSON with these fields:
- category: "action-required" | "FYI" | "question" | "noise"
- urgency: "high" | "medium" | "low"
- next_action: string | null  (a clear one-sentence next step, or null)
- summary: string  (one sentence describing the message)
"""

_store = TaskStore()
_llm = GeminiAdapter()


async def analyse_slack_message(message: SlackMessage) -> None:
    """Classify a Slack message and store any required action.

    Args:
        message (SlackMessage): Normalised Slack message.
    """
    result = await _llm.complete(
        system=SYSTEM_PROMPT,
        user=f"Channel: {message.channel}\nMessage: {message.text}",
        response_format="json",
    )
    if result.get("category") == "action-required":
        _store.add_task(
            source="slack",
            reference=message.ts,
            summary=result.get("summary", ""),
            next_action=result.get("next_action", ""),
            urgency=result.get("urgency", "medium"),
        )
```

---

## Socket Mode (no public URL needed)

If you cannot expose a public webhook endpoint (e.g. during local development), use Slack's **Socket Mode** instead. It establishes a WebSocket connection from your server to Slack.

```bash
# Add to .env
SLACK_APP_TOKEN=xapp-...    # App-level token with connections:write scope
```

```python
from slack_bolt import App
from slack_bolt.adapter.socket_mode import SocketModeHandler

app = App(token=settings.SLACK_BOT_TOKEN)

@app.event("message")
def handle_message(event, say):
    # same analysis logic as above
    pass

if __name__ == "__main__":
    SocketModeHandler(app, settings.SLACK_APP_TOKEN).start()
```

Enable Socket Mode in the Slack app settings: **Features → Socket Mode → Enable**.

---

## What the assistant surfaces

After processing messages, the task store contains entries like:

```
[HIGH] Slack / #engineering / 14:32
  "Review PR #412 — blocks the release"
  → Action: Open PR #412 and leave an approving review or request changes

[MEDIUM] Slack / DM from Ahmed / 11:05
  "Asked for the API key for the staging environment"
  → Action: Share the staging API key with Ahmed via a secure channel
```

These feed into the morning briefing (see [07-MORNING-BRIEFING.md](./07-MORNING-BRIEFING.md)).
