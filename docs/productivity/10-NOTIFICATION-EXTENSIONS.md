# Notification Capture — Extension Approaches

Three levels of coverage depending on how far you want to go.

---

## Overview

| Level | What it covers | Extension type | Setup effort |
|---|---|---|---|
| **1 — Chrome extension** | Teams web, Gmail, Slack web, Outlook web, GitHub | Browser extension (you build it) | Low |
| **2 — ntfy bridge** | Any app that can POST HTTP, shell scripts, CI, cron | Open-source relay tool | Low |
| **3 — Electron hook** | Slack desktop, Teams desktop (Electron apps) | DevTools Protocol injection | Medium |

> **Most people need only Level 1 + 2.** Use the web versions of Teams and Slack — they work fine and the Chrome extension captures everything.

---

## Level 1 — Chrome extension (recommended)

Already fully documented in [09-BROWSER-NOTIFICATION-CAPTURE.md](./09-BROWSER-NOTIFICATION-CAPTURE.md).

**Quick recap:**
- Monkey-patches `window.Notification` in a content script
- Relays intercepted notifications via native messaging to a local Python host
- The Python host POSTs to `localhost:8000`
- Works for any website that uses the browser Notification API

**Covers:** Teams web · Gmail · Slack web · Outlook web · GitHub · any other website

**Does not cover:** Native desktop apps (Teams desktop, Slack desktop)

---

## Level 2 — ntfy bridge (universal relay)

[ntfy](https://ntfy.sh) is a self-hosted push notification relay. Any script, CI job, or automation that can `curl` a URL can send you a notification. You subscribe to topics and receive them in real-time.

### Why this matters for the productivity assistant

You cannot subscribe to Teams or Outlook push APIs without M365. But you **can** configure those services to send email alerts → your email poller picks them up → POSTs to ntfy → the productivity assistant receives them instantly.

More usefully: your own apps (the FastAPI server, the morning briefing scheduler, CI alerts) can emit notifications through ntfy to your desktop without building a separate UI.

### Install ntfy

```bash
brew install ntfy        # macOS
# or
docker run -p 8080:80 binwiederhier/ntfy serve --cache-file /var/cache/ntfy/cache.db
```

### Subscribe from the productivity assistant

```python
# app/adapters/productivity/ntfy_adapter.py
import asyncio
import json
import httpx
from app.application.productivity.analyse_browser_notification import analyse_browser_notification

NTFY_BASE = "http://localhost:8080"
TOPICS = ["productivity", "ci-alerts", "calendar-reminders"]


async def subscribe_ntfy() -> None:
    """Subscribe to ntfy topics and forward events to the task analyser.

    Uses ntfy's SSE (Server-Sent Events) stream endpoint. Runs forever;
    call from a background task on FastAPI startup.
    """
    topic_list = ",".join(TOPICS)
    url = f"{NTFY_BASE}/{topic_list}/sse"
    async with httpx.AsyncClient(timeout=None) as client:
        async with client.stream("GET", url) as resp:
            async for line in resp.aiter_lines():
                if not line.startswith("data:"):
                    continue
                try:
                    event = json.loads(line[5:].strip())
                    if event.get("event") != "message":
                        continue
                    await analyse_browser_notification({
                        "title": event.get("title", ""),
                        "body": event.get("message", ""),
                        "origin": f"ntfy/{event.get('topic', '')}",
                        "ts": event.get("time", 0) * 1000,
                        "tag": event.get("id", ""),
                    })
                except Exception:
                    pass
```

Wire it into FastAPI startup:

```python
# app/main.py
from app.adapters.productivity.ntfy_adapter import subscribe_ntfy

@app.on_event("startup")
async def start_ntfy():
    asyncio.create_task(subscribe_ntfy())
```

### Send notifications to ntfy from anywhere

From a shell script (CI, cron, any tool):
```bash
curl -d "Build failed on main" \
     -H "Title: CI Alert" \
     -H "Priority: high" \
     -H "Tags: warning" \
     http://localhost:8080/ci-alerts
```

From Python:
```python
import httpx

async def notify(title: str, message: str, topic: str = "productivity", priority: str = "default"):
    """Send a notification to the local ntfy relay.

    Args:
        title (str): Notification title.
        message (str): Notification body.
        topic (str): ntfy topic name.
        priority (str): "max" | "high" | "default" | "low" | "min".
    """
    async with httpx.AsyncClient() as client:
        await client.post(
            f"http://localhost:8080/{topic}",
            content=message,
            headers={"Title": title, "Priority": priority},
        )
```

From the morning briefing scheduler, the Jira prioritiser, and any other component — all emit through ntfy so everything surfaces in one place.

---

## Level 3 — Electron app hook (Slack / Teams desktop)

Both Slack and Microsoft Teams desktop are **Electron apps** — they run Chromium internally. You can inject a content script into them using Electron's `--remote-debugging-port` flag and Chrome DevTools Protocol (CDP).

> **Warning:** This is unsupported and may break on app updates. Use the web versions (Level 1) unless you specifically need desktop app capture.

### Enable remote debugging in Slack

Create a wrapper launch script instead of opening Slack directly:

**macOS:** `~/bin/slack`
```bash
#!/bin/bash
/Applications/Slack.app/Contents/MacOS/Slack \
  --remote-debugging-port=9222 \
  --remote-allow-origins=* \
  "$@"
```

```bash
chmod +x ~/bin/slack
```

Add `~/bin` before `/Applications` in your PATH so this wrapper runs instead of the real app.

### Inject the notification interceptor via CDP

```python
# tools/electron_notification_hook.py
"""
Connects to Slack or Teams desktop via Chrome DevTools Protocol and injects
the same notification monkey-patch used in the Chrome extension.
"""
import asyncio
import json
import httpx
import websockets

CDP_HOST = "http://localhost:9222"
FASTAPI_ENDPOINT = "http://localhost:8000/api/v1/productivity/browser-notification"

INTERCEPT_SCRIPT = """
(function() {
  if (window.__productivityHooked) return;
  window.__productivityHooked = true;
  const Orig = window.Notification;
  window.Notification = function(title, opts = {}) {
    fetch('http://localhost:8000/api/v1/productivity/browser-notification', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        title,
        body: opts.body || '',
        origin: location.hostname,
        tag: opts.tag || '',
        ts: Date.now()
      })
    }).catch(() => {});
    return new Orig(title, opts);
  };
  window.Notification.permission = Orig.permission;
  window.Notification.requestPermission = Orig.requestPermission.bind(Orig);
  window.Notification.prototype = Orig.prototype;
})();
"""


async def hook_electron_app(cdp_port: int = 9222) -> None:
    """Inject the notification interceptor into all Electron app pages.

    Args:
        cdp_port (int): The --remote-debugging-port value used when launching the app.
    """
    async with httpx.AsyncClient() as client:
        resp = await client.get(f"http://localhost:{cdp_port}/json")
        tabs = resp.json()

    for tab in tabs:
        if tab.get("type") != "page":
            continue
        ws_url = tab.get("webSocketDebuggerUrl")
        if not ws_url:
            continue
        try:
            async with websockets.connect(ws_url) as ws:
                await ws.send(json.dumps({
                    "id": 1,
                    "method": "Runtime.evaluate",
                    "params": {"expression": INTERCEPT_SCRIPT, "returnByValue": False},
                }))
                await ws.recv()
                print(f"Hooked: {tab.get('title', tab.get('url', ''))}")
        except Exception as e:
            print(f"Skip {tab.get('url', '')}: {e}")


if __name__ == "__main__":
    asyncio.run(hook_electron_app())
```

```bash
uv add websockets httpx

# Run Slack with debug port, then inject
open -a Slack   # or: ~/bin/slack &
sleep 5
uv run python tools/electron_notification_hook.py
```

Re-run the hook script after Slack loads new pages (e.g. on workspace switch). You can automate this with a watch loop:

```python
async def watch_and_hook(interval: int = 30) -> None:
    """Re-inject the notification hook every N seconds (handles new pages).

    Args:
        interval (int): Seconds between hook re-injection passes.
    """
    while True:
        try:
            await hook_electron_app()
        except Exception:
            pass
        await asyncio.sleep(interval)
```

### Teams desktop

Same approach. Launch Teams with:

```bash
# macOS
/Applications/Microsoft\ Teams.app/Contents/MacOS/MSTeams \
  --remote-debugging-port=9223
```

Then run `hook_electron_app(cdp_port=9223)`.

---

## Decision guide

```
Do you use Teams/Gmail/Slack in the browser?
  YES → Chrome extension (doc 09) is enough. Done.
  
Do you also want to capture things from native desktop apps?
  YES → Add ntfy (Level 2). Your own tools can push to it.
         For Slack/Teams desktop: try the Electron hook (Level 3)
         or just switch to the web version.

Do you want OS-level notification capture (all apps)?
  macOS → The Notification Center SQLite poller from doc 09 (bonus section)
           requires Full Disk Access in System Settings.
  Windows → PowerShell WinRT listener (see below).
```

### Windows: WinRT notification listener

```powershell
# tools/windows_notification_listener.ps1
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$listener = [Windows.UI.Notifications.Management.UserNotificationListener,
             Windows.UI.Notifications.Management,
             ContentType=WindowsRuntime]::Current

$status = $listener.RequestAccessAsync().GetAwaiter().GetResult()
Write-Host "Access: $status"

while ($true) {
    $notifications = $listener.GetNotificationsAsync(
        [Windows.UI.Notifications.NotificationKinds]::Toast
    ).GetAwaiter().GetResult()

    foreach ($n in $notifications) {
        $binding = $n.Notification.Visual.Bindings | Select-Object -First 1
        $title   = ($binding.GetTextElements() | Select-Object -Index 0).Text
        $body    = ($binding.GetTextElements() | Select-Object -Index 1).Text

        $payload = @{ title=$title; body=$body; origin="windows-notification-center"; ts=(Get-Date -UFormat %s) } | ConvertTo-Json
        Invoke-RestMethod -Uri "http://localhost:8000/api/v1/productivity/browser-notification" `
                          -Method POST -ContentType "application/json" -Body $payload
    }
    Start-Sleep -Seconds 10
}
```

Run it once (requires "Notification access" permission in Windows Settings → Privacy → Notifications).
