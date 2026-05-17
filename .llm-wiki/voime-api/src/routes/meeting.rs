//! Meeting-mode endpoints — record everything, transcribe as one batch at the end.
//!
//! # Protocol
//! ```text
//! POST /meeting/start   body: StreamConfig JSON
//!     → 200 { "token": "<uuid>" }
//!
//! WS   /meeting/{token}
//!     client → server : binary frames of little-endian f32 PCM (mono, 16 kHz)
//!     server → client : { "type": "recording" }  (periodic heartbeat)
//!                       { "type": "done", "utterances": [...] }  on close
//!
//! POST /meeting/{token}/stop
//!     → 200 { "utterances": [...] }
//! ```
//!
//! Meeting mode differs from stream mode in that:
//! - No per-utterance VAD/Whisper during recording — all audio is buffered.
//! - On stop/close the full buffer is transcribed as one request (or chunked
//!   by `max_secs` to stay within Whisper's 30 s context window).

use std::sync::Arc;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, State,
    },
    response::IntoResponse,
    Json,
};
use serde_json::json;
use uuid::Uuid;

use voime::{
    offline_diarize::{merge_with_transcript, OfflineDiarizer},
    session_store,
    transcribe::TranscribeRequest,
    types::VoiceSegment,
};

use crate::{
    audio::le_bytes_to_f32,
    error::AppError,
    state::{AppState, LiveSessionHandle},
    types::{ApiUtterance, StreamConfig, StreamEvent},
};

// ── POST /meeting/start ───────────────────────────────────────────────────────

pub async fn start_meeting(
    State(state): State<Arc<AppState>>,
    Json(config): Json<StreamConfig>,
) -> Result<impl IntoResponse, AppError> {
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

// ── WS /meeting/{token} ───────────────────────────────────────────────────────

pub async fn ws_meeting(
    State(state): State<Arc<AppState>>,
    Path(token): Path<Uuid>,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, AppError> {
    if !state.live_sessions.contains_key(&token) {
        return Err(AppError::not_found(format!(
            "meeting token '{token}' not found"
        )));
    }
    Ok(ws.on_upgrade(move |socket| handle_meeting_ws(socket, state, token)))
}

async fn handle_meeting_ws(mut socket: WebSocket, state: Arc<AppState>, token: Uuid) {
    let Some((_, handle)) = state.live_sessions.remove(&token) else {
        let _ = socket
            .send(Message::Text(
                r#"{"type":"error","message":"session not found"}"#.into(),
            ))
            .await;
        return;
    };

    let config = handle.config.clone();
    let utt_buf = Arc::clone(&handle.utterances);
    let stop_sig = Arc::clone(&handle.stop);
    let done_sig = Arc::clone(&handle.finished);

    let model = config
        .resolve_model(state.model_pool.default_model())
        .unwrap();
    let transcriber = state.model_pool.get(Some(model)).unwrap();
    let max_secs = config.max_secs();

    // Accumulate all PCM in memory.
    let mut pcm_buffer: Vec<f32> = Vec::new();

    loop {
        tokio::select! {
            biased;
            _ = stop_sig.notified() => { break; }
            msg = socket.recv() => {
                match msg {
                    Some(Ok(Message::Binary(bytes))) => {
                        pcm_buffer.extend(le_bytes_to_f32(&bytes));
                        // Heartbeat every ~5 s of accumulated audio.
                        if pcm_buffer.len() % (16_000 * 5) < 1024 {
                            let _ = socket
                                .send(Message::Text(r#"{"type":"recording"}"#.into()))
                                .await;
                        }
                    }
                    Some(Ok(Message::Text(t))) if t.contains(r#""stop""#) => break,
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }

    // Transcribe the full buffer in chunks of `max_secs` seconds.
    let chunk_samples = (max_secs * 16_000) as usize;
    let mut utterances: Vec<ApiUtterance> = Vec::new();
    let mut offset_ms: u64 = 0;

    let transcriber_clone = Arc::clone(&transcriber);
    let chunks: Vec<Vec<f32>> = pcm_buffer
        .chunks(chunk_samples.max(1))
        .map(|c| c.to_vec())
        .collect();

    let results = tokio::task::spawn_blocking(move || {
        chunks
            .into_iter()
            .map(|chunk| {
                let req = TranscribeRequest::from_pcm(chunk, 16_000);
                transcriber_clone.transcribe(&req)
            })
            .collect::<Vec<_>>()
    })
    .await;

    if let Ok(results) = results {
        for result in results {
            match result {
                Ok(resp) => {
                    for seg in resp.segments {
                        let text = seg.text.trim().to_string();
                        if !text.is_empty() {
                            utterances.push(ApiUtterance {
                                raw_text: text,
                                polished_text: None,
                                speaker: None,
                                translation_text: None,
                                start_ms: offset_ms + seg.start_ms,
                                end_ms: offset_ms + seg.end_ms,
                                confidence: seg.confidence,
                            });
                        }
                    }
                }
                Err(e) => {
                    let _ = socket
                        .send(Message::Text(
                            format!(
                                r#"{{"type":"error","message":{}}}"#,
                                serde_json::to_string(&e.to_string()).unwrap_or_default()
                            )
                            .into(),
                        ))
                        .await;
                }
            }
            offset_ms += max_secs * 1000;
        }
    }

    // Post-hoc diarization — stamp speaker labels by time overlap.
    if !utterances.is_empty() {
        if let Some((seg_path, emb_path)) = state
            .segmentation_model_path
            .as_ref()
            .zip(state.batch_embedding_model_path.as_ref())
            .map(|(s, e)| (s.clone(), e.clone()))
        {
            let num_speakers = state.voice_config.diarize.num_speakers;
            let cluster_threshold = state.voice_config.diarize.cluster_threshold;
            let full_audio = pcm_buffer.clone();
            let voice_segs: Vec<VoiceSegment> = utterances
                .iter()
                .map(|u| VoiceSegment {
                    text: u.raw_text.clone(),
                    start_ms: u.start_ms,
                    end_ms: u.end_ms,
                    speaker: None,
                    confidence: u.confidence,
                })
                .collect();

            let labeled =
                tokio::task::spawn_blocking(move || -> anyhow::Result<Vec<VoiceSegment>> {
                    let mut d = OfflineDiarizer::new(
                        &seg_path,
                        &emb_path,
                        num_speakers,
                        cluster_threshold,
                    )?;
                    let diarize_segs = d.process(full_audio)?;
                    Ok(merge_with_transcript(&voice_segs, &diarize_segs))
                })
                .await
                .ok()
                .and_then(|r| r.ok());

            if let Some(labeled) = labeled {
                for (u, s) in utterances.iter_mut().zip(labeled.iter()) {
                    u.speaker = s.speaker.clone();
                }
            }
        }
    }

    // Persist to session store.
    let db_path = state.db_path.clone();
    let model_str = format!("{model:?}").to_lowercase();
    let utts_clone = utterances.clone();
    tokio::task::spawn_blocking(move || -> anyhow::Result<()> {
        let ss = session_store::open_at(&db_path, &model_str, "meeting", false)?;
        for u in &utts_clone {
            ss.insert_utterance(
                &u.raw_text,
                u.polished_text.as_deref(),
                u.speaker.as_deref(),
                u.translation_text.as_deref(),
                u.start_ms,
                u.end_ms,
                u.confidence,
            )?;
        }
        Ok(())
    })
    .await
    .ok();

    // Store results so stop endpoint can still read them.
    *utt_buf.lock().await = utterances.clone();

    let done_evt = StreamEvent::Done { utterances };
    let done_json = serde_json::to_string(&done_evt)
        .unwrap_or_else(|_| r#"{"type":"done","utterances":[]}"#.into());
    let _ = socket.send(Message::Text(done_json.into())).await;
    let _ = socket.send(Message::Close(None)).await;

    // Re-insert so stop endpoint can retrieve results.
    let result_handle = LiveSessionHandle::new(config);
    *result_handle.utterances.lock().await = utt_buf.lock().await.clone();
    state.live_sessions.insert(token, result_handle);

    done_sig.notify_one();
}

// ── POST /meeting/{token}/stop ─────────────────────────────────────────────────

pub async fn stop_meeting(
    State(state): State<Arc<AppState>>,
    Path(token): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let handle = state
        .live_sessions
        .get(&token)
        .ok_or_else(|| AppError::not_found(format!("meeting token '{token}' not found")))?;

    let stop = Arc::clone(&handle.stop);
    let finished = Arc::clone(&handle.finished);
    let utt_buf = Arc::clone(&handle.utterances);
    drop(handle);

    stop.notify_one();
    tokio::time::timeout(std::time::Duration::from_secs(120), finished.notified())
        .await
        .ok(); // batch transcription may take a while

    let utterances = utt_buf.lock().await.clone();
    state.live_sessions.remove(&token);

    Ok(Json(json!({ "utterances": utterances })))
}
