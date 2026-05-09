# Morning Briefing

The morning briefing aggregates all signals — emails, Slack messages, Jira issues, GitHub events, and today's calendar — into a single ranked digest. It is designed to answer: **"What do I need to do today and in what order?"**

---

## Briefing anatomy

```
┌─────────────────────────────────────────────────────────────────┐
│  Good morning  •  Friday 8 May 2026  •  8:00 AM                │
├─────────────────────────────────────────────────────────────────┤
│  TODAY'S CALENDAR                                               │
│  09:00  Product sync (30 min)  ← transcript ready from yesterday│
│  14:00  1:1 with Ahmed (45 min)                                 │
├─────────────────────────────────────────────────────────────────┤
│  PRIORITY CODE QUEUE  (Jira + GitHub)                           │
│  1. PR review  backend/api#412 — blocks 3 people       ~20 min  │
│  2. CDD-88  Voice transcription endpoint — High/In Prog ~90 min  │
│  3. GH issue  frontend/app#77 — vault UI badge bug     ~30 min  │
├─────────────────────────────────────────────────────────────────┤
│  EMAIL ACTIONS  (3 requiring reply)                             │
│  • Ahmed re: staging key → Draft ready                          │
│  • Legal team re: Q2 deliverables → deadline tomorrow           │
│  • CI alert: nightly build failed → Auto-triage: noise (skip)   │
├─────────────────────────────────────────────────────────────────┤
│  SLACK  (5 action-required, 12 FYI)                             │
│  • #engineering  PR #412 is blocking the release                │
│  • @you DM from Sara: "Can you join the emergency call?"        │
│  • #infra  Disk usage at 87% on prod-db-01                      │
└─────────────────────────────────────────────────────────────────┘
```

---

## Architecture

```python
# app/application/productivity/morning_briefing.py

import asyncio
from dataclasses import dataclass, field
from datetime import date

from app.adapters.productivity.jira_adapter import JiraAdapter
from app.adapters.productivity.github_adapter import GitHubAdapter
from app.adapters.productivity.task_store import TaskStore
from app.application.productivity.prioritise_work import prioritise, RankedItem
from app.adapters.ai.gemini_adapter import GeminiAdapter


@dataclass
class CalendarEvent:
    time: str
    title: str
    duration_min: int
    has_transcript: bool = False


@dataclass
class MorningBriefing:
    date: str
    calendar: list[CalendarEvent] = field(default_factory=list)
    code_queue: list[RankedItem] = field(default_factory=list)
    email_actions: list[dict] = field(default_factory=list)
    slack_actions: list[dict] = field(default_factory=list)
    headline_summary: str = ""

    def to_markdown(self) -> str:
        """Render the briefing as a formatted Markdown string.

        Returns:
            str: Full morning briefing in Markdown.
        """
        lines = [
            f"# Morning Briefing — {self.date}",
            "",
            f"> {self.headline_summary}",
            "",
            "## Today's calendar",
        ]
        for ev in self.calendar:
            transcript = " ← transcript ready" if ev.has_transcript else ""
            lines.append(f"- **{ev.time}** {ev.title} ({ev.duration_min} min){transcript}")

        lines += ["", "## Priority code queue"]
        for i, item in enumerate(self.code_queue, 1):
            lines.append(
                f"{i}. **{item.id}** — {item.next_step}  "
                f"_(~{item.estimated_minutes} min, score={item.score})_"
            )

        lines += ["", "## Email actions"]
        for email in self.email_actions:
            badge = " → **Draft ready**" if email.get("reply_suggestion") else ""
            dl = f" → deadline {email['deadline']}" if email.get("deadline") else ""
            lines.append(f"- {email['summary']}{badge}{dl}")

        lines += ["", "## Slack actions"]
        for msg in self.slack_actions:
            lines.append(f"- {msg['summary']}")

        return "\n".join(lines)


async def build_morning_briefing(
    jira: JiraAdapter,
    github: GitHubAdapter,
    task_store: TaskStore,
    calendar_events: list[CalendarEvent] | None = None,
) -> MorningBriefing:
    """Build today's morning briefing from all integrated sources.

    Runs Jira + GitHub prioritisation, reads pending tasks from the task
    store (email + Slack), and asks the LLM for a one-sentence summary.

    Args:
        jira (JiraAdapter): Configured Jira adapter.
        github (GitHubAdapter): Configured GitHub adapter.
        task_store (TaskStore): Local SQLite task store.
        calendar_events (list[CalendarEvent] | None): Today's calendar.
            Pass None if no calendar integration is configured.

    Returns:
        MorningBriefing: Fully populated briefing object.
    """
    code_queue, email_actions, slack_actions = await asyncio.gather(
        prioritise(jira, github),
        asyncio.to_thread(task_store.get_pending, source="gmail"),
        asyncio.to_thread(task_store.get_pending, source="slack"),
    )

    llm = GeminiAdapter()
    top_items = [item.next_step for item in code_queue[:3]]
    headline = await llm.complete(
        system="You are a productivity assistant. Write a single encouraging sentence summarising the developer's day based on their top priorities.",
        user="\n".join(top_items),
    )

    return MorningBriefing(
        date=date.today().isoformat(),
        calendar=calendar_events or [],
        code_queue=code_queue,
        email_actions=email_actions,
        slack_actions=slack_actions,
        headline_summary=headline if isinstance(headline, str) else "",
    )
```

---

## Task store

The task store is a lightweight SQLite table that accumulates action items from all sources throughout the day.

### `app/adapters/productivity/task_store.py`

```python
import sqlite3
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

DB_PATH = Path("~/.config/cdd-desk/tasks.db").expanduser()


@dataclass
class Task:
    id: int
    source: str          # "slack" | "gmail" | "outlook"
    reference: str       # message_id / ts
    summary: str
    next_action: str
    urgency: str         # "high" | "medium" | "low"
    deadline: str | None
    reply_suggestion: str | None
    done: bool
    created_at: str


class TaskStore:
    """Persist and query productivity tasks across all sources.

    The database is stored at ~/.config/cdd-desk/tasks.db and is shared
    across Slack, Gmail, and Outlook adapters.
    """

    def __init__(self, db_path: Path = DB_PATH) -> None:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._migrate()

    def _migrate(self) -> None:
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source TEXT NOT NULL,
                reference TEXT NOT NULL,
                summary TEXT NOT NULL,
                next_action TEXT NOT NULL,
                urgency TEXT DEFAULT 'medium',
                deadline TEXT,
                reply_suggestion TEXT,
                done INTEGER DEFAULT 0,
                created_at TEXT DEFAULT (datetime('now'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS tasks_ref ON tasks(source, reference);
        """)

    def add_task(
        self,
        source: str,
        reference: str,
        summary: str,
        next_action: str,
        urgency: str = "medium",
        deadline: str | None = None,
        reply_suggestion: str | None = None,
    ) -> None:
        """Insert or update a task. Deduplicates by (source, reference).

        Args:
            source (str): Integration source ("slack", "gmail", "outlook").
            reference (str): Unique message identifier within that source.
            summary (str): One-sentence task description.
            next_action (str): Concrete next step.
            urgency (str): "high", "medium", or "low".
            deadline (str | None): ISO 8601 date string.
            reply_suggestion (str | None): Draft reply text.
        """
        self._conn.execute(
            """
            INSERT INTO tasks (source, reference, summary, next_action, urgency, deadline, reply_suggestion)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(source, reference) DO UPDATE SET
                summary=excluded.summary,
                next_action=excluded.next_action,
                urgency=excluded.urgency,
                deadline=excluded.deadline,
                reply_suggestion=excluded.reply_suggestion
            """,
            (source, reference, summary, next_action, urgency, deadline, reply_suggestion),
        )
        self._conn.commit()

    def get_pending(self, source: str | None = None) -> list[dict]:
        """Return all pending (not done) tasks, optionally filtered by source.

        Args:
            source (str | None): Filter to a specific source; None returns all.

        Returns:
            list[dict]: Task rows as dictionaries.
        """
        if source:
            rows = self._conn.execute(
                "SELECT * FROM tasks WHERE done=0 AND source=? ORDER BY urgency DESC, created_at",
                (source,),
            ).fetchall()
        else:
            rows = self._conn.execute(
                "SELECT * FROM tasks WHERE done=0 ORDER BY urgency DESC, created_at"
            ).fetchall()
        return [dict(r) for r in rows]

    def mark_done(self, task_id: int) -> None:
        """Mark a task as done.

        Args:
            task_id (int): Task primary key.
        """
        self._conn.execute("UPDATE tasks SET done=1 WHERE id=?", (task_id,))
        self._conn.commit()
```

---

## API endpoint

```python
# app/entrypoints/api/productivity/briefing.py
from fastapi import APIRouter
from app.application.productivity.morning_briefing import build_morning_briefing, MorningBriefing
from app.adapters.productivity.jira_adapter import JiraAdapter
from app.adapters.productivity.github_adapter import GitHubAdapter
from app.adapters.productivity.task_store import TaskStore
from app.core.config import settings

router = APIRouter(prefix="/api/v1/productivity", tags=["productivity"])

_jira = JiraAdapter(settings.JIRA_BASE_URL, settings.JIRA_EMAIL, settings.JIRA_API_TOKEN)
_github = GitHubAdapter(settings.GITHUB_TOKEN, settings.GITHUB_USERNAME)
_task_store = TaskStore()


@router.get("/briefing")
async def morning_briefing():
    """Return today's morning briefing as JSON.

    Aggregates Jira issues, GitHub PRs/notifications, pending email tasks,
    and Slack action items. Call this once on startup or at 07:00 AM.
    """
    briefing = await build_morning_briefing(_jira, _github, _task_store)
    return {
        "date": briefing.date,
        "headline": briefing.headline_summary,
        "calendar": briefing.calendar,
        "code_queue": [
            {
                "id": item.id,
                "score": item.score,
                "next_step": item.next_step,
                "reason": item.reason,
                "estimated_minutes": item.estimated_minutes,
            }
            for item in briefing.code_queue
        ],
        "email_actions": briefing.email_actions,
        "slack_actions": briefing.slack_actions,
        "markdown": briefing.to_markdown(),
    }
```

---

## Scheduling the briefing

Use `APScheduler` to generate a fresh briefing every morning at 07:00:

```python
# app/core/scheduler.py
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from app.application.productivity.morning_briefing import build_morning_briefing

scheduler = AsyncIOScheduler()

@scheduler.scheduled_job("cron", hour=7, minute=0)
async def generate_daily_briefing():
    """Generate and cache the morning briefing at 07:00 every day."""
    briefing = await build_morning_briefing(...)
    # cache in Redis or write to ~/.config/cdd-desk/today-briefing.md
    pass
```

```bash
uv add apscheduler
```

Add the scheduler to `app/main.py`:

```python
from app.core.scheduler import scheduler

@app.on_event("startup")
async def start_scheduler():
    scheduler.start()
```

---

## Notification delivery

You can deliver the briefing through multiple channels:

| Channel | How |
|---|---|
| **Slack DM to yourself** | `chat:write` scope; post to your own user DM at 07:00 |
| **Email** | `gmail.send` / Graph `Mail.Send` to yourself |
| **Terminal** | `cat ~/.config/cdd-desk/today-briefing.md` |
| **Frontend** | `GET /api/v1/productivity/briefing` from the React app |
| **Voice** | TTS the headline summary through the existing voice provider |

### Slack self-DM

```python
import httpx

async def send_briefing_to_slack(markdown: str, bot_token: str, your_user_id: str):
    """Post the morning briefing as a Slack DM to yourself.

    Args:
        markdown (str): Briefing markdown text.
        bot_token (str): Slack bot OAuth token with chat:write scope.
        your_user_id (str): Your Slack user ID (U…).
    """
    async with httpx.AsyncClient() as client:
        # Open DM with yourself
        dm = await client.post(
            "https://slack.com/api/conversations.open",
            headers={"Authorization": f"Bearer {bot_token}"},
            json={"users": your_user_id},
        )
        channel = dm.json()["channel"]["id"]

        # Send the message (Slack renders * and > as markdown-like formatting)
        await client.post(
            "https://slack.com/api/chat.postMessage",
            headers={"Authorization": f"Bearer {bot_token}"},
            json={"channel": channel, "text": markdown, "mrkdwn": True},
        )
```
