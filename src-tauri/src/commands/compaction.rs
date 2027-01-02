//! Context compaction commands. `compact_conversation` summarizes older messages with the
//! selected local model into a persisted summary while the webview keeps the full history;
//! `cancel_compaction` cancels an in-flight summary user action.

use tauri::State;

use crate::error::AppError;
use crate::models::{CompactionRequest, CompactionResult};
use crate::services::compaction::run_compaction;
use crate::state::AppState;

/// Summarizes older messages of a conversation for the model request window. Does not modify
/// persisted conversation data: the webview stores the returned summary/cutoff when it accepts
/// the result. Cancellable with `cancel_compaction(tabId)`.
#[tauri::command]
pub async fn compact_conversation(
    state: State<'_, AppState>,
    request: CompactionRequest,
) -> Result<CompactionResult, AppError> {
    let key = format!("compact:{}", request.tab_id);
    let run = state.begin(key.clone());
    let result = run_compaction(&state, request, &run).await;
    state.finish(&key, &run);
    result
}

/// Cancels an in-flight compaction for `tab_id`, if any. Idempotent.
#[tauri::command]
pub async fn cancel_compaction(state: State<'_, AppState>, tab_id: String) -> Result<(), AppError> {
    state.cancel(&format!("compact:{tab_id}"));
    Ok(())
}
