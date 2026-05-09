# Browser Notification Capture

Intercept notifications from any website — Microsoft Teams web, Gmail, Slack, Outlook web — locally, without any API access. All processing stays on your machine.

---

## How it works

```
Website (Teams / Gmail / Slack / Outlook web)
        │
        │  new Notification("Meeting starting…")
        ▼
Content script (monkey-patches window.Notification)
        │
        │  chrome.runtime.sendMessage
        ▼
Background service worker (Manifest V3)
        │
        │  chrome.runtime.connectNative
        ▼
Native messaging host  (local Python process)
        │
        │  HTTP POST to FastAPI
        ▼
Productivity assistant (analyse + store task)
```

---

## What it captures

| Source | Captured |
|---|---|
| Microsoft Teams (web.teams.microsoft.com) | Meeting reminders, chat messages, @mentions |
| Gmail (mail.google.com) | New email subject + sender |
| Slack (app.slack.com) | Channel messages, DMs, @mentions |
| Outlook web (outlook.live.com) | New email, calendar reminders |
| GitHub (github.com) | PR reviews, CI alerts, @mentions |
| Any other website | Any `new Notification(…)` call |

> **Works in Chrome, Edge, and Brave.** Firefox uses the same Web Extensions API but native messaging registration differs slightly.

---

## Part 1 — Chrome extension

Create a folder `tools/browser-notification-extension/`.

### `manifest.json`

```json
{
  "name": "Productivity Notification Relay",
  "version": "1.0.0",
  "manifest_version": 3,
  "description": "Intercepts browser notifications and forwards them to the local productivity assistant.",
  "permissions": [
    "scripting",
    "nativeMessaging"
  ],
  "host_permissions": [
    "<all_urls>"
  ],
  "background": {
    "service_worker": "background.js"
  },
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content.js"],
      "run_at": "document_start",
      "all_frames": false
    }
  ]
}
```

### `content.js`

Monkey-patches `window.Notification` so every notification the page tries to show is intercepted first and relayed to the background worker.

```javascript
(function () {
  "use strict";

  const OriginalNotification = window.Notification;

  function InterceptedNotification(title, options = {}) {
    // Forward to background service worker
    window.postMessage(
      {
        __productivityRelay: true,
        title,
        body: options.body || "",
        tag: options.tag || "",
        icon: options.icon || "",
        origin: location.hostname,
        ts: Date.now(),
      },
      "*"
    );
    // Still show the original notification to the user
    return new OriginalNotification(title, options);
  }

  // Copy static properties (permission, requestPermission)
  Object.defineProperty(InterceptedNotification, "permission", {
    get: () => OriginalNotification.permission,
  });
  InterceptedNotification.requestPermission =
    OriginalNotification.requestPermission.bind(OriginalNotification);
  InterceptedNotification.prototype = OriginalNotification.prototype;

  window.Notification = InterceptedNotification;

  // Listen for the postMessage and relay via chrome.runtime
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (!event.data?.__productivityRelay) return;
    chrome.runtime.sendMessage({ type: "NOTIFICATION", payload: event.data });
  });
})();
```

### `background.js`

Receives messages from content scripts and forwards them to the native messaging host.

```javascript
const HOST_NAME = "com.cdddesk.productivity_relay";

// Keep a persistent port to the native host (reconnect on disconnect)
let nativePort = null;

function connectNative() {
  nativePort = chrome.runtime.connectNative(HOST_NAME);
  nativePort.onDisconnect.addListener(() => {
    console.warn("Native host disconnected. Reconnecting in 2 s…");
    nativePort = null;
    setTimeout(connectNative, 2000);
  });
}

connectNative();

chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== "NOTIFICATION") return;
  if (!nativePort) connectNative();
  try {
    nativePort.postMessage(message.payload);
  } catch (e) {
    console.error("Failed to send to native host:", e);
    nativePort = null;
  }
});
```

---

## Part 1b — DOM parsing (MutationObserver)

The `window.Notification` monkey-patch only fires when a site calls the **browser Notification API**. Modern SPAs like Teams web, Slack web, and Gmail often skip that entirely and render toast banners **directly in the DOM**. A `MutationObserver` watches for those elements.

### How each app renders in-app toasts

| App | Element selector | Title attribute | Body attribute |
|---|---|---|---|
| Teams web | `[data-tid="toast-notification"]` | `.toast-notification-title` | `.toast-notification-body` |
| Slack web | `.c-alert_banner` / `[data-qa="toast"]` | `[data-qa="toast-header"]` | `[data-qa="toast-text"]` |
| Gmail | `.bAp` (action toasts) | `.bAq` | `bAr` |
| Generic | `[role="alert"]`, `[role="status"]` | first text child | second text child |

These selectors change on app updates — the generic `[role="alert"]` fallback keeps working when they do.

### Add DOM observer to `content.js`

Extend the existing content script with this block after the `Notification` monkey-patch:

```javascript
// ── DOM-based in-app toast observer ─────────────────────────────────────────

/**
 * Per-origin selectors for known SPAs that render toasts in the DOM
 * rather than calling window.Notification.
 */
const TOAST_SELECTORS = {
  "teams.microsoft.com": {
    container: '[data-tid="toast-notification"]',
    title: ".toast-notification-title",
    body: ".toast-notification-body",
  },
  "app.slack.com": {
    container: '[data-qa="toast"], .c-alert_banner',
    title: '[data-qa="toast-header"], .c-alert_banner__text strong',
    body: '[data-qa="toast-text"], .c-alert_banner__text span',
  },
  "mail.google.com": {
    container: ".bAp",
    title: ".bAq",
    body: ".bAr",
  },
};

// Fallback selector that works for any ARIA live-region toast
const ARIA_SELECTOR = '[role="alert"], [role="status"]';

function extractToastText(node, titleSel, bodySel) {
  const titleEl = titleSel ? node.querySelector(titleSel) : null;
  const bodyEl  = bodySel  ? node.querySelector(bodySel)  : null;
  const title = (titleEl?.textContent ?? node.textContent ?? "").trim().slice(0, 120);
  const body  = (bodyEl?.textContent ?? "").trim().slice(0, 300);
  return { title, body };
}

function observeToasts() {
  const host = location.hostname;

  // Pick the right selectors for this site, fall back to ARIA
  const siteConfig = Object.entries(TOAST_SELECTORS).find(([domain]) =>
    host.includes(domain)
  );
  const containerSel = siteConfig ? siteConfig[1].container : ARIA_SELECTOR;
  const titleSel     = siteConfig ? siteConfig[1].title     : null;
  const bodySel      = siteConfig ? siteConfig[1].body      : null;

  // Track already-relayed nodes to avoid duplicate events
  const seen = new WeakSet();

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;

        // Check if the node itself matches, or contains a matching child
        const candidates = node.matches(containerSel)
          ? [node]
          : [...node.querySelectorAll(containerSel)];

        for (const toast of candidates) {
          if (seen.has(toast)) continue;
          seen.add(toast);

          const { title, body } = extractToastText(toast, titleSel, bodySel);
          if (!title) continue;

          window.postMessage(
            {
              __productivityRelay: true,
              title,
              body,
              tag: "dom-toast",
              icon: "",
              origin: host,
              ts: Date.now(),
            },
            "*"
          );
        }
      }
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
}

// Start observing after the page's JS has had a chance to initialise
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", observeToasts);
} else {
  observeToasts();
}
```

No changes needed in `background.js` or `native_host.py` — the `window.postMessage` payload is identical to the Notification API path, so everything downstream works unchanged.

### Why combine both approaches

```
window.Notification monkey-patch  →  catches real browser OS notifications
DOM MutationObserver              →  catches in-app toast banners (no OS notification)
```

SPAs decide which one to use on a per-event basis. Teams web, for example, shows chat messages as in-app DOM toasts but fires `window.Notification` for meeting reminders. Running both ensures nothing is missed.

---

## Part 2 — Native messaging host

The native host is a Python script that Chrome spawns and communicates with over stdin/stdout using a 4-byte length-prefixed JSON protocol.

### `tools/browser-notification-extension/native_host.py`

```python
#!/usr/bin/env python3
"""
Native messaging host for the Productivity Notification Relay extension.
Reads JSON messages from Chrome via stdin and forwards them to the local
FastAPI productivity endpoint.
"""

import json
import struct
import sys
import threading
import httpx

ENDPOINT = "http://localhost:8000/api/v1/productivity/browser-notification"


def read_message() -> dict | None:
    """Read a Chrome native messaging message from stdin.

    Chrome prefixes each message with a 4-byte little-endian length.

    Returns:
        dict | None: Parsed JSON message, or None on EOF.
    """
    raw_length = sys.stdin.buffer.read(4)
    if not raw_length or len(raw_length) < 4:
        return None
    length = struct.unpack("<I", raw_length)[0]
    raw_data = sys.stdin.buffer.read(length)
    return json.loads(raw_data.decode("utf-8"))


def send_message(data: dict) -> None:
    """Write a Chrome native messaging response to stdout.

    Args:
        data (dict): JSON-serialisable response payload.
    """
    encoded = json.dumps(data).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(encoded)))
    sys.stdout.buffer.write(encoded)
    sys.stdout.buffer.flush()


def forward(notification: dict) -> None:
    """POST a notification to the local productivity server.

    Args:
        notification (dict): Notification payload from the browser extension.
    """
    try:
        httpx.post(ENDPOINT, json=notification, timeout=3)
    except Exception as e:
        sys.stderr.write(f"Forward error: {e}\n")


def main() -> None:
    while True:
        message = read_message()
        if message is None:
            break
        threading.Thread(target=forward, args=(message,), daemon=True).start()
        send_message({"status": "ok"})


if __name__ == "__main__":
    main()
```

### Register the native host

Chrome needs a JSON manifest that maps the host name to the script path.

**macOS / Linux** — save as:
`~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.cdddesk.productivity_relay.json`

(Linux: `~/.config/google-chrome/NativeMessagingHosts/`)

```json
{
  "name": "com.cdddesk.productivity_relay",
  "description": "Productivity Notification Relay",
  "path": "/absolute/path/to/tools/browser-notification-extension/native_host.py",
  "type": "stdio",
  "allowed_origins": [
    "chrome-extension://YOUR_EXTENSION_ID/"
  ]
}
```

**Windows** — create a registry key:

```
HKEY_CURRENT_USER\SOFTWARE\Google\Chrome\NativeMessagingHosts\com.cdddesk.productivity_relay
```

Value (Default) = `C:\path\to\native_host.json` (same JSON structure as above, with Windows path).

> **Getting the extension ID:** Load the extension in `chrome://extensions` → Enable Developer mode → The ID appears under the extension name. Paste it into `allowed_origins`.

Make the script executable on macOS/Linux:

```bash
chmod +x tools/browser-notification-extension/native_host.py
```

---

## Part 3 — FastAPI endpoint

```python
# app/entrypoints/api/productivity/browser_notifications.py
from dataclasses import dataclass
from fastapi import APIRouter, BackgroundTasks
from app.application.productivity.analyse_browser_notification import analyse_browser_notification

router = APIRouter(prefix="/api/v1/productivity", tags=["productivity"])


@router.post("/browser-notification")
async def receive_browser_notification(payload: dict, background_tasks: BackgroundTasks):
    """Receive a notification forwarded from the Chrome extension.

    The extension sends:
        title   (str): Notification title
        body    (str): Notification body text
        origin  (str): Hostname that created the notification (e.g. mail.google.com)
        tag     (str): Optional dedup tag from the website
        ts      (int): Unix timestamp in milliseconds

    Dispatches classification in the background and returns immediately.
    """
    background_tasks.add_task(analyse_browser_notification, payload)
    return {"status": "queued"}
```

### `app/application/productivity/analyse_browser_notification.py`

```python
from app.adapters.productivity.task_store import TaskStore
from app.adapters.ai.gemini_adapter import GeminiAdapter

SYSTEM_PROMPT = """
You are a productivity assistant. A browser notification just arrived.
Classify it and return JSON:
- category: "action-required" | "FYI" | "meeting-reminder" | "noise"
- urgency: "high" | "medium" | "low"
- next_action: string | null  (one concrete sentence, or null)
- summary: string  (one sentence)
"""

ORIGIN_LABELS = {
    "mail.google.com": "Gmail",
    "app.slack.com": "Slack",
    "teams.microsoft.com": "Teams",
    "web.teams.microsoft.com": "Teams",
    "outlook.live.com": "Outlook",
    "github.com": "GitHub",
}

_store = TaskStore()
_llm = GeminiAdapter()


async def analyse_browser_notification(payload: dict) -> None:
    """Classify a browser notification and store any required action.

    Args:
        payload (dict): Raw notification payload from the Chrome extension.
    """
    origin = payload.get("origin", "unknown")
    source_label = ORIGIN_LABELS.get(origin, origin)
    text = f"From: {source_label}\nTitle: {payload.get('title', '')}\nBody: {payload.get('body', '')}"

    result = await _llm.complete(
        system=SYSTEM_PROMPT,
        user=text,
        response_format="json",
    )

    if result.get("category") in ("action-required", "meeting-reminder"):
        _store.add_task(
            source=f"browser:{source_label.lower()}",
            reference=str(payload.get("ts", "")) + payload.get("tag", ""),
            summary=result.get("summary", payload.get("title", "")),
            next_action=result.get("next_action", ""),
            urgency=result.get("urgency", "medium"),
        )
```

---

## Part 4 — Install the extension

1. Open `chrome://extensions` in Chrome or Edge.
2. Enable **Developer mode** (top right toggle).
3. Click **Load unpacked** → select `tools/browser-notification-extension/`.
4. Copy the extension ID shown.
5. Paste it into the `allowed_origins` field of your native host JSON (replacing `YOUR_EXTENSION_ID`).
6. Restart Chrome. Visit any site that shows notifications (Gmail, Slack web, Teams web).

---

## What you get

```
[Teams] Meeting starting in 5 minutes: Product sync
→ action-required / high
→ "Open the meeting link and join now"

[Gmail] Ahmed: Re: API key for staging
→ action-required / medium
→ "Reply to Ahmed with the staging API key"

[Slack] #infra: Disk usage at 87% on prod-db-01
→ action-required / high
→ "SSH into prod-db-01 and clear old logs or resize volume"

[GitHub] Review requested: backend/api#412
→ action-required / high
→ "Open PR #412 and review the rate limiting logic"
```

All of these flow into the same task store and appear in the morning briefing — regardless of whether you are using a personal or org account, and without any API keys for those services.

---

## Limitations

| Limitation | Notes |
|---|---|
| Only captures notifications from open browser tabs | If you haven't opened Teams/Gmail in the browser, no notifications |
| Does not capture native desktop app notifications | Teams desktop app, Slack desktop app use OS notifications, not the browser |
| Works on web versions only | Use the web versions of Teams, Slack, Gmail instead of native apps |
| Chrome only (natively) | Firefox needs a separate native messaging registration; Safari does not support native messaging |
| Requires the extension to be running | Install once; Chrome loads it automatically on every launch |

---

## macOS: capture native app notifications too

For OS-level notifications (from native desktop apps), use `terminal-notifier` or the macOS Notification Center SQLite database with a polling script. This requires macOS 12+ and Full Disk Access permission for Terminal:

```python
# tools/macos_notification_poller.py
import sqlite3, time, os, httpx

DB = os.path.expanduser(
    "~/Library/Application Support/com.apple.notificationcenter/db2/db"
)
ENDPOINT = "http://localhost:8000/api/v1/productivity/browser-notification"
POLL_INTERVAL = 10  # seconds

seen: set[int] = set()

while True:
    try:
        conn = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
        rows = conn.execute(
            "SELECT identifier, title, subtitle, body, delivered_date "
            "FROM record ORDER BY delivered_date DESC LIMIT 50"
        ).fetchall()
        conn.close()
        for identifier, title, subtitle, body, ts in rows:
            if identifier in seen:
                continue
            seen.add(identifier)
            httpx.post(ENDPOINT, json={
                "title": title or "",
                "body": body or subtitle or "",
                "origin": "macos-notification-center",
                "ts": int(ts or 0),
                "tag": str(identifier),
            }, timeout=3)
    except Exception as e:
        print(f"Poll error: {e}")
    time.sleep(POLL_INTERVAL)
```

> Requires **Full Disk Access** for your Terminal app: System Settings → Privacy & Security → Full Disk Access → toggle on Terminal.
