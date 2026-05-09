# Integration Availability Matrix

This document maps every integration to what is actually accessible under each account type. Read this before setting up any connector so you do not waste time on a blocked API.

---

## Account types

| Label | Meaning |
|---|---|
| **Personal dev** | Personal Slack workspace, personal Gmail / outlook.com / hotmail.com, personal GitHub account, personal Atlassian / Jira account |
| **Org user (Google Workspace)** | Corporate Google account; admin may need to grant OAuth scopes |
| **Org user (M365)** | Corporate Microsoft 365 account with an Azure AD tenant |

---

## Full matrix

| Integration | Personal dev | Org (Google Workspace) | Org (M365) | Notes |
|---|:---:|:---:|:---:|---|
| **Slack — read messages** | ✅ | ✅ | ✅ | Slack app installed into any workspace; Events API works for personal free/pro workspaces |
| **Slack — send messages** | ✅ | ✅ | ✅ | `chat:write` scope |
| **Slack — DM history** | ✅ | ✅ | ✅ | `im:history` scope; bot must be in the DM |
| **Gmail — read / push** | ✅ | ✅ | — | OAuth 2.0 delegated (`gmail.readonly`); Pub/Sub push works for personal Gmail |
| **Gmail — send** | ✅ | ✅ | — | `gmail.send` scope |
| **Outlook email — read** | ✅ | — | ✅ | Graph API delegated (`Mail.Read`); works for personal outlook.com accounts |
| **Outlook email — send** | ✅ | — | ✅ | `Mail.Send` scope |
| **Teams meetings** | ❌ | — | ✅ | Graph API requires Azure AD tenant; personal MS accounts blocked |
| **Teams transcripts** | ❌ | — | ✅ | Requires admin consent in Azure AD; org accounts only |
| **Google Meet transcripts** | ⚠️ | ✅ | — | Workspace admin must enable auto-transcripts; not available for personal Google |
| **Google Meet — local capture** | ✅ | ✅ | ✅ | System audio capture → local Whisper; no API required |
| **Jira Cloud** | ✅ | ✅ | ✅ | Atlassian API token; works for any Jira Cloud account |
| **Jira Server / Data Center** | ⚠️ | ⚠️ | ⚠️ | PAT supported on Data Center ≥ 8.14; requires network access |
| **GitHub — notifications** | ✅ | ✅ | ✅ | Fine-grained PAT; `notifications` permission |
| **GitHub — issues / PRs** | ✅ | ✅ | ✅ | Fine-grained PAT; `issues` and `pull_requests` permissions |
| **GitHub — webhooks** | ✅ | ✅ | ✅ | Repo or org webhook; requires admin on repo |
| **Local voice (Whisper)** | ✅ | ✅ | ✅ | Fully offline; no API keys |
| **Speaker identification** | ✅ | ✅ | ✅ | pyannote + enrolled voice samples; offline |

**Legend:** ✅ Fully supported · ⚠️ Partial / needs extra steps · ❌ Not available · — Not applicable

---

## What to use when

### Personal developer (no company account)

You get **Gmail, Outlook personal, Slack, Jira Cloud, GitHub, local voice**. That covers the full loop.

For meetings that run in Google Meet or Zoom: record system audio locally and feed it to Whisper. No cloud API required.

For Microsoft Teams meetings: you cannot fetch transcripts via API. Use the local audio capture path instead (see [02-MEETING-TRANSCRIPTION.md](./02-MEETING-TRANSCRIPTION.md)).

### Org user (Google Workspace)

Same as personal plus automatic Google Meet transcript fetching if your admin enables it. Ask your admin to turn on "Meeting transcripts" in Google Admin Console → Apps → Google Workspace → Google Meet → Recording and transcripts.

### Org user (Microsoft 365)

You get everything including Teams meeting creation, recording, and transcript fetching via Graph API. You still need an app registration in Azure AD with admin consent for `OnlineMeetings.Read.All` and `CallRecords.Read.All`.

---

## Required tokens / credentials summary

| Service | Credential type | Where to create |
|---|---|---|
| Slack | Bot OAuth token + Signing Secret | [api.slack.com/apps](https://api.slack.com/apps) |
| Gmail | OAuth 2.0 client (Desktop) | Google Cloud Console → APIs & Services → Credentials |
| Outlook (personal) | OAuth 2.0 app, tenant = `consumers` | [portal.azure.com](https://portal.azure.com) → App registrations |
| Outlook (M365) | OAuth 2.0 app, tenant = your org tenant | Azure AD App registrations |
| Teams transcripts | Admin-consented app + service principal | Azure AD, admin consent required |
| Jira Cloud | API token (your user) | [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens) |
| GitHub | Fine-grained PAT | GitHub Settings → Developer settings → Personal access tokens |
| pyannote speaker models | Hugging Face token | [huggingface.co/settings/tokens](https://huggingface.co/settings/tokens) |
