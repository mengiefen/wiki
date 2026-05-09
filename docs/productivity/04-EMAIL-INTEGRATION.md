# Email Integration

Collect and analyse emails from Gmail and Outlook. Extract tasks, deadlines, and reply suggestions automatically.

---

## Supported providers

| Provider | Method | Personal account | Org account |
|---|---|:---:|:---:|
| Gmail | Pub/Sub push + Gmail API | ✅ | ✅ |
| Outlook (outlook.com) | Microsoft Graph delegated | ✅ | — |
| Outlook (M365 / Exchange) | Microsoft Graph delegated or app-only | — | ✅ |

---

## Gmail

### How it works

Gmail API does not push email content. It pushes a `historyId` notification to a Pub/Sub topic. Your server fetches the delta using that ID.

```
Gmail inbox change
      │
      ▼
Pub/Sub topic (Google Cloud)
      │  push subscription
      ▼
Webhook endpoint (FastAPI)
      │
      ▼
Fetch history delta (Gmail API)
      │
      ▼
Fetch full message for each new messageId
      │
      ▼
LLM analysis → tasks + next actions
```

### Setup

**Step 1 — Google Cloud project**

```bash
# Enable APIs
gcloud services enable gmail.googleapis.com pubsub.googleapis.com

# Create topic
gcloud pubsub topics create gmail-push

# Grant publish permission to Gmail's service account
gcloud pubsub topics add-iam-policy-binding gmail-push \
  --member="serviceAccount:gmail-api-push@system.gserviceaccount.com" \
  --role="roles/pubsub.publisher"

# Create push subscription pointing to your webhook
gcloud pubsub subscriptions create gmail-push-sub \
  --topic=gmail-push \
  --push-endpoint=https://YOUR_HOST/api/v1/productivity/email/gmail \
  --ack-deadline=30
```

**Step 2 — OAuth credentials**

In Google Cloud Console → APIs & Services → Credentials → Create Credentials → OAuth 2.0 Client ID → Desktop Application.

Download the JSON and save as `~/.config/gmail-credentials.json`.

**Step 3 — Authorize and obtain a refresh token**

```python
from google_auth_oauthlib.flow import InstalledAppFlow
from google.auth.transport.requests import Request
import pickle
import os

SCOPES = ["https://www.googleapis.com/auth/gmail.readonly"]
CREDENTIALS_FILE = os.path.expanduser("~/.config/gmail-credentials.json")
TOKEN_FILE = os.path.expanduser("~/.config/gmail-token.pickle")

flow = InstalledAppFlow.from_client_secrets_file(CREDENTIALS_FILE, SCOPES)
creds = flow.run_local_server(port=0)
with open(TOKEN_FILE, "wb") as f:
    pickle.dump(creds, f)
```

Run this once. It opens a browser for consent and saves the refresh token.

**Step 4 — Register the Gmail watch**

```python
import pickle
from googleapiclient.discovery import build

with open(TOKEN_FILE, "rb") as f:
    creds = pickle.load(f)

service = build("gmail", "v1", credentials=creds)
service.users().watch(
    userId="me",
    body={
        "topicName": "projects/YOUR_PROJECT/topics/gmail-push",
        "labelIds": ["INBOX"],
    },
).execute()
```

Watches expire after 7 days. Renew them with a scheduled job (daily cron is sufficient).

### Implementation

#### `app/adapters/productivity/gmail_adapter.py`

```python
import base64
import pickle
import os
from dataclasses import dataclass

from googleapiclient.discovery import build

TOKEN_FILE = os.path.expanduser("~/.config/gmail-token.pickle")


@dataclass
class EmailMessage:
    message_id: str
    thread_id: str
    subject: str
    sender: str
    snippet: str
    body_text: str
    received_at: str


class GmailAdapter:
    """Fetch Gmail messages using the Gmail REST API.

    Loads OAuth credentials from the token pickle file saved during
    the one-time authorization flow.
    """

    def __init__(self) -> None:
        with open(TOKEN_FILE, "rb") as f:
            creds = pickle.load(f)
        self._service = build("gmail", "v1", credentials=creds)

    def get_history(self, start_history_id: str) -> list[str]:
        """Return message IDs added since a given history ID.

        Args:
            start_history_id (str): History ID from the Pub/Sub notification.

        Returns:
            list[str]: New message IDs.
        """
        result = self._service.users().history().list(
            userId="me",
            startHistoryId=start_history_id,
            historyTypes=["messageAdded"],
        ).execute()
        message_ids = []
        for record in result.get("history", []):
            for added in record.get("messagesAdded", []):
                message_ids.append(added["message"]["id"])
        return message_ids

    def get_message(self, message_id: str) -> EmailMessage:
        """Fetch a single Gmail message.

        Args:
            message_id (str): Gmail message ID.

        Returns:
            EmailMessage: Normalised email message.
        """
        msg = self._service.users().messages().get(
            userId="me", id=message_id, format="full"
        ).execute()
        headers = {h["name"]: h["value"] for h in msg["payload"]["headers"]}
        body_text = self._extract_body(msg["payload"])
        return EmailMessage(
            message_id=message_id,
            thread_id=msg["threadId"],
            subject=headers.get("Subject", ""),
            sender=headers.get("From", ""),
            snippet=msg.get("snippet", ""),
            body_text=body_text,
            received_at=headers.get("Date", ""),
        )

    def _extract_body(self, payload: dict) -> str:
        """Recursively extract plain text body from a Gmail payload.

        Args:
            payload (dict): Gmail message payload.

        Returns:
            str: Decoded plain-text body.
        """
        if payload.get("mimeType") == "text/plain":
            data = payload.get("body", {}).get("data", "")
            return base64.urlsafe_b64decode(data + "==").decode("utf-8", errors="ignore")
        for part in payload.get("parts", []):
            text = self._extract_body(part)
            if text:
                return text
        return ""
```

#### `app/entrypoints/api/productivity/email.py` (Gmail webhook handler)

```python
import base64
import json
from fastapi import APIRouter, Request

from app.adapters.productivity.gmail_adapter import GmailAdapter
from app.application.productivity.analyse_email import analyse_email

router = APIRouter(prefix="/api/v1/productivity/email", tags=["email"])
_gmail = GmailAdapter()


@router.post("/gmail")
async def gmail_push(request: Request):
    """Handle Gmail Pub/Sub push notification.

    Google posts a base64-encoded JSON payload containing the emailAddress
    and historyId.  We decode it, fetch new messages, and trigger analysis.
    """
    body = await request.json()
    encoded = body.get("message", {}).get("data", "")
    if not encoded:
        return {"status": "no data"}

    notification = json.loads(base64.b64decode(encoded).decode())
    history_id = str(notification.get("historyId", ""))

    for msg_id in _gmail.get_history(history_id):
        email = _gmail.get_message(msg_id)
        await analyse_email(email, source="gmail")

    return {"status": "ok"}
```

---

## Outlook (Microsoft Graph)

### How it works

Microsoft Graph supports push notifications via a `/subscriptions` resource. It works for both personal outlook.com accounts (delegated flow) and M365 accounts (delegated or app-only).

```
Outlook inbox change
      │
      ▼
Graph subscription webhook
      │
      ▼
Webhook endpoint (FastAPI)
      │
      ▼
Fetch message via Graph API
      │
      ▼
LLM analysis → tasks + next actions
```

### App registration

1. Go to [portal.azure.com](https://portal.azure.com) → Azure Active Directory → App registrations → New registration.
2. **Supported account types:** "Personal Microsoft accounts only" (for outlook.com) or "Accounts in any organizational directory and personal Microsoft accounts" (universal).
3. Add redirect URI: `http://localhost:8400/callback` (for local PKCE flow).
4. Under **API permissions**, add `Mail.Read` (delegated).

### OAuth 2.0 authorization code + PKCE flow

```python
import msal
import os

CLIENT_ID = os.environ["AZURE_CLIENT_ID"]
TENANT_ID = os.environ.get("AZURE_TENANT_ID", "consumers")  # consumers = personal accounts
SCOPES = ["Mail.Read", "offline_access"]

app = msal.PublicClientApplication(
    client_id=CLIENT_ID,
    authority=f"https://login.microsoftonline.com/{TENANT_ID}",
)

# Step 1: get auth URL
flow = app.initiate_auth_code_flow(SCOPES, redirect_uri="http://localhost:8400/callback")
print(f"Visit: {flow['auth_uri']}")

# Step 2: after redirect, exchange code for tokens
# tokens = app.acquire_token_by_auth_code_flow(flow, {"code": "…", "state": "…"})
# Persist tokens["refresh_token"] to ~/.config/outlook-token.json
```

### Subscribe to inbox notifications

```python
import httpx, json, datetime

access_token = "..."   # from MSAL token cache
headers = {"Authorization": f"Bearer {access_token}", "Content-Type": "application/json"}

subscription = {
    "changeType": "created,updated",
    "notificationUrl": "https://YOUR_HOST/api/v1/productivity/email/outlook",
    "resource": "me/mailFolders('Inbox')/messages",
    "expirationDateTime": (
        datetime.datetime.utcnow() + datetime.timedelta(hours=4)
    ).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
    "clientState": "productivity-assistant",
}

resp = httpx.post(
    "https://graph.microsoft.com/v1.0/subscriptions",
    headers=headers,
    json=subscription,
)
print(resp.json())
```

Graph subscriptions expire (max 4320 minutes for mail). Renew with a `PATCH` to `/subscriptions/{id}` or re-create daily.

### Webhook handler

```python
@router.post("/outlook")
async def outlook_webhook(request: Request):
    """Handle Microsoft Graph change notification for Outlook.

    Graph sends a validation token on first registration (respond with it
    as plain text).  Subsequent POSTs carry actual change notifications.
    """
    # Validation handshake
    validation_token = request.query_params.get("validationToken")
    if validation_token:
        from fastapi.responses import PlainTextResponse
        return PlainTextResponse(validation_token)

    body = await request.json()
    for notification in body.get("value", []):
        if notification.get("clientState") != "productivity-assistant":
            continue
        resource_id = notification["resourceData"]["id"]
        email = await fetch_outlook_message(resource_id)
        await analyse_email(email, source="outlook")

    return {"status": "ok"}
```

---

## LLM email analysis

### `app/application/productivity/analyse_email.py`

```python
from app.adapters.productivity.gmail_adapter import EmailMessage
from app.adapters.productivity.task_store import TaskStore
from app.adapters.ai.gemini_adapter import GeminiAdapter

SYSTEM_PROMPT = """
You are a personal email assistant. Analyse the email below and return JSON with:
- category: "action-required" | "FYI" | "newsletter" | "automated" | "noise"
- urgency: "high" | "medium" | "low"
- deadline: ISO 8601 date string | null
- tasks: list of strings — concrete things I need to do
- reply_suggestion: string | null — a draft reply if a reply is expected
- summary: one sentence describing the email
"""

_store = TaskStore()
_llm = GeminiAdapter()


async def analyse_email(email: EmailMessage, source: str) -> None:
    """Analyse an email and store action items.

    Args:
        email (EmailMessage): Normalised email message.
        source (str): "gmail" or "outlook".
    """
    result = await _llm.complete(
        system=SYSTEM_PROMPT,
        user=f"Subject: {email.subject}\nFrom: {email.sender}\n\n{email.body_text[:4000]}",
        response_format="json",
    )
    if result.get("category") == "action-required":
        for task in result.get("tasks", []):
            _store.add_task(
                source=source,
                reference=email.message_id,
                summary=task,
                next_action=task,
                urgency=result.get("urgency", "medium"),
                deadline=result.get("deadline"),
                reply_suggestion=result.get("reply_suggestion"),
            )
```

---

## Reply suggestions

When `reply_suggestion` is present, the morning briefing UI shows a "Draft ready" badge on that task. The user can review, edit, and send from within the app.

---

## PII handling

Email bodies often contain sensitive data. Before passing body text to the LLM:
1. Strip quoted reply threads (everything after `On … wrote:`).
2. Optionally run the same `PiiVault` used in meeting transcription to redact names and addresses before sending to a cloud LLM.
3. For fully local analysis, swap `GeminiAdapter` for a local Ollama adapter.
