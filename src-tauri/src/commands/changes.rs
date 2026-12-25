//! Change review commands (Task 2.3, D-6): list what the agent changed and revert it per file,
//! per hunk or per conversation. Writes by the agent itself are not commands (they go through
//! `SnapshotStore::apply_write` / `apply_edit` inside Rust-owned agent runs). Every revert is
//! re-checked against the tab's `Sandbox`.

use std::sync::Arc;

use tauri::State;

use crate::error::AppError;
use crate::models::{FileChangeRecord, PruneSnapshotsResult};
use crate::services::snapshots::SnapshotStore;
use crate::services::workspace::WorkspaceStore;

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Open (not fully reverted) changes of a tab, oldest first; `conversation_id` narrows it.
#[tauri::command]
pub async fn list_changes(
    snaps: State<'_, Arc<SnapshotStore>>,
    tab_id: String,
    conversation_id: Option<String>,
) -> Result<Vec<FileChangeRecord>, AppError> {
    let snaps = snaps.inner().clone();
    blocking(move || snaps.list_changes(&tab_id, conversation_id.as_deref())).await
}

/// Restores the file to its pre-edit state (deletes it if the agent created it). `Conflict`
/// if the file changed since the edit.
#[tauri::command]
pub async fn revert_file(
    snaps: State<'_, Arc<SnapshotStore>>,
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    change_id: String,
) -> Result<(), AppError> {
    let snaps = snaps.inner().clone();
    let sb = store.sandbox_for_tab(&tab_id)?;
    blocking(move || snaps.revert_file(&sb, &tab_id, &change_id)).await
}

/// Reverts one hunk of a change. `Conflict` (nothing written) if its lines changed since.
#[tauri::command]
pub async fn revert_hunk(
    snaps: State<'_, Arc<SnapshotStore>>,
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    change_id: String,
    hunk_index: u32,
) -> Result<(), AppError> {
    let snaps = snaps.inner().clone();
    let sb = store.sandbox_for_tab(&tab_id)?;
    blocking(move || snaps.revert_hunk(&sb, &tab_id, &change_id, hunk_index as usize)).await
}

/// Reverts every open change of the conversation, newest first.
#[tauri::command]
pub async fn revert_session(
    snaps: State<'_, Arc<SnapshotStore>>,
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    conversation_id: String,
) -> Result<(), AppError> {
    let snaps = snaps.inner().clone();
    let sb = store.sandbox_for_tab(&tab_id)?;
    blocking(move || snaps.revert_session(&sb, &tab_id, &conversation_id)).await
}

/// Deletes snapshot copies that no open change uses once they are older than `max_age_days`
/// (default 30) (CODE-28).
#[tauri::command]
pub async fn prune_old_snapshots(
    snaps: State<'_, Arc<SnapshotStore>>,
    max_age_days: Option<u32>,
) -> Result<PruneSnapshotsResult, AppError> {
    let snaps = snaps.inner().clone();
    let days = max_age_days.unwrap_or(30);
    blocking(move || snaps.prune_old_snapshots(days)).await
}
