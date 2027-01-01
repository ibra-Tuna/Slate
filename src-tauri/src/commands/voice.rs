//! Voice commands (Session 7): local device discovery, session lifecycle, TTS speak, mode.
//!
//! Session events travel on one `Channel<VoiceEvent>` per session:
//! `state` (`idle | listening | thinking | talking`), `audioLevel` (24 normalized values at
//! ~30 Hz), `transcriptionDelta` (full current partial, replace), `transcriptFinal`,
//! `speechAudioChunk` (24 kHz mono PCM16 base64, ≤ 32 KB payload) and `error`.
//! No cloud engine is reachable; STT/TTS run from local `modelRoot` ONNX models through Rust
//! `ort` (DirectML) without Python or CLI subprocesses.

use std::sync::Arc;

use tauri::State;
use tauri::ipc::Channel;

use crate::error::AppError;
use crate::models::{VoiceDevice, VoiceEvent, VoiceMode, VoiceOption, VoiceSessionRequest};
use crate::services::voice::{
    EventSink, VoiceConfig, VoiceService, discover_voices, list_input_devices, list_output_devices,
    resolve_model_root,
};
use crate::services::workspace::WorkspaceStore;
use crate::state::AppState;

/// Capture devices available on the host (default device first). Empty when no audio stack is
/// present; never an error for a missing microphone.
#[tauri::command]
pub async fn voice_list_input_devices() -> Result<Vec<VoiceDevice>, AppError> {
    Ok(list_input_devices())
}

/// Playback devices available on the host (default device first).
#[tauri::command]
pub async fn voice_list_output_devices() -> Result<Vec<VoiceDevice>, AppError> {
    Ok(list_output_devices())
}

/// Local Chatterbox ONNX models discovered under `<modelRoot>/tts` (catalog ids `tts-<folder>`).
#[tauri::command]
pub async fn voice_list_voices(
    store: State<'_, Arc<WorkspaceStore>>,
    engine: Option<String>,
) -> Result<Vec<VoiceOption>, AppError> {
    let settings = store.settings();
    let root = resolve_model_root(&settings.model_root);
    Ok(discover_voices(root.as_deref(), engine.as_deref()))
}

fn start_session(
    service: &VoiceService,
    store: &WorkspaceStore,
    request: VoiceSessionRequest,
    channel: Channel<VoiceEvent>,
) -> Result<String, AppError> {
    let settings = store.settings();
    let root = resolve_model_root(&settings.model_root);
    let config = VoiceConfig::from_parts(&request, &settings.voice, root);
    let sink: EventSink = Arc::new(move |event| {
        let _ = channel.send(event);
    });
    service.start(config, sink)
}

/// Starting a voice session loads ONNX graphs and opens audio devices (blocking work), so the
/// async command moves it off the async workers to keep the app and cancellation responsive.
async fn start_session_blocking(
    service: Arc<VoiceService>,
    store: Arc<WorkspaceStore>,
    request: VoiceSessionRequest,
    channel: Channel<VoiceEvent>,
) -> Result<String, AppError> {
    tokio::task::spawn_blocking(move || start_session(&service, &store, request, channel))
        .await
        .map_err(|e| AppError::Internal(format!("voice_start task failed: {e}")))?
}

/// Start a local voice session: cpal microphone capture → VAD → local Parakeet Ultra ONNX STT
/// (+ local Chatterbox ONNX TTS when `voice_speak` is called). Returns the session id used by the other commands;
/// the returned channel receives `VoiceEvent`s until `voice_stop`.
#[tauri::command]
pub async fn voice_start(
    state: State<'_, AppState>,
    store: State<'_, Arc<WorkspaceStore>>,
    request: VoiceSessionRequest,
    channel: Channel<VoiceEvent>,
) -> Result<String, AppError> {
    start_session_blocking(state.voice.clone(), store.inner().clone(), request, channel).await
}

/// End a voice session: stops capture, cancels TTS, clears playback, emits final `idle` state.
/// With `finish: true`, the unfinished phrase is transcribed and its `transcriptFinal` event is
/// emitted before the session ends. Idempotent for unknown ids.
#[tauri::command]
pub async fn voice_stop(
    state: State<'_, AppState>,
    session_id: String,
    finish: Option<bool>,
) -> Result<(), AppError> {
    // Keep the local STT/TTS engines cached between voice sessions so reopening voice mode is
    // immediate. Balanced/Low release idle engines before the next local chat turn (and the
    // manual Free GPU memory action always evicts them) so Ollama still gets the VRAM.
    state
        .voice
        .stop_with_policy(&session_id, finish.unwrap_or(false), false)
        .await
}

/// Barge-in/cancel: stop current TTS generation + queued playback and discard the current
/// partial VAD segment. The session stays open and returns to `listening`.
#[tauri::command]
pub async fn voice_cancel(state: State<'_, AppState>, session_id: String) -> Result<(), AppError> {
    state.voice.cancel(&session_id).await
}

/// Queue text for local TTS on a live session. Streams `speechAudioChunk` events (24 kHz mono
/// PCM16, `isLast` on the final frame) and plays through cpal when an output device exists.
/// Cancels any speech already in progress. The command returns once queued.
#[tauri::command]
pub async fn voice_speak(
    state: State<'_, AppState>,
    session_id: String,
    text: String,
    voice_id: Option<String>,
) -> Result<(), AppError> {
    state.voice.speak(&session_id, text, voice_id).await
}

/// Change the session listening mode (`handsFree | pushToTalk | muted`). Emits an updated
/// `state` event (`muted` → `idle`, otherwise `listening`).
#[tauri::command]
pub async fn voice_set_mode(
    state: State<'_, AppState>,
    session_id: String,
    mode: VoiceMode,
) -> Result<(), AppError> {
    state.voice.set_mode(&session_id, mode).await
}

/// Update microphone gain (`0.0..=4.0`) on a live session; takes effect on the next captured
/// buffer (CODE-42).
#[tauri::command]
pub async fn voice_set_gain(
    state: State<'_, AppState>,
    session_id: String,
    gain: f32,
) -> Result<(), AppError> {
    state.voice.set_gain(&session_id, gain).await
}

/// Contract alias for [`voice_start`] (Session 0's `start_voice_session` shape).
#[tauri::command]
pub async fn start_voice_session(
    state: State<'_, AppState>,
    store: State<'_, Arc<WorkspaceStore>>,
    request: VoiceSessionRequest,
    channel: Channel<VoiceEvent>,
) -> Result<String, AppError> {
    start_session_blocking(state.voice.clone(), store.inner().clone(), request, channel).await
}

/// Contract alias for [`voice_stop`].
#[tauri::command]
pub async fn stop_voice_session(
    state: State<'_, AppState>,
    session_id: String,
    finish: Option<bool>,
) -> Result<(), AppError> {
    state
        .voice
        .stop_with_policy(&session_id, finish.unwrap_or(false), false)
        .await
}

/// Contract alias for [`voice_cancel`] (barge-in).
#[tauri::command]
pub async fn voice_interrupt(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), AppError> {
    state.voice.cancel(&session_id).await
}
