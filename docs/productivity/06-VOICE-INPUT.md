# Voice Input

Local, offline voice input with speaker identification. All audio stays on your machine — nothing is sent to a cloud API.

---

## Stack

| Component | Library | Notes |
|---|---|---|
| Audio capture | `sounddevice` | macOS, Linux, Windows; virtual audio device support |
| Speech-to-text | `faster-whisper` | CTranslate2 backend; 3–4× faster than vanilla Whisper |
| Speaker diarization | `pyannote.audio 3.x` | Segmentation + embedding models |
| Speaker identification | `pyannote.audio` embeddings | Match against enrolled voice profiles |
| VAD (silence detection) | Built into pyannote | Filters non-speech frames automatically |

---

## Dependencies

```bash
uv add faster-whisper pyannote.audio sounddevice numpy

# GPU acceleration (optional but significantly faster for large/medium models)
uv add torch --extra-index-url https://download.pytorch.org/whl/cu121
```

A Hugging Face token is required to download pyannote models. Create one at [huggingface.co/settings/tokens](https://huggingface.co/settings/tokens) and accept the conditions on the model pages:
- [pyannote/speaker-diarization-3.1](https://huggingface.co/pyannote/speaker-diarization-3.1)
- [pyannote/segmentation-3.0](https://huggingface.co/pyannote/segmentation-3.0)
- [pyannote/embedding](https://huggingface.co/pyannote/embedding)

---

## Real-time voice input pipeline

```
Microphone
    │
    ▼ (16 kHz, mono, float32)
sounddevice InputStream
    │  chunks of 0.5 s
    ▼
Ring buffer (3 s rolling window)
    │
    ▼
VAD gate (pyannote)
    │  speech frames only
    ▼
faster-whisper transcribe
    │  text + confidence
    ▼
Speaker identification
    │  match enrolled embeddings
    ▼
Transcript line:  "SPEAKER_01 [You]: Hello, what's the status of..."
```

### `app/adapters/voice/voice_input.py`

```python
import os
import queue
import threading
from dataclasses import dataclass
from typing import Callable

import numpy as np
import sounddevice as sd
from faster_whisper import WhisperModel


SAMPLE_RATE = 16_000
CHUNK_SECONDS = 0.5
CHUNK_FRAMES = int(SAMPLE_RATE * CHUNK_SECONDS)
WINDOW_SECONDS = 3
WINDOW_FRAMES = int(SAMPLE_RATE * WINDOW_SECONDS)


@dataclass
class VoiceInputResult:
    text: str
    speaker: str   # "SPEAKER_01", "You", enrolled name, etc.
    confidence: float


class VoiceInput:
    """Real-time microphone transcription with speaker identification.

    Args:
        whisper_model_size (str): Whisper model size (tiny/base/small/medium).
        device (str): Inference device — "cpu" or "cuda".
        speaker_db (dict[str, np.ndarray] | None): Map of name → voice embedding.
            If None, diarization labels are used as-is (SPEAKER_01 etc.).
        on_result (Callable | None): Callback invoked with each VoiceInputResult.
            Runs on a background thread.
        silence_threshold (float): Minimum RMS amplitude to trigger transcription.
    """

    def __init__(
        self,
        whisper_model_size: str = "base",
        device: str = "cpu",
        speaker_db: dict[str, np.ndarray] | None = None,
        on_result: Callable[[VoiceInputResult], None] | None = None,
        silence_threshold: float = 0.01,
    ) -> None:
        self._asr = WhisperModel(whisper_model_size, device=device, compute_type="int8")
        self._speaker_db = speaker_db or {}
        self._on_result = on_result or (lambda r: print(f"{r.speaker}: {r.text}"))
        self._threshold = silence_threshold
        self._audio_queue: queue.Queue[np.ndarray] = queue.Queue()
        self._stop_event = threading.Event()
        self._buffer = np.zeros((0,), dtype=np.float32)

    def start(self) -> None:
        """Start listening and transcribing from the microphone.

        Blocks until stop() is called from another thread.
        """
        self._stop_event.clear()
        worker = threading.Thread(target=self._process_loop, daemon=True)
        worker.start()

        with sd.InputStream(
            samplerate=SAMPLE_RATE,
            channels=1,
            dtype="float32",
            blocksize=CHUNK_FRAMES,
            callback=self._audio_callback,
        ):
            self._stop_event.wait()

    def stop(self) -> None:
        """Signal the transcription loop to stop."""
        self._stop_event.set()

    def _audio_callback(self, indata: np.ndarray, frames: int, time, status) -> None:
        self._audio_queue.put(indata[:, 0].copy())

    def _process_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                chunk = self._audio_queue.get(timeout=0.1)
            except queue.Empty:
                continue

            self._buffer = np.concatenate([self._buffer, chunk])
            if len(self._buffer) < WINDOW_FRAMES:
                continue

            window = self._buffer[-WINDOW_FRAMES:]
            self._buffer = np.zeros((0,), dtype=np.float32)

            rms = float(np.sqrt(np.mean(window ** 2)))
            if rms < self._threshold:
                continue   # silence — skip

            self._transcribe_window(window)

    def _transcribe_window(self, audio: np.ndarray) -> None:
        segments, info = self._asr.transcribe(
            audio,
            language="en",
            vad_filter=True,
        )
        text = " ".join(s.text for s in segments).strip()
        if not text:
            return

        speaker = self._identify_speaker(audio)
        result = VoiceInputResult(
            text=text,
            speaker=speaker,
            confidence=float(info.language_probability),
        )
        self._on_result(result)

    def _identify_speaker(self, audio: np.ndarray) -> str:
        """Match audio to the nearest enrolled speaker embedding.

        Args:
            audio (np.ndarray): Raw float32 audio at 16 kHz.

        Returns:
            str: Enrolled speaker name, or "SPEAKER_UNKNOWN".
        """
        if not self._speaker_db:
            return "SPEAKER_UNKNOWN"

        try:
            from pyannote.audio import Model
            from pyannote.audio.pipelines.speaker_verification import (
                PretrainedSpeakerEmbedding,
            )

            model = PretrainedSpeakerEmbedding(
                "pyannote/embedding",
                use_auth_token=os.environ.get("PYANNOTE_AUTH_TOKEN"),
            )
            query_emb = model({"waveform": audio.reshape(1, -1), "sample_rate": SAMPLE_RATE})
            best_name, best_score = "SPEAKER_UNKNOWN", -1.0
            for name, ref_emb in self._speaker_db.items():
                score = float(np.dot(query_emb, ref_emb) / (
                    np.linalg.norm(query_emb) * np.linalg.norm(ref_emb) + 1e-9
                ))
                if score > best_score:
                    best_score = score
                    best_name = name
            return best_name if best_score > 0.5 else "SPEAKER_UNKNOWN"
        except Exception:
            return "SPEAKER_UNKNOWN"
```

---

## Speaker enrollment

Enroll known speakers by recording 10–30 seconds of their voice:

```python
# app/adapters/voice/enroll.py
import os
import numpy as np
from pathlib import Path
from pyannote.audio.pipelines.speaker_verification import PretrainedSpeakerEmbedding

ENROLLMENT_DIR = Path("~/.config/cdd-desk/speakers").expanduser()
ENROLLMENT_DIR.mkdir(parents=True, exist_ok=True)

model = PretrainedSpeakerEmbedding(
    "pyannote/embedding",
    use_auth_token=os.environ["PYANNOTE_AUTH_TOKEN"],
)


def enroll_speaker(name: str, audio_path: str) -> None:
    """Enroll a speaker by computing their voice embedding and saving it.

    Args:
        name (str): Speaker name (used as the enrollment key).
        audio_path (str): Path to a WAV file with 10–30 s of clean speech.

    The embedding is saved to ~/.config/cdd-desk/speakers/<name>.npy.
    """
    embedding = model({"audio": audio_path})
    np.save(ENROLLMENT_DIR / f"{name}.npy", embedding)
    print(f"Enrolled: {name}")


def load_speaker_db() -> dict[str, np.ndarray]:
    """Load all enrolled speaker embeddings.

    Returns:
        dict[str, np.ndarray]: Map of speaker name → embedding vector.
    """
    db = {}
    for path in ENROLLMENT_DIR.glob("*.npy"):
        db[path.stem] = np.load(path)
    return db
```

Enroll yourself so voice input labels your own speech as "You":

```bash
# Record 20 s of your voice:
rec -r 16000 -c 1 me.wav trim 0 20

# Enroll:
uv run python -c "
from app.adapters.voice.enroll import enroll_speaker
enroll_speaker('You', 'me.wav')
"
```

---

## Launching voice input

```python
from app.adapters.voice.enroll import load_speaker_db
from app.adapters.voice.voice_input import VoiceInput

speaker_db = load_speaker_db()

def handle(result):
    print(f"[{result.speaker}] {result.text}")

voice = VoiceInput(
    whisper_model_size="base",
    device="cpu",
    speaker_db=speaker_db,
    on_result=handle,
)

try:
    voice.start()   # blocks; press Ctrl+C to stop
except KeyboardInterrupt:
    voice.stop()
```

---

## System audio capture (for meetings)

To transcribe a Google Meet or Zoom call, capture system audio instead of the microphone.

**macOS — BlackHole**

1. Install [BlackHole 2ch](https://existential.audio/blackhole/).
2. Create a "Multi-Output Device" in Audio MIDI Setup that includes BlackHole + your speakers.
3. Set your system output to the Multi-Output Device.
4. In your video call app, select BlackHole as the microphone input.

Then tell `sounddevice` to use the BlackHole device:

```python
import sounddevice as sd
print(sd.query_devices())          # find BlackHole device index
sd.default.device = (blackhole_index, blackhole_index)
```

**Linux — PulseAudio monitor**

```bash
# Find the monitor source for your default output
pactl list sources | grep monitor

# Use that source in sounddevice via device name
sd.default.device = "alsa_output.pci-0000_00_1f.3.analog-stereo.monitor"
```

**Windows — VB-Audio Cable**

Install [VB-CABLE Virtual Audio Device](https://vb-audio.com/Cable/). Set CABLE Output as your recording device and CABLE Input as the system playback device.

---

## FastAPI endpoint

Expose voice transcription as an HTTP endpoint for use from the frontend or a voice button:

```python
# app/entrypoints/api/voice.py
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from app.adapters.voice.voice_input import VoiceInput, VoiceInputResult
from app.adapters.voice.enroll import load_speaker_db
import json

router = APIRouter(prefix="/api/v1/voice", tags=["voice"])


@router.websocket("/stream")
async def voice_stream(websocket: WebSocket):
    """Stream real-time transcription results over WebSocket.

    The client sends raw PCM audio frames (16 kHz, mono, float32 little-endian)
    and receives JSON objects: {"speaker": "You", "text": "...", "confidence": 0.98}
    """
    await websocket.accept()
    speaker_db = load_speaker_db()

    async def send_result(result: VoiceInputResult):
        await websocket.send_text(json.dumps({
            "speaker": result.speaker,
            "text": result.text,
            "confidence": result.confidence,
        }))

    voice = VoiceInput(speaker_db=speaker_db, on_result=send_result)
    try:
        voice.start()
    except WebSocketDisconnect:
        voice.stop()
```

---

## Performance guide

| Hardware | Recommended model | Latency (3 s window) |
|---|---|---|
| Apple M-series | `small` with MPS backend | ~1 s |
| NVIDIA GPU (8+ GB VRAM) | `medium` or `large-v3` | ~0.5 s |
| CPU only (8 cores) | `base` with `int8` | ~2–3 s |
| CPU only (4 cores or less) | `tiny` with `int8` | ~1–2 s |

For production, use `faster-whisper` with `compute_type="int8_float16"` on NVIDIA, or `"int8"` on CPU. Both are significantly faster than the original OpenAI Whisper package.
