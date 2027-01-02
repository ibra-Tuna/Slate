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
pub mod compaction;
pub mod conversations;
pub mod diagnostics;
pub mod files;
pub mod git;
pub mod maintenance;
pub mod manifest;
pub mod model_catalog;
pub mod ollama;
pub mod providers;
pub mod search;
pub mod secrets;
pub mod telemetry;
pub mod terminal;
pub mod voice;
pub mod workspace;

use std::sync::Arc;

use tauri::State;
use tauri::ipc::Channel;

use crate::error::AppError;
use crate::models::{ChatRequest, OllamaStreamChunk};
use crate::services::agent::env_context::env_context;
use crate::services::model_roles;
use crate::services::ollama_bridge::stream_chat_turn_with;
use crate::services::ollama_meta::CapabilityExt;
use crate::services::workspace::WorkspaceStore;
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
    store: State<'_, Arc<WorkspaceStore>>,
    mut request: ChatRequest,
    channel: Channel<OllamaStreamChunk>,
) -> Result<(), AppError> {
    // Vision role: when an image turn's active local model cannot read images (auto) or a
    // manual vision slot is assigned, route the request to the resolved local vision model.
    // Cloud bypasses role routing and local GPU/placement policy.
    if request.cloud.is_none()
        && request
            .messages
            .iter()
            .any(|m| m.role == "user" && !m.images.is_empty())
    {
        let settings = store.settings();
        let roles = settings.model_roles.clone().unwrap_or_default();
        if let Ok(caps) = state.model_capabilities(&request.model).await {
            let available = model_roles::available_models(&state).await;
            if let Some(target) = model_roles::vision_override_for_chat(
                &roles,
                &request.model,
                &available,
                caps.supports_vision(),
            ) {
                request.model = target;
            }
        }
    }
    if state.has_agent_run(&request.tab_id) {
        return Err(AppError::Busy("this tab already has an agent run".into()));
    }
    // A new user turn takes priority over background auto-compaction for this tab.
    state.cancel(&format!("compact:{}", request.tab_id));
    let run = state.begin(request.tab_id.clone());
    let env = Some(env_context(store.tab_root(&request.tab_id).as_deref()));
    let result = stream_chat_turn_with(&state, &request, false, env, &run, &mut |chunk| {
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
