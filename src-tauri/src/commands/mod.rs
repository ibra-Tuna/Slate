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

pub mod conversations;
pub mod diagnostics;
pub mod ollama;
pub mod workspace;

use tauri::State;
use tauri::ipc::Channel;

use crate::error::AppError;
use crate::models::{ChatRequest, OllamaStreamChunk};
use crate::state::AppState;

/// Text sent by the Task 0.2 stub so the Channel round trip can be observed end to end.
pub const STREAM_PROBE: &str = "probe";

/// Streams a chat completion over `channel` (Task 1.3 replaces this stub with the Ollama
/// NDJSON bridge). Task 0.2 proof: registers the tab's cancellation token and sends one
/// `TextDelta("probe")`, which proves `Channel<OllamaStreamChunk>` survives the Specta export.
#[tauri::command]
pub async fn stream_chat(
    state: State<'_, AppState>,
    request: ChatRequest,
    channel: Channel<OllamaStreamChunk>,
) -> Result<(), AppError> {
    stream_probe(&state, &request, &channel)
}

fn stream_probe(
    state: &AppState,
    request: &ChatRequest,
    channel: &Channel<OllamaStreamChunk>,
) -> Result<(), AppError> {
    let run = state.begin(request.tab_id.clone());
    let sent = if run.is_cancelled() {
        Ok(())
    } else {
        channel
            .send(OllamaStreamChunk::TextDelta(STREAM_PROBE.into()))
            .map_err(AppError::from)
    };
    state.finish(&request.tab_id, &run);
    sent
}

/// Cancels the active stream for `tab_id`, if any. Idempotent.
#[tauri::command]
pub async fn abort_stream(state: State<'_, AppState>, tab_id: String) -> Result<(), AppError> {
    state.cancel(&tab_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use tauri::ipc::InvokeResponseBody;

    use super::*;

    fn request() -> ChatRequest {
        ChatRequest {
            tab_id: "tab-1".into(),
            conversation_id: "c-1".into(),
            model: "m".into(),
            messages: vec![],
            context_length: 32768,
            think: None,
        }
    }

    #[test]
    fn stream_probe_sends_one_text_delta_over_the_channel() {
        let frames: Arc<Mutex<Vec<String>>> = Arc::default();
        let sink = frames.clone();
        let channel = Channel::<OllamaStreamChunk>::new(move |body| {
            if let InvokeResponseBody::Json(json) = body {
                sink.lock().unwrap().push(json);
            }
            Ok(())
        });
        let state = AppState::default();
        stream_probe(&state, &request(), &channel).unwrap();

        let frames = frames.lock().unwrap();
        assert_eq!(frames.len(), 1);
        let v: serde_json::Value = serde_json::from_str(&frames[0]).unwrap();
        assert_eq!(
            v,
            serde_json::json!({ "type": "textDelta", "data": STREAM_PROBE })
        );
        assert!(
            !state.is_active("tab-1"),
            "finished streams release their token"
        );
    }
}
