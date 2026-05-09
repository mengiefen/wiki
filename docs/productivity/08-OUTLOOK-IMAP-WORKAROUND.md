# Outlook & Teams — Workarounds Without Graph API

If you do not have an M365 org account or Azure AD access, you still have solid alternatives for both Outlook email and Teams calendar. This document covers each path.

---

## Outlook email — IMAP with OAuth2

You do **not** need the Graph API to read Outlook email. Microsoft's IMAP endpoint (`outlook.office365.com:993`) accepts OAuth2 tokens via the `XOAUTH2` mechanism. This works for personal `@outlook.com`, `@hotmail.com`, and `@live.com` accounts.

### What you need

- A **free Azure app registration** (no paid subscription required — the free tier is enough)
- Python packages: `msal`, `imapclient`

### App registration (one-time, 5 minutes)

1. Go to [portal.azure.com](https://portal.azure.com) and sign in with your personal Microsoft account.
2. Search for **App registrations** → **New registration**.
3. Name it anything (e.g. `productivity-imap`).
4. Supported account types: **"Accounts in any organizational directory … and personal Microsoft accounts"**.
5. Redirect URI: `http://localhost:8400` (type: Public client / native).
6. Click **Register**. Copy the **Application (client) ID**.
7. Go to **API permissions** → **Add a permission** → **APIs my organization uses** → search `Office 365 Exchange Online` → **Delegated permissions** → tick:
   - `IMAP.AccessAsUser.All`
   - `offline_access`
8. Click **Grant admin consent** (you can grant consent for your own account).

> **No client secret needed.** This is a public client flow — no server-side secret is stored.

### Install dependencies

```bash
uv add msal imapclient
```

### One-time token authorization

Run this once. It opens a browser for consent and saves a persistent token cache:

```python
# scripts/authorize_outlook_imap.py
import json, os
import msal

CLIENT_ID = os.environ["AZURE_CLIENT_ID"]
SCOPES = ["https://outlook.office.com/IMAP.AccessAsUser.All", "offline_access"]
CACHE_FILE = os.path.expanduser("~/.config/cdd-desk/outlook-token-cache.json")

cache = msal.SerializableTokenCache()
if os.path.exists(CACHE_FILE):
    cache.deserialize(open(CACHE_FILE).read())

app = msal.PublicClientApplication(
    CLIENT_ID,
    authority="https://login.microsoftonline.com/common",
    token_cache=cache,
)

result = app.acquire_token_interactive(scopes=SCOPES)
print("Authorized:", result.get("id_token_claims", {}).get("preferred_username"))

with open(CACHE_FILE, "w") as f:
    f.write(cache.serialize())
```

```bash
AZURE_CLIENT_ID=your-app-id uv run python scripts/authorize_outlook_imap.py
```

### `app/adapters/productivity/outlook_imap_adapter.py`

```python
import json
import os
from dataclasses import dataclass
from email import message_from_bytes
from email.header import decode_header

import msal
from imapclient import IMAPClient

CLIENT_ID = os.environ["AZURE_CLIENT_ID"]
EMAIL = os.environ["OUTLOOK_EMAIL"]
CACHE_FILE = os.path.expanduser("~/.config/cdd-desk/outlook-token-cache.json")
IMAP_HOST = "outlook.office365.com"


@dataclass
class EmailMessage:
    message_id: str
    subject: str
    sender: str
    body_text: str
    received_at: str


class OutlookImapAdapter:
    """Read Outlook personal email via IMAP + OAuth2 (XOAUTH2).

    No Graph API or M365 subscription required.  Uses MSAL public client
    with a persisted token cache so re-authorization is only needed when
    the refresh token expires (~90 days of inactivity).

    Args:
        email (str): Your Outlook email address.
        client_id (str): Azure app registration client ID.
        cache_file (str): Path to the MSAL token cache JSON file.
    """

    SCOPES = ["https://outlook.office.com/IMAP.AccessAsUser.All"]

    def __init__(
        self,
        email: str = EMAIL,
        client_id: str = CLIENT_ID,
        cache_file: str = CACHE_FILE,
    ) -> None:
        self._email = email
        self._cache_file = cache_file
        self._cache = msal.SerializableTokenCache()
        if os.path.exists(cache_file):
            self._cache.deserialize(open(cache_file).read())
        self._app = msal.PublicClientApplication(
            client_id,
            authority="https://login.microsoftonline.com/common",
            token_cache=self._cache,
        )

    def _get_access_token(self) -> str:
        """Silently acquire an access token using the cached refresh token.

        Returns:
            str: Valid OAuth2 access token.

        Raises:
            RuntimeError: If the cache is empty or the token cannot be refreshed.
                Run authorize_outlook_imap.py to re-authorize.
        """
        accounts = self._app.get_accounts()
        if not accounts:
            raise RuntimeError(
                "No cached Outlook token. Run scripts/authorize_outlook_imap.py first."
            )
        result = self._app.acquire_token_silent(self.SCOPES, account=accounts[0])
        if not result or "access_token" not in result:
            raise RuntimeError(f"Token refresh failed: {result}")
        # Persist updated cache (refresh token may have rotated)
        with open(self._cache_file, "w") as f:
            f.write(self._cache.serialize())
        return result["access_token"]

    def _connect(self) -> IMAPClient:
        token = self._get_access_token()
        auth_string = f"user={self._email}\x01auth=Bearer {token}\x01\x01"
        server = IMAPClient(IMAP_HOST, ssl=True)
        server.authenticate("XOAUTH2", lambda _: auth_string)
        return server

    def fetch_unread(self, folder: str = "INBOX", limit: int = 20) -> list[EmailMessage]:
        """Fetch unread messages from a mail folder.

        Args:
            folder (str): IMAP folder name (e.g. "INBOX").
            limit (int): Maximum number of messages to fetch.

        Returns:
            list[EmailMessage]: Normalised email messages, newest first.
        """
        server = self._connect()
        try:
            server.select_folder(folder)
            uids = server.search(["UNSEEN"])
            uids = uids[-limit:]   # newest last; take the last N
            if not uids:
                return []
            messages_raw = server.fetch(uids, ["RFC822", "INTERNALDATE"])
            results = []
            for uid, data in messages_raw.items():
                msg = message_from_bytes(data[b"RFC822"])
                subject = self._decode_header(msg.get("Subject", ""))
                sender = msg.get("From", "")
                received = str(data.get(b"INTERNALDATE", ""))
                body = self._extract_body(msg)
                results.append(EmailMessage(
                    message_id=str(uid),
                    subject=subject,
                    sender=sender,
                    body_text=body,
                    received_at=received,
                ))
            return list(reversed(results))
        finally:
            server.logout()

    def mark_seen(self, uid: int) -> None:
        """Mark a message as read.

        Args:
            uid (int): IMAP UID of the message.
        """
        server = self._connect()
        try:
            server.select_folder("INBOX")
            server.add_flags([uid], [b"\\Seen"])
        finally:
            server.logout()

    def _decode_header(self, value: str) -> str:
        parts = decode_header(value)
        decoded = []
        for part, charset in parts:
            if isinstance(part, bytes):
                decoded.append(part.decode(charset or "utf-8", errors="ignore"))
            else:
                decoded.append(part)
        return " ".join(decoded)

    def _extract_body(self, msg) -> str:
        if msg.is_multipart():
            for part in msg.walk():
                if part.get_content_type() == "text/plain":
                    payload = part.get_payload(decode=True)
                    return payload.decode(part.get_content_charset() or "utf-8", errors="ignore")
        else:
            payload = msg.get_payload(decode=True)
            if payload:
                return payload.decode(msg.get_content_charset() or "utf-8", errors="ignore")
        return ""
```

### Polling for new email

Instead of webhooks (which require Graph), poll IMAP on a schedule:

```python
# app/core/scheduler.py  (add alongside the morning briefing job)
from app.adapters.productivity.outlook_imap_adapter import OutlookImapAdapter
from app.application.productivity.analyse_email import analyse_email

_outlook = OutlookImapAdapter()

@scheduler.scheduled_job("interval", minutes=5)
async def poll_outlook_inbox():
    """Check Outlook INBOX every 5 minutes for unread email."""
    for email in _outlook.fetch_unread(limit=10):
        await analyse_email(email, source="outlook")
```

---

## Outlook calendar — ICS subscribe URL

Outlook.com lets you **publish your personal calendar as a public ICS link** without any API. No developer account required.

### Get your ICS URL

1. Open [outlook.live.com](https://outlook.live.com) → **Calendar**.
2. Click the gear ⚙ → **View all Outlook settings**.
3. Go to **Calendar → Shared calendars**.
4. Under **"Publish a calendar"**: select your calendar → choose **"Can view all details"** → click **Publish**.
5. Copy the **ICS link** (starts with `https://outlook.live.com/owa/calendar/…`).

Store it in `.env`:

```bash
OUTLOOK_CALENDAR_ICS_URL=https://outlook.live.com/owa/calendar/.../calendar.ics
```

### `app/adapters/productivity/outlook_calendar_adapter.py`

```python
import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import httpx
from icalendar import Calendar


@dataclass
class CalendarEvent:
    uid: str
    title: str
    start: datetime
    end: datetime
    location: str
    description: str


class OutlookCalendarAdapter:
    """Read Outlook personal calendar via its published ICS feed.

    No Graph API or OAuth required.  Fetches the ICS URL directly and
    parses events using the `icalendar` library.

    Args:
        ics_url (str): Published ICS URL from Outlook.com calendar settings.
    """

    def __init__(self, ics_url: str = os.environ.get("OUTLOOK_CALENDAR_ICS_URL", "")) -> None:
        self._url = ics_url

    async def get_events_today(self) -> list[CalendarEvent]:
        """Return all calendar events scheduled for today.

        Returns:
            list[CalendarEvent]: Events sorted by start time.
        """
        return await self.get_events_in_range(days=1)

    async def get_events_in_range(self, days: int = 7) -> list[CalendarEvent]:
        """Return calendar events within the next N days.

        Args:
            days (int): Number of days ahead to look.

        Returns:
            list[CalendarEvent]: Events sorted by start time.
        """
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(self._url)
            resp.raise_for_status()

        cal = Calendar.from_ical(resp.content)
        now = datetime.now(tz=timezone.utc)
        cutoff = now + timedelta(days=days)

        events = []
        for component in cal.walk():
            if component.name != "VEVENT":
                continue
            start = component.get("DTSTART").dt
            end = component.get("DTEND", component.get("DTSTART")).dt

            # Normalize to UTC datetime
            if not isinstance(start, datetime):
                start = datetime.combine(start, datetime.min.time()).replace(tzinfo=timezone.utc)
            if not isinstance(end, datetime):
                end = datetime.combine(end, datetime.min.time()).replace(tzinfo=timezone.utc)
            if start.tzinfo is None:
                start = start.replace(tzinfo=timezone.utc)
            if end.tzinfo is None:
                end = end.replace(tzinfo=timezone.utc)

            if now <= start <= cutoff:
                events.append(CalendarEvent(
                    uid=str(component.get("UID", "")),
                    title=str(component.get("SUMMARY", "")),
                    start=start,
                    end=end,
                    location=str(component.get("LOCATION", "")),
                    description=str(component.get("DESCRIPTION", "")),
                ))

        events.sort(key=lambda e: e.start)
        return events
```

```bash
uv add icalendar httpx
```

---

## Teams meetings — local audio capture workaround

Teams meeting transcripts are unavailable for personal accounts via any API. The reliable workaround is **local system audio capture → Whisper transcription** (documented in full in [02-MEETING-TRANSCRIPTION.md](./02-MEETING-TRANSCRIPTION.md)).

| Scenario | Solution |
|---|---|
| You are in a Teams call on your desktop | Capture system audio with BlackHole (macOS) or VB-Cable (Windows) |
| You want the transcript after the call | Whisper + pyannote on the recorded audio file |
| You need speaker names | Enroll team members' voices in advance (5–10 s sample each) |

No Teams API, no M365, no admin consent required. The audio never leaves your machine.

---

## Summary

| Need | Without Graph API / M365 |
|---|---|
| **Read Outlook email** | ✅ IMAP + XOAUTH2 (`imapclient` + `msal`, free Azure app) |
| **Get notified of new email** | ✅ Poll IMAP every 5 min (APScheduler) |
| **Read Outlook calendar** | ✅ Publish ICS from outlook.live.com settings → parse with `icalendar` |
| **Teams meeting transcript** | ✅ Local audio capture → Whisper (no API at all) |
| **Teams calendar events** | ✅ Same ICS feed if events appear in your Outlook calendar (they do by default) |
| **Send email** | ✅ SMTP + XOAUTH2 via `smtplib` with the same MSAL token |

---

## Send email via SMTP (bonus)

The same OAuth2 token works for SMTP too:

```python
import smtplib, ssl
from email.mime.text import MIMEText

def send_outlook_email(to: str, subject: str, body: str, access_token: str, email: str) -> None:
    """Send an email via Outlook SMTP using OAuth2.

    Args:
        to (str): Recipient email address.
        subject (str): Email subject.
        body (str): Plain text email body.
        access_token (str): Valid OAuth2 access token (SMTP.Send scope).
        email (str): Your Outlook email address.
    """
    auth_string = f"user={email}\x01auth=Bearer {access_token}\x01\x01"
    msg = MIMEText(body)
    msg["Subject"] = subject
    msg["From"] = email
    msg["To"] = to

    with smtplib.SMTP("smtp.office365.com", 587) as server:
        server.ehlo()
        server.starttls(context=ssl.create_default_context())
        server.ehlo()
        server.docmd("AUTH", "XOAUTH2 " + __import__("base64").b64encode(auth_string.encode()).decode())
        server.sendmail(email, [to], msg.as_string())
```

Add `SMTP.Send` to the MSAL scopes list and re-run `authorize_outlook_imap.py` once to consent.
