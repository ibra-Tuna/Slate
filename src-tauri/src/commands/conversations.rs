//! Conversation commands (Task 1.1): one JSON file per conversation under
//! `$APPLOCALDATA/conversations/<id>.json`. Ids are 1–128 chars of `[A-Za-z0-9_-]`.

use std::sync::Arc;

use tauri::State;

use crate::error::AppError;
use crate::models::{Conversation, ConversationSummary};
use crate::services::workspace::WorkspaceStore;

/// Summaries for `tab_id`: pinned first, then most recently updated.
#[tauri::command]
pub async fn conversation_list(
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
) -> Result<Vec<ConversationSummary>, AppError> {
    Ok(store.persistence().list_conversations(Some(&tab_id)))
}

/// Loads a conversation. An unreadable file is moved aside (`Io` error + `APP_NOTICE`).
#[tauri::command]
pub async fn conversation_load(
    store: State<'_, Arc<WorkspaceStore>>,
    id: String,
) -> Result<Conversation, AppError> {
    let p = store.persistence().clone();
    tauri::async_runtime::spawn_blocking(move || p.load_conversation(&id))
        .await
        .map_err(|e| AppError::Internal(format!("conversation_load: {e}")))?
}

/// Atomically writes a conversation (`schemaVersion` is stamped by Rust).
#[tauri::command]
pub async fn conversation_save(
    store: State<'_, Arc<WorkspaceStore>>,
    conversation: Conversation,
) -> Result<(), AppError> {
    let p = store.persistence().clone();
    tauri::async_runtime::spawn_blocking(move || p.save_conversation(&conversation))
        .await
        .map_err(|e| AppError::Internal(format!("conversation_save: {e}")))?
}

/// Deletes a conversation. Idempotent.
#[tauri::command]
pub async fn conversation_delete(
    store: State<'_, Arc<WorkspaceStore>>,
    id: String,
) -> Result<(), AppError> {
    store.persistence().delete_conversation(&id)
}
