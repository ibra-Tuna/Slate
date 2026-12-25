//! Conversation commands (Task 1.1): one JSON file per conversation under
//! `$APPLOCALDATA/conversations/<id>.json`. Ids are 1–128 chars of `[A-Za-z0-9_-]`.

use std::sync::Arc;

use tauri::State;

use crate::error::AppError;
use crate::models::{Conversation, ConversationSummary, MessageBlock};
use crate::services::snapshots::SnapshotStore;
use crate::services::workspace::WorkspaceStore;
use crate::state::AppState;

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

/// Deletes a conversation and (DATA-1) its attachment files not used by another chat plus its
/// snapshot change records and unreferenced file copies (SEC-17: in-flight saves for the id are
/// ignored after this).
#[tauri::command]
pub async fn conversation_delete(
    state: State<'_, AppState>,
    store: State<'_, Arc<WorkspaceStore>>,
    snaps: State<'_, Arc<SnapshotStore>>,
    id: String,
) -> Result<(), AppError> {
    let p = store.persistence().clone();
    // Load first (best effort) to learn which attachments this chat used.
    let conv = p.load_conversation(&id).ok();
    let p_del = p.clone();
    let id_del = id.clone();
    tauri::async_runtime::spawn_blocking(move || p_del.delete_conversation(&id_del))
        .await
        .map_err(|e| AppError::Internal(format!("conversation_delete: {e}")))??;

    let mut att_ids: Vec<String> = Vec::new();
    if let Some(c) = &conv {
        for m in &c.messages {
            att_ids.extend(m.attachment_ids.iter().cloned());
            for b in &m.blocks {
                if let MessageBlock::ImageAttachment { attachment_id, .. } = b {
                    att_ids.push(attachment_id.clone());
                }
            }
        }
    }
    att_ids.sort();
    att_ids.dedup();
    if let Some(att_store) = state.attachments() {
        for att_id in att_ids {
            let p_check = p.clone();
            let att_c = att_id.clone();
            let id_c = id.clone();
            let used_elsewhere = tokio::task::spawn_blocking(move || {
                p_check.other_conversation_uses_attachment(&att_c, &id_c)
            })
            .await
            .unwrap_or(true);
            if !used_elsewhere {
                let _ = att_store.remove(&att_id);
            }
        }
    }
    let snaps = snaps.inner().clone();
    let id_snaps = id.clone();
    let _ = tokio::task::spawn_blocking(move || snaps.purge_conversation(&id_snaps)).await;
    Ok(())
}
