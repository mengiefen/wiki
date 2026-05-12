//! Live stream endpoints (VAD + per-utterance Whisper transcription).
//!
//! # Protocol
//! ```text
//! POST /stream/start  body: StreamConfig JSON
//!     → 200 { "token": "<uuid>" }
//!
//! WS   /stream/{token}
//!     client → server : binary frames of little-endian f32 PCM (mono, 16 kHz)
//!     server → client : JSON text frames (StreamEvent)
//!         { "type": "recording"   }                      — VAD detected speech
//!         { "type": "transcribing" }                     — Whisper running
//!         { "type": "utterance",  ... ApiUtterance }     — result ready
//!         { "type": "done", "utterances": [...] }        — stream finished
//!         { "type": "error", "message": "..." }          — non-fatal error
//!
//! POST /stream/{token}/stop
//!     → 200 { "utterances": [...] }                      — final results
//! ```
//!
//! # Architecture
//! Each WebSocket connection spawns a dedicated OS thread (via `spawn_blocking`)
//! that owns the VAD (`VoiceActivityDetector` is `!Send`).  The async WS handler
//! communicates with it through two channels:
//!
//! - `std::sync::mpsc` (sync)   : async handler → blocking thread   (PCM chunks)
//! - `tokio::sync::mpsc` (async): blocking thread → async handler   (utterances)

use std::sync::Arc;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        FromRequest, Path, Request, State,
    },
    response::IntoResponse,
    Json,
};
use serde_json::json;
use tokio::sync::mpsc as async_mpsc;
use uuid::Uuid;

use voime::{
    session_store,
    speaker_store::SpeakerStore,
    transcribe::{TranscribeRequest, Transcriber},
};

use crate::{
    audio::le_bytes_to_f32,
    error::AppError,
    state::{AppState, LiveSessionHandle},
    types::{ApiUtterance, StreamConfig, StreamEvent},
};

// ── POST /stream/start ────────────────────────────────────────────────────────

pub async fn start_stream(
    State(state): State<Arc<AppState>>,
    Json(config): Json<StreamConfig>,
) -> Result<impl IntoResponse, AppError> {
    // Validate model is in pool before allocating a token.
    let model = config
        .resolve_model(state.model_pool.default_model())
        .map_err(AppError::bad_request)?;
    state
        .model_pool
        .get(Some(model))
        .ok_or_else(|| AppError::bad_request(format!("model '{model:?}' not loaded in pool")))?;

    let token = Uuid::new_v4();
    state
        .live_sessions
        .insert(token, LiveSessionHandle::new(config));

    Ok(Json(json!({ "token": token })))
}

// ── WS /stream/{token} ────────────────────────────────────────────────────────

/// Token check happens BEFORE the WebSocket upgrade so the handler can return
/// a proper HTTP 404 for unknown tokens.  Taking `Request` directly and calling
/// `WebSocketUpgrade::from_request` manually is the axum-idiomatic way to do
/// this because placing `WebSocketUpgrade` in the extractor list causes axum to
/// reject non-upgradable connections (426) before the handler body runs.
pub async fn ws_stream(
    State(state): State<Arc<AppState>>,
    Path(token): Path<Uuid>,
    req: Request,
) -> impl IntoResponse {
    if !state.live_sessions.contains_key(&token) {
        return AppError::not_found(format!("stream token '{token}' not found")).into_response();
    }
    match WebSocketUpgrade::from_request(req, &()).await {
        Ok(ws) => ws.on_upgrade(move |socket| handle_stream_ws(socket, state, token)).into_response(),
        Err(rej) => rej.into_response(),
    }
}

async fn handle_stream_ws(mut socket: WebSocket, state: Arc<AppState>, token: Uuid) {
    // Take ownership of handle; remove from map so stop-endpoint knows it's active.
    let Some((_, handle)) = state.live_sessions.remove(&token) else {
        let _ = socket
            .send(Message::Text(event_json(&StreamEvent::Error {
                message: "session not found".into(),
            }).into()))
            .await;
        return;
    };

    let config   = handle.config.clone();
    let utt_buf  = Arc::clone(&handle.utterances);
    let stop_sig = Arc::clone(&handle.stop);
    let done_sig = Arc::clone(&handle.finished);

    // Resolve transcriber (validated at /start, so unwrap is safe).
    let model = config
        .resolve_model(state.model_pool.default_model())
        .unwrap();
    let transcriber = state.model_pool.get(Some(model)).unwrap();

    // Channel: async WS handler → blocking VAD+Whisper thread.
    let (pcm_tx, pcm_rx) = std::sync::mpsc::sync_channel::<Vec<f32>>(32);
    // Channel: blocking thread → async WS handler (utterances + events).
    let (evt_tx, mut evt_rx) = async_mpsc::unbounded_channel::<StreamEvent>();

    let vad_model_path = state.voice_config.silero_vad_path();
    let silence_ms     = config.silence_ms();
    let max_secs       = config.max_secs();
    let utt_buf_thread = Arc::clone(&utt_buf);
    let embedding_path = state.embedding_model_path.clone();
    let speaker_store  = Arc::clone(&state.speaker_store);
    let id_threshold   = state.voice_config.diarize.id_threshold;

    // Spawn the blocking VAD+Whisper thread.
    std::thread::spawn(move || {
        vad_whisper_thread(
            pcm_rx,
            evt_tx,
            transcriber,
            vad_model_path,
            silence_ms,
            max_secs,
            utt_buf_thread,
            embedding_path,
            speaker_store,
            id_threshold,
        );
    });

    // Session persistence: open a new session row for this stream.
    let db_path   = state.db_path.clone();
    let model_str = format!("{model:?}").to_lowercase();
    let session_store = tokio::task::spawn_blocking(move || {
        session_store::open_at(&db_path, &model_str, "stream", false)
    })
    .await
    .ok()
    .and_then(|r| r.ok());

    // Main async loop: fan-in WS frames + utterance events + stop signal.
    loop {
        tokio::select! {
            biased;

            // Stop signal from POST /stream/{token}/stop
            _ = stop_sig.notified() => {
                drop(pcm_tx);
                break;
            }

            // Utterance event from blocking thread
            Some(evt) = evt_rx.recv() => {
                // Persist utterance to SQLite if we have a session.
                if let (StreamEvent::Utterance(ref u), Some(ref ss)) = (&evt, &session_store) {
                    let _ = ss.insert_utterance(
                        &u.raw_text,
                        u.polished_text.as_deref(),
                        u.speaker.as_deref(),
                        u.translation_text.as_deref(),
                        u.start_ms,
                        u.end_ms,
                        u.confidence,
                    );
                }
                let json = event_json(&evt);
                if socket.send(Message::Text(json.into())).await.is_err() {
                    break;
                }
            }

            // Incoming WS message from client
            msg = socket.recv() => {
                match msg {
                    Some(Ok(Message::Binary(bytes))) => {
                        let samples = le_bytes_to_f32(&bytes);
                        if !samples.is_empty() {
                            let _ = pcm_tx.send(samples); // drop if thread gone
                        }
                    }
                    // Text frame: check for {"type":"stop"} from client side.
                    Some(Ok(Message::Text(t))) => {
                        if t.contains(r#""stop""#) {
                            drop(pcm_tx);
                            break;
                        }
                    }
                    // Client closed connection or error.
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => {
                        drop(pcm_tx);
                        break;
                    }
                    _ => {}
                }
            }
        }
    }

    // Drain any remaining events from the thread.
    evt_rx.close();
    while let Some(evt) = evt_rx.recv().await {
        if let StreamEvent::Utterance(ref u) = evt {
            if let Some(ref ss) = session_store {
                let _ = ss.insert_utterance(
                    &u.raw_text,
                    u.polished_text.as_deref(),
                    u.speaker.as_deref(),
                    u.translation_text.as_deref(),
                    u.start_ms,
                    u.end_ms,
                    u.confidence,
                );
            }
        }
        let _ = socket.send(Message::Text(event_json(&evt).into())).await;
    }

    // Send final Done event.
    let final_utts = utt_buf.lock().await.clone();
    let done = StreamEvent::Done { utterances: final_utts.clone() };
    let _ = socket.send(Message::Text(event_json(&done).into())).await;
    let _ = socket.send(Message::Close(None)).await;

    // Put results back so stop endpoint can still read them.
    let result_handle = LiveSessionHandle::new(config);
    *result_handle.utterances.lock().await = final_utts;
    state.live_sessions.insert(token, result_handle);

    done_sig.notify_one();
}

// ── POST /stream/{token}/stop ─────────────────────────────────────────────────

pub async fn stop_stream(
    State(state): State<Arc<AppState>>,
    Path(token): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let handle = state
        .live_sessions
        .get(&token)
        .ok_or_else(|| AppError::not_found(format!("stream token '{token}' not found")))?;

    let stop     = Arc::clone(&handle.stop);
    let finished = Arc::clone(&handle.finished);
    let utt_buf  = Arc::clone(&handle.utterances);
    drop(handle); // release the dashmap read lock

    // Signal WS task to stop and wait for it (with timeout).
    stop.notify_one();
    tokio::time::timeout(std::time::Duration::from_secs(10), finished.notified())
        .await
        .ok(); // timeout is acceptable — we'll return whatever is in the buffer

    let utterances = utt_buf.lock().await.clone();
    state.live_sessions.remove(&token);

    Ok(Json(json!({ "utterances": utterances })))
}

// ── Blocking VAD + Whisper thread ─────────────────────────────────────────────

/// Runs in a dedicated OS thread because `VoiceActivityDetector` is `!Send`.
fn vad_whisper_thread(
    pcm_rx:         std::sync::mpsc::Receiver<Vec<f32>>,
    evt_tx:         async_mpsc::UnboundedSender<StreamEvent>,
    transcriber:    Arc<dyn Transcriber>,
    vad_model_path: std::path::PathBuf,
    silence_ms:     u64,
    max_secs:       u64,
    utt_buf:        Arc<tokio::sync::Mutex<Vec<ApiUtterance>>>,
    embedding_path: Option<std::path::PathBuf>,
    speaker_store:  Arc<tokio::sync::Mutex<SpeakerStore>>,
    id_threshold:   f32,
) {
    use sherpa_rs::silero_vad::{SileroVad, SileroVadConfig};
    use voime::embedding::{EmbeddingExtractor, SherpaEmbeddingExtractor};

    // Initialise Silero VAD.
    let vad_cfg = SileroVadConfig {
        model:                vad_model_path.to_str().unwrap_or_default().to_string(),
        threshold:            0.5,
        min_silence_duration: silence_ms as f32 / 1000.0,
        min_speech_duration:  0.1,
        window_size:          512,
        max_speech_duration:  max_secs as f32,
        sample_rate:          16_000,
        num_threads:          Some(1),
        provider:             None,
        debug:                false,
    };

    let mut vad = match SileroVad::new(vad_cfg, 30.0) {
        Ok(v) => v,
        Err(e) => {
            let _ = evt_tx.send(StreamEvent::Error {
                message: format!("failed to initialise VAD: {e}"),
            });
            return;
        }
    };

    // Optionally initialise speaker embedding extractor (local to this thread).
    let mut extractor: Option<Box<dyn EmbeddingExtractor>> =
        embedding_path.as_ref().and_then(|path| {
            match SherpaEmbeddingExtractor::new(path) {
                Ok(e)  => Some(Box::new(e) as Box<dyn EmbeddingExtractor>),
                Err(e) => {
                    eprintln!("[stream] failed to load embedding model: {e}");
                    None
                }
            }
        });

    /// Identify speaker from `samples` using the thread-local extractor + shared store.
    fn identify_speaker(
        samples:      &[f32],
        extractor:    &mut Option<Box<dyn EmbeddingExtractor>>,
        store_mutex:  &Arc<tokio::sync::Mutex<SpeakerStore>>,
        threshold:    f32,
    ) -> Option<String> {
        let ext = extractor.as_mut()?;
        let embedding = ext.extract(samples, 16_000).ok()?;
        let store = store_mutex.blocking_lock();
        store.identify(&embedding, threshold).ok().flatten()
    }

    // Feed PCM chunks until the channel closes.
    for chunk in pcm_rx {
        vad.accept_waveform(chunk);

        while vad.is_speech() {
            let _ = evt_tx.send(StreamEvent::Recording);

            let seg = vad.front();
            let samples: Vec<f32> = seg.samples;
            let start_ms = (seg.start.max(0) as u64 * 1000) / 16_000;            vad.pop();

            let _ = evt_tx.send(StreamEvent::Transcribing);

            // Identify speaker from this VAD segment.
            let speaker = identify_speaker(&samples, &mut extractor, &speaker_store, id_threshold);

            let req = TranscribeRequest::from_pcm(samples, 16_000);
            match transcriber.transcribe(&req) {
                Ok(resp) => {
                    for raw_seg in resp.segments {
                        let text = raw_seg.text.trim().to_string();
                        if text.is_empty() { continue; }
                        let utt = ApiUtterance {
                            raw_text:         text,
                            polished_text:    None,
                            speaker:          speaker.clone(),
                            translation_text: None,
                            start_ms:         start_ms + raw_seg.start_ms,
                            end_ms:           start_ms + raw_seg.end_ms,
                            confidence:       raw_seg.confidence,
                        };
                        // Store in shared buffer — use blocking_lock to guarantee the push.
                        utt_buf.blocking_lock().push(utt.clone());
                        let _ = evt_tx.send(StreamEvent::Utterance(utt));
                    }
                }
                Err(e) => {
                    let _ = evt_tx.send(StreamEvent::Error { message: e.to_string() });
                }
            }
        }
    }

    // Flush any remaining VAD buffer when the channel closes.
    vad.flush();
    while vad.is_speech() {
        let seg = vad.front();
        let samples = seg.samples;
        let start_ms = (seg.start.max(0) as u64 * 1000) / 16_000;
        vad.pop();

        let speaker = identify_speaker(&samples, &mut extractor, &speaker_store, id_threshold);

        let _ = evt_tx.send(StreamEvent::Transcribing);
        let req = TranscribeRequest::from_pcm(samples, 16_000);
        if let Ok(resp) = transcriber.transcribe(&req) {
            for raw_seg in resp.segments {
                let text = raw_seg.text.trim().to_string();
                if text.is_empty() { continue; }
                let utt = ApiUtterance {
                    raw_text:         text,
                    polished_text:    None,
                    speaker:          speaker.clone(),
                    translation_text: None,
                    start_ms:         start_ms + raw_seg.start_ms,
                    end_ms:           start_ms + raw_seg.end_ms,
                    confidence:       raw_seg.confidence,
                };
                utt_buf.blocking_lock().push(utt.clone());
                let _ = evt_tx.send(StreamEvent::Utterance(utt));
            }
        }
    }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

fn event_json(evt: &StreamEvent) -> String {
    serde_json::to_string(evt).unwrap_or_else(|_| r#"{"type":"error","message":"serialisation failed"}"#.into())
}
