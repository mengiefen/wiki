# Personal Productivity Assistant

A world-class personal productivity layer built on top of the CDD Desk platform. It unifies your inboxes — Slack, email, Jira, GitHub, and meeting transcripts — into a single AI-powered assistant that surfaces what matters, recommends next actions, and keeps you prepared for every morning.

---

## What it does

| Capability | How it works |
|---|---|
| **Meeting transcription** | Local Whisper ASR + pyannote speaker diarization. Speakers are labelled as `SPEAKER_01`, `SPEAKER_02`, etc. Names and PII are redacted behind a clear-text vault. |
| **Slack analysis** | Slack Events API webhook collects messages from your channels and DMs. An LLM classifies each thread and surfaces pending action items. |
| **Email triage** | Gmail (Pub/Sub push) and Outlook (Graph API delegated) deliver new-message notifications. An LLM extracts tasks, deadlines, and reply suggestions. |
| **Jira + GitHub prioritization** | Reads your open Jira issues and GitHub notifications/PRs. Scores items by urgency and impact, outputs a ranked "code next" list and a first-review draft. |
| **Voice input** | Whisper `faster-whisper` runs locally on CPU/GPU. Speaker identification uses enrolled voice embeddings (pyannote). |
| **Morning briefing** | Aggregates all of the above into a single digest, ordered by today's calendar events. |

---

## Architecture overview

```
┌─────────────────────────────────────────────────────────┐
│                    Productivity Layer                   │
│                                                         │
│  Slack       Email        Jira      GitHub     Voice    │
│  Events      Pub/Sub    REST API    REST API   Whisper  │
│    │            │           │           │         │     │
│    └────────────┴───────────┴───────────┴─────────┘     │
│                         │                               │
│               Ingest + Normalise                        │
│                         │                               │
│              LLM Analysis (Gemini / Claude)             │
│                         │                               │
│         ┌───────────────┴───────────────┐               │
│    Task Store (SQLite)         Morning Brief             │
│         │                               │               │
│    Priority Queue              Daily Digest API          │
└─────────────────────────────────────────────────────────┘
```

All components run locally or through your own cloud project. No third-party productivity SaaS required.

---

## Documents in this folder

| File | Contents |
|---|---|
| [01-INTEGRATION-MATRIX.md](./01-INTEGRATION-MATRIX.md) | What is accessible with personal vs org developer accounts |
| [02-MEETING-TRANSCRIPTION.md](./02-MEETING-TRANSCRIPTION.md) | Whisper + pyannote + PII vault |
| [03-SLACK-INTEGRATION.md](./03-SLACK-INTEGRATION.md) | Slack Events API setup and message analysis |
| [04-EMAIL-INTEGRATION.md](./04-EMAIL-INTEGRATION.md) | Gmail Pub/Sub and Outlook Graph API |
| [05-JIRA-GITHUB-INTEGRATION.md](./05-JIRA-GITHUB-INTEGRATION.md) | Task prioritization and first-review prep |
| [06-VOICE-INPUT.md](./06-VOICE-INPUT.md) | Local voice input with speaker identification |
| [07-MORNING-BRIEFING.md](./07-MORNING-BRIEFING.md) | Daily digest and morning summary |

---

## Quick start

### Prerequisites

- Python ≥ 3.11 (for ASR and diarization)
- `uv` (existing project package manager)
- A publicly reachable URL for webhooks — use [ngrok](https://ngrok.com/) locally or deploy to Cloud Run
- Accounts/tokens: Slack app, Google Cloud project, Atlassian API token, GitHub PAT

### Install additional dependencies

```bash
# Python side (voice + NLP)
uv add faster-whisper pyannote.audio presidio-analyzer presidio-anonymizer spacy

# Pull the spaCy NLP model
uv run python -m spacy download en_core_web_sm

# Optional: GPU acceleration for Whisper
uv add torch torchvision --extra-index-url https://download.pytorch.org/whl/cu121
```

### Environment variables

Add to `.env`:

```bash
# Slack
SLACK_BOT_TOKEN=xoxb-...
SLACK_SIGNING_SECRET=...

# Gmail
GOOGLE_CLOUD_PROJECT=...
GMAIL_PUBSUB_TOPIC=projects/YOUR_PROJECT/topics/gmail-push
GMAIL_CREDENTIALS_FILE=~/.config/gmail-credentials.json

# Outlook (Microsoft Graph)
AZURE_CLIENT_ID=...
AZURE_TENANT_ID=consumers          # personal MS account
AZURE_CLIENT_SECRET=...            # for confidential client flow

# Jira
JIRA_BASE_URL=https://yourorg.atlassian.net
JIRA_API_TOKEN=...
JIRA_EMAIL=you@example.com

# GitHub
GITHUB_TOKEN=github_pat_...        # fine-grained PAT

# Optional: voice
PYANNOTE_AUTH_TOKEN=hf_...         # Hugging Face token for pyannote models
```
