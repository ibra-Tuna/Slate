//! Tauri command handlers (roadmap §4.1). Every command:
//! - is a plain `#[tauri::command]` (tauri-specta rc.30 reads Tauri >= 2.13 command metadata;
//!   no `#[specta::specta]`),
//! - returns `Result<T, AppError>`,
//! - is listed in `src/allowlist.rs` (build-time `AppManifest::commands`) and in
//!   `capabilities/main.json`, and registered in `crate::specta_builder()`.
//!
//! Per-domain modules land with their tasks (§3.1): `ollama` (0.3), `workspace` and
//! `conversations` (1.1), `fs` (2.1), `attachments` (2.4), `agent` (3.1), `git` (3.4),
//! `terminal` (4.1), `server` (4.2/4.3), `skills_mcp` (4.4), `voice` (4.7),
//! `diagnostics` (1.1), `secrets` (5.3). Declare each with `pub mod <name>;` here and add its
//! commands to `collect_commands!` in `lib.rs`.

pub mod agent;
pub mod attachments;
pub mod changes;
pub mod conversations;
pub mod diagnostics;
pub mod files;
pub mod git;
pub mod manifest;
pub mod ollama;
pub mod providers;
pub mod search;
pub mod secrets;
pub mod telemetry;
pub mod terminal;
pub mod workspace;

use tauri::State;
use tauri::ipc::Channel;

use crate::error::AppError;
use crate::models::{ChatRequest, OllamaStreamChunk};
use crate::services::ollama_bridge::stream_chat_turn;
use crate::state::AppState;

/// Streams a chat completion from Ollama over `channel` (`POST /api/chat`, NDJSON).
///
/// Frames: `thinkingDelta`, `textDelta`, `toolCallRequest`, then `done` (token metrics) or
/// `error`. Failures (daemon down, model missing, HTTP errors) arrive as an `error` frame and
/// the command resolves; cancellation by `abort_stream` rejects with `StreamAborted`. A new
/// stream for the same tab cancels the previous one.
#[tauri::command]
pub async fn stream_chat(
    state: State<'_, AppState>,
    request: ChatRequest,
    channel: Channel<OllamaStreamChunk>,
) -> Result<(), AppError> {
    let run = state.begin(request.tab_id.clone());
    let result = stream_chat_turn(&state, &request, &run, &mut |chunk| {
        channel.send(chunk).map_err(AppError::from)
    })
    .await;
    state.finish(&request.tab_id, &run);
    result
}

/// Cancels the active stream for `tab_id`, if any. Idempotent.
#[tauri::command]
pub async fn abort_stream(state: State<'_, AppState>, tab_id: String) -> Result<(), AppError> {
    state.cancel(&tab_id);
    Ok(())
}
