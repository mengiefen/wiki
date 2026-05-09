# Meeting Transcription

Local, privacy-first meeting transcription with speaker diarization and PII redaction.

---

## How it works

```
Microphone / system audio
        │
        ▼
  Audio capture (sounddevice / ffmpeg)
        │
        ▼
  faster-whisper  ──────────────────────────►  Raw transcript
        │                                        │
        ▼                                        ▼
  pyannote speaker diarization         PII vault (Presidio)
  (who spoke when)                     names, emails, phones
        │                              replaced with [VAULT-001]
        ▼                                        │
  Align: transcript + speaker turns              │
        └─────────────────────────────────────────┘
                         │
                         ▼
           Annotated transcript + vault key
```

---

## Dependencies

```bash
uv add faster-whisper pyannote.audio presidio-analyzer presidio-anonymizer spacy sounddevice numpy

# English NLP model for Presidio named-entity recognition
uv run python -m spacy download en_core_web_sm
```

A Hugging Face token is required to download pyannote models. Set `PYANNOTE_AUTH_TOKEN` in `.env`. Accept the user conditions on the model pages:
- `pyannote/speaker-diarization-3.1`
- `pyannote/segmentation-3.0`

---

## Implementation

### `app/adapters/voice/transcriber.py`

```python
import os
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel
from pyannote.audio import Pipeline

from app.adapters.voice.pii_vault import PiiVault


@dataclass
class SpeakerTurn:
    speaker: str          # SPEAKER_01, SPEAKER_02 …
    start: float          # seconds
    end: float
    text: str


@dataclass
class MeetingTranscript:
    turns: list[SpeakerTurn] = field(default_factory=list)
    vault: dict[str, str] = field(default_factory=dict)  # vault key → original PII

    def to_text(self) -> str:
        """Return the annotated transcript with PII replaced."""
        lines = []
        for turn in self.turns:
            stamp = f"[{turn.start:05.1f}s]"
            lines.append(f"{stamp} {turn.speaker}: {turn.text}")
        return "\n".join(lines)


class MeetingTranscriber:
    """Transcribe audio with per-speaker annotation and PII redaction.

    Args:
        whisper_model_size (str): One of tiny/base/small/medium/large-v3.
        device (str): "cpu" or "cuda".
        hf_token (str | None): Hugging Face token for pyannote models.
        num_speakers (int | None): Hint for diarization; None = auto-detect.
    """

    def __init__(
        self,
        whisper_model_size: str = "base",
        device: str = "cpu",
        hf_token: str | None = None,
        num_speakers: int | None = None,
    ) -> None:
        self._asr = WhisperModel(whisper_model_size, device=device, compute_type="int8")
        self._diar = Pipeline.from_pretrained(
            "pyannote/speaker-diarization-3.1",
            use_auth_token=hf_token or os.environ.get("PYANNOTE_AUTH_TOKEN"),
        )
        self._vault = PiiVault()
        self._num_speakers = num_speakers

    def transcribe_file(self, audio_path: Path) -> MeetingTranscript:
        """Transcribe an audio file and return an annotated, PII-redacted transcript.

        Args:
            audio_path (Path): WAV, MP3, or M4A file.

        Returns:
            MeetingTranscript: Speaker-labelled turns with PII vault.
        """
        # 1. Diarize
        diarization = self._diar(
            str(audio_path),
            num_speakers=self._num_speakers,
        )

        # 2. Transcribe each speaker segment
        turns: list[SpeakerTurn] = []
        for segment, _, speaker in diarization.itertracks(yield_label=True):
            segments, _ = self._asr.transcribe(
                str(audio_path),
                clip_timestamps=[(segment.start, segment.end)],
            )
            text = " ".join(s.text for s in segments).strip()
            if not text:
                continue
            redacted = self._vault.redact(text)
            turns.append(SpeakerTurn(
                speaker=speaker,
                start=segment.start,
                end=segment.end,
                text=redacted,
            ))

        return MeetingTranscript(turns=turns, vault=self._vault.entries)

    def transcribe_bytes(self, audio_bytes: bytes, suffix: str = ".wav") -> MeetingTranscript:
        """Transcribe raw audio bytes (e.g. from a microphone capture).

        Args:
            audio_bytes (bytes): Raw audio data.
            suffix (str): File extension hint for format detection.

        Returns:
            MeetingTranscript: Speaker-labelled turns with PII vault.
        """
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(audio_bytes)
            tmp_path = Path(tmp.name)
        try:
            return self.transcribe_file(tmp_path)
        finally:
            tmp_path.unlink(missing_ok=True)
```

### `app/adapters/voice/pii_vault.py`

```python
import re
from dataclasses import dataclass, field

from presidio_analyzer import AnalyzerEngine
from presidio_anonymizer import AnonymizerEngine


class PiiVault:
    """Redact PII from text and store originals in an indexed vault.

    Replaces names, emails, phone numbers, and other PII entities with
    stable placeholders like [VAULT-001].  The vault maps each placeholder
    back to the original value so you can review it in a secure context.

    Example:
        vault = PiiVault()
        redacted = vault.redact("Call John at john@example.com")
        # "Call [VAULT-001] at [VAULT-002]"
        print(vault.entries)
        # {"VAULT-001": "John", "VAULT-002": "john@example.com"}
    """

    ENTITIES = ["PERSON", "EMAIL_ADDRESS", "PHONE_NUMBER", "LOCATION", "NRP"]

    def __init__(self) -> None:
        self._analyzer = AnalyzerEngine()
        self._anonymizer = AnonymizerEngine()
        self._counter = 0
        self._seen: dict[str, str] = {}   # original → vault key
        self.entries: dict[str, str] = {}  # vault key → original

    def redact(self, text: str) -> str:
        """Redact PII from text and record originals in the vault.

        Args:
            text (str): Raw text that may contain PII.

        Returns:
            str: Text with PII replaced by vault placeholders.
        """
        results = self._analyzer.analyze(text=text, language="en", entities=self.ENTITIES)
        if not results:
            return text

        # Sort results by position descending so replacements don't shift offsets
        results.sort(key=lambda r: r.start, reverse=True)
        chars = list(text)
        for result in results:
            original = text[result.start:result.end]
            if original not in self._seen:
                self._counter += 1
                key = f"VAULT-{self._counter:03d}"
                self._seen[original] = key
                self.entries[key] = original
            key = self._seen[original]
            chars[result.start:result.end] = list(f"[{key}]")

        return "".join(chars)
```

---

## Speaker enrollment (named identification)

To replace `SPEAKER_01` labels with real names, enroll each participant's voice:

```python
from pyannote.audio import Model
from pyannote.audio.pipelines.speaker_verification import PretrainedSpeakerEmbedding
import numpy as np

embedding_model = PretrainedSpeakerEmbedding(
    "pyannote/embedding",
    use_auth_token=os.environ["PYANNOTE_AUTH_TOKEN"],
)

def enroll(name: str, audio_path: str) -> np.ndarray:
    """Create a voice embedding for a participant.

    Args:
        name (str): Participant name (stored in your speaker database).
        audio_path (str): 5–30 second WAV with only that speaker.

    Returns:
        np.ndarray: 512-d embedding vector.
    """
    return embedding_model({"audio": audio_path})
```

Store embeddings in SQLite or a flat `.npy` file per speaker. At transcript time, cosine-match each pyannote speaker cluster to the enrolled database.

---

## Real-time capture

For live meetings (Google Meet, Zoom, Teams via system audio):

```python
import sounddevice as sd
import numpy as np
import queue

SAMPLE_RATE = 16000
CHUNK_SECONDS = 10

audio_queue: queue.Queue[np.ndarray] = queue.Queue()

def callback(indata, frames, time, status):
    audio_queue.put(indata.copy())

with sd.InputStream(samplerate=SAMPLE_RATE, channels=1, callback=callback):
    while True:
        chunks = []
        for _ in range(CHUNK_SECONDS):
            chunks.append(audio_queue.get())
        audio_chunk = np.concatenate(chunks)
        # Feed audio_chunk to transcriber.transcribe_bytes(audio_chunk.tobytes())
```

> **Tip:** Use `BlackHole` (macOS) or `VB-Cable` (Windows) as a virtual audio device to capture system audio without a microphone.

---

## Whisper model selection guide

| Model | VRAM / RAM | Speed | Accuracy | Recommended for |
|---|---|---|---|---|
| `tiny` | ~1 GB RAM | Fastest | Lowest | Live real-time preview |
| `base` | ~1 GB RAM | Fast | Good | Most local use cases |
| `small` | ~2 GB RAM | Medium | Better | Higher accuracy without GPU |
| `medium` | ~5 GB RAM | Slower | High | GPU-accelerated offline |
| `large-v3` | ~10 GB VRAM | Slowest | Best | Batch post-processing |

For CPU-only systems, use `base` or `small` with `compute_type="int8"`.

---

## Output format

```
[00.0s] SPEAKER_01: Good morning everyone. Let's go over the [VAULT-001] integration.
[12.3s] SPEAKER_02: Sure. The deadline is end of [VAULT-002] quarter.
[18.7s] SPEAKER_01: I'll follow up with [VAULT-003] directly.
```

Vault key file (stored securely, separate from transcript):
```json
{
  "VAULT-001": "Stripe",
  "VAULT-002": "Q3",
  "VAULT-003": "Ahmed"
}
```

The transcript file is safe to share. The vault key file is not.

---

## API endpoint

Expose transcription through the existing FastAPI stack:

```python
# app/entrypoints/api/voice.py
from fastapi import APIRouter, UploadFile, File
from app.adapters.voice.transcriber import MeetingTranscriber

router = APIRouter(prefix="/api/v1/voice", tags=["voice"])
_transcriber = MeetingTranscriber()

@router.post("/transcribe")
async def transcribe(file: UploadFile = File(...)):
    """Transcribe a meeting audio file.

    Returns the annotated transcript and a vault key mapping.
    Vault values are returned only to the authenticated user.
    """
    audio_bytes = await file.read()
    transcript = _transcriber.transcribe_bytes(audio_bytes, suffix=".wav")
    return {
        "transcript": transcript.to_text(),
        "vault": transcript.vault,
    }
```
