# Jira + GitHub Integration

Aggregate your Jira issues and GitHub events into a ranked "code next" list and generate a detailed first-review plan.

---

## How it works

```
Jira Cloud REST API v3          GitHub REST API
(API token, basic auth)         (fine-grained PAT)
        │                               │
        ▼                               ▼
  Fetch assigned issues           Fetch notifications
  with priority + status          + open PRs + issues
        │                               │
        └──────────────┬────────────────┘
                       ▼
              Normalise to WorkItem
                       │
                       ▼
              LLM Prioritiser
              (urgency, impact,
               estimated effort)
                       │
                       ▼
          Ranked "code next" list
                       │
                  ┌────┴────┐
                  ▼         ▼
          First-review    Morning
             draft        briefing
```

---

## Jira setup

### Authentication

Jira Cloud uses HTTP Basic auth with your email and an API token (not your password).

1. Go to [id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens).
2. Click **Create API token**. Copy the value — it is shown only once.

```bash
# .env
JIRA_BASE_URL=https://yourorg.atlassian.net
JIRA_EMAIL=you@example.com
JIRA_API_TOKEN=your_api_token_here
```

### `app/adapters/productivity/jira_adapter.py`

```python
import base64
from dataclasses import dataclass

import httpx


@dataclass
class JiraIssue:
    key: str                  # PROJECT-123
    summary: str
    status: str               # To Do | In Progress | Done
    priority: str             # Highest | High | Medium | Low | Lowest
    assignee: str | None
    labels: list[str]
    description: str
    url: str
    updated_at: str


class JiraAdapter:
    """Read Jira Cloud issues via REST API v3.

    Args:
        base_url (str): Your Jira Cloud base URL (e.g. https://org.atlassian.net).
        email (str): Atlassian account email.
        api_token (str): Atlassian API token.
    """

    API = "/rest/api/3"

    def __init__(self, base_url: str, email: str, api_token: str) -> None:
        credentials = base64.b64encode(f"{email}:{api_token}".encode()).decode()
        self._http = httpx.AsyncClient(
            base_url=base_url,
            headers={
                "Authorization": f"Basic {credentials}",
                "Accept": "application/json",
            },
            timeout=15,
        )

    async def get_my_issues(
        self,
        statuses: list[str] | None = None,
        max_results: int = 50,
    ) -> list[JiraIssue]:
        """Fetch issues assigned to the current user.

        Args:
            statuses (list[str] | None): Filter by status names. Defaults to
                ["To Do", "In Progress"].
            max_results (int): Maximum number of issues to return.

        Returns:
            list[JiraIssue]: Normalised list of Jira issues.
        """
        if statuses is None:
            statuses = ["To Do", "In Progress"]

        status_jql = " OR ".join(f'status = "{s}"' for s in statuses)
        jql = f"assignee = currentUser() AND ({status_jql}) ORDER BY priority ASC, updated DESC"

        resp = await self._http.get(
            f"{self.API}/search",
            params={"jql": jql, "maxResults": max_results, "fields": "summary,status,priority,assignee,labels,description,updated"},
        )
        resp.raise_for_status()
        issues = []
        for raw in resp.json().get("issues", []):
            fields = raw["fields"]
            issues.append(JiraIssue(
                key=raw["key"],
                summary=fields.get("summary", ""),
                status=fields.get("status", {}).get("name", ""),
                priority=fields.get("priority", {}).get("name", "Medium"),
                assignee=(fields.get("assignee") or {}).get("displayName"),
                labels=fields.get("labels", []),
                description=self._extract_description(fields.get("description")),
                url=f"{str(self._http.base_url)}/browse/{raw['key']}",
                updated_at=fields.get("updated", ""),
            ))
        return issues

    async def get_issue(self, key: str) -> JiraIssue:
        """Fetch a single Jira issue by key.

        Args:
            key (str): Issue key (e.g. PROJECT-123).

        Returns:
            JiraIssue: Normalised Jira issue.
        """
        resp = await self._http.get(
            f"{self.API}/issue/{key}",
            params={"fields": "summary,status,priority,assignee,labels,description,updated"},
        )
        resp.raise_for_status()
        raw = resp.json()
        fields = raw["fields"]
        return JiraIssue(
            key=raw["key"],
            summary=fields.get("summary", ""),
            status=fields.get("status", {}).get("name", ""),
            priority=fields.get("priority", {}).get("name", "Medium"),
            assignee=(fields.get("assignee") or {}).get("displayName"),
            labels=fields.get("labels", []),
            description=self._extract_description(fields.get("description")),
            url=f"{str(self._http.base_url)}/browse/{raw['key']}",
            updated_at=fields.get("updated", ""),
        )

    def _extract_description(self, doc: dict | None) -> str:
        """Extract plain text from an Atlassian Document Format (ADF) description.

        Args:
            doc (dict | None): ADF JSON document.

        Returns:
            str: Plain text, or empty string if no description.
        """
        if not doc:
            return ""
        texts = []
        for node in doc.get("content", []):
            for inline in node.get("content", []):
                if inline.get("type") == "text":
                    texts.append(inline.get("text", ""))
        return " ".join(texts)
```

---

## GitHub setup

### Authentication — fine-grained PAT

1. Go to GitHub Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
2. Set **Repository access** to the repos you work in.
3. Grant these permissions:
   - **Issues** — Read (and write if you want the assistant to auto-label)
   - **Pull requests** — Read
   - **Notifications** — Read
   - **Metadata** — Read (always required)

```bash
# .env
GITHUB_TOKEN=github_pat_...
GITHUB_USERNAME=your-github-username
```

### `app/adapters/productivity/github_adapter.py`

```python
from dataclasses import dataclass

import httpx


@dataclass
class GitHubItem:
    kind: str          # "pr" | "issue" | "notification"
    repo: str
    number: int
    title: str
    url: str
    state: str
    labels: list[str]
    body: str
    updated_at: str
    review_requested: bool = False


class GitHubAdapter:
    """Read GitHub notifications, issues, and PRs via the REST API.

    Args:
        token (str): Fine-grained personal access token.
        username (str): GitHub username (used for PR review requests).
    """

    BASE = "https://api.github.com"

    def __init__(self, token: str, username: str) -> None:
        self._http = httpx.AsyncClient(
            base_url=self.BASE,
            headers={
                "Authorization": f"Bearer {token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
            },
            timeout=15,
        )
        self._username = username

    async def get_notifications(self, participating_only: bool = True) -> list[GitHubItem]:
        """Fetch unread GitHub notifications.

        Args:
            participating_only (bool): Only return threads where you were @mentioned
                or actively participated. Reduces noise.

        Returns:
            list[GitHubItem]: Normalised notification items.
        """
        resp = await self._http.get(
            "/notifications",
            params={"participating": str(participating_only).lower(), "all": "false"},
        )
        resp.raise_for_status()
        items = []
        for n in resp.json():
            subject = n.get("subject", {})
            items.append(GitHubItem(
                kind="notification",
                repo=n["repository"]["full_name"],
                number=int(subject.get("url", "/0").split("/")[-1] or 0),
                title=subject.get("title", ""),
                url=n["repository"]["html_url"],
                state=n.get("reason", ""),
                labels=[],
                body="",
                updated_at=n.get("updated_at", ""),
            ))
        return items

    async def get_assigned_issues(self, state: str = "open") -> list[GitHubItem]:
        """Fetch issues assigned to the current user across all repos.

        Args:
            state (str): "open", "closed", or "all".

        Returns:
            list[GitHubItem]: Normalised issue items.
        """
        resp = await self._http.get(
            "/issues",
            params={"state": state, "filter": "assigned", "per_page": 50},
        )
        resp.raise_for_status()
        items = []
        for issue in resp.json():
            if "pull_request" in issue:
                continue  # skip PRs listed in the issues endpoint
            items.append(GitHubItem(
                kind="issue",
                repo=issue["repository"]["full_name"],
                number=issue["number"],
                title=issue["title"],
                url=issue["html_url"],
                state=issue["state"],
                labels=[lb["name"] for lb in issue.get("labels", [])],
                body=(issue.get("body") or "")[:1000],
                updated_at=issue.get("updated_at", ""),
            ))
        return items

    async def get_review_requests(self) -> list[GitHubItem]:
        """Fetch open PRs where the current user was requested as a reviewer.

        Returns:
            list[GitHubItem]: Normalised PR review request items.
        """
        resp = await self._http.get(
            "/search/issues",
            params={
                "q": f"is:open is:pr review-requested:{self._username}",
                "per_page": 30,
            },
        )
        resp.raise_for_status()
        items = []
        for pr in resp.json().get("items", []):
            items.append(GitHubItem(
                kind="pr",
                repo=pr.get("repository_url", "").split("/repos/")[-1],
                number=pr["number"],
                title=pr["title"],
                url=pr["html_url"],
                state=pr["state"],
                labels=[lb["name"] for lb in pr.get("labels", [])],
                body=(pr.get("body") or "")[:1000],
                updated_at=pr.get("updated_at", ""),
                review_requested=True,
            ))
        return items
```

---

## Prioritiser

Combine Jira + GitHub items and rank them by urgency, impact, and staleness.

### `app/application/productivity/prioritise_work.py`

```python
from dataclasses import dataclass
from app.adapters.productivity.jira_adapter import JiraAdapter, JiraIssue
from app.adapters.productivity.github_adapter import GitHubAdapter, GitHubItem
from app.adapters.ai.gemini_adapter import GeminiAdapter

SYSTEM_PROMPT = """
You are a senior developer's daily planning assistant. You receive a list of
open tasks (Jira issues + GitHub items). Return a JSON array sorted by the
order the developer should address them today. Each item must include:

- id: the original item's identifier
- score: 1–100 (higher = do first)
- reason: one sentence explaining the priority
- next_step: one concrete action the developer should take right now
- estimated_minutes: rough estimate

Consider: Jira priority level, GitHub review requests (block others), PR age,
label urgency, and whether an item is blocking other people.
"""

_llm = GeminiAdapter()


@dataclass
class RankedItem:
    id: str
    score: int
    reason: str
    next_step: str
    estimated_minutes: int
    source_item: JiraIssue | GitHubItem


async def prioritise(
    jira: JiraAdapter,
    github: GitHubAdapter,
) -> list[RankedItem]:
    """Fetch and rank all active work items.

    Args:
        jira (JiraAdapter): Configured Jira adapter.
        github (GitHubAdapter): Configured GitHub adapter.

    Returns:
        list[RankedItem]: Items sorted by priority score descending.
    """
    jira_issues = await jira.get_my_issues()
    gh_notifications = await github.get_notifications()
    gh_reviews = await github.get_review_requests()
    gh_issues = await github.get_assigned_issues()

    # Build LLM input
    items_text = []
    all_items: list[JiraIssue | GitHubItem] = [
        *jira_issues, *gh_reviews, *gh_issues, *gh_notifications
    ]
    for item in all_items:
        if isinstance(item, JiraIssue):
            items_text.append(
                f"[JIRA:{item.key}] {item.summary} | priority={item.priority} | status={item.status}"
            )
        else:
            kind = "PR-REVIEW" if item.review_requested else item.kind.upper()
            items_text.append(
                f"[GH:{kind}:{item.repo}#{item.number}] {item.title} | labels={item.labels}"
            )

    ranked_raw = await _llm.complete(
        system=SYSTEM_PROMPT,
        user="\n".join(items_text),
        response_format="json",
    )

    ranked: list[RankedItem] = []
    id_to_item = {
        **{f"JIRA:{i.key}": i for i in jira_issues},
        **{f"GH:PR-REVIEW:{i.repo}#{i.number}": i for i in gh_reviews},
        **{f"GH:ISSUE:{i.repo}#{i.number}": i for i in gh_issues},
    }
    for r in sorted(ranked_raw, key=lambda x: -x.get("score", 0)):
        source = id_to_item.get(r["id"])
        if source:
            ranked.append(RankedItem(
                id=r["id"],
                score=r.get("score", 50),
                reason=r.get("reason", ""),
                next_step=r.get("next_step", ""),
                estimated_minutes=r.get("estimated_minutes", 30),
                source_item=source,
            ))
    return ranked
```

---

## First-review draft

For PR review requests, generate a detailed first-review plan before you open the PR:

```python
async def prepare_pr_review(pr: GitHubItem, adapter: GitHubAdapter) -> str:
    """Generate a first-review checklist for a pull request.

    Fetches the PR diff and files changed, then asks the LLM to produce a
    structured review plan (what to check, risk areas, test coverage).

    Args:
        pr (GitHubItem): The PR item from get_review_requests().
        adapter (GitHubAdapter): Configured GitHub adapter.

    Returns:
        str: Markdown-formatted first-review plan.
    """
    owner, repo = pr.repo.split("/")
    diff_resp = await adapter._http.get(
        f"/repos/{owner}/{repo}/pulls/{pr.number}",
        headers={"Accept": "application/vnd.github.diff"},
    )
    diff = diff_resp.text[:6000]   # trim to stay within context

    return await _llm.complete(
        system="""
You are a senior code reviewer. Given a PR title, description, and diff,
produce a review checklist in Markdown with sections:
1. Summary (2 sentences)
2. Risk areas (what could break)
3. Test coverage (what tests to verify)
4. Style / convention issues to watch for
5. Suggested comments (2–4 specific code-level comments)
""",
        user=f"Title: {pr.title}\n\nDescription: {pr.body}\n\nDiff:\n{diff}",
    )
```

---

## Sample output

```
TODAY'S PRIORITY LIST  (2026-05-08)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

 1. [PR-REVIEW] score=95  ~20 min
    GH: backend/api#412 — Add rate limiting to /search endpoint
    → Reason: Blocks 3 teammates waiting for approval
    → Next step: Open diff, check Redis TTL logic and error handling

 2. [JIRA:CDD-88] score=82  ~90 min
    "Implement voice transcription endpoint"
    priority=High | status=In Progress
    → Reason: High priority + you own it + deadline tomorrow
    → Next step: Wire app/entrypoints/api/voice.py into the router

 3. [GH:ISSUE:frontend/app#77] score=61  ~30 min
    "Transcript PII vault UI not showing vault key count"
    → Next step: Reproduce locally, check VaultBadge component props
```
