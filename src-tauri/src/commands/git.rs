//! Git commands (Tasks 3.4 / 3.5): status, anchored checkpoints and undoable restore.
//! The tab root comes from the Rust-owned workspace store, never from the webview.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::State;

use crate::error::AppError;
use crate::models::{CheckpointRecord, GitStatus};
use crate::services::git::GitService;
use crate::services::workspace::WorkspaceStore;

fn root_of(store: &WorkspaceStore, tab_id: &str) -> Result<PathBuf, AppError> {
    Ok(store.sandbox_for_tab(tab_id)?.root().to_path_buf())
}

/// `isRepo=false` (not an error) for folders outside Git, so the UI can disable Git features.
#[tauri::command]
pub async fn git_status(
    git: State<'_, Arc<GitService>>,
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
) -> Result<GitStatus, AppError> {
    git.status(&root_of(&store, &tab_id)?).await
}

/// Saves the working tree (tracked + untracked, not ignored) under
/// `refs/slate/checkpoints/<tabId>/<n>` without touching the real index or branch. An
/// identical tree returns the previous record. Non-git folders use a shadow repo in app data.
#[tauri::command]
pub async fn create_checkpoint(
    git: State<'_, Arc<GitService>>,
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    label: String,
) -> Result<CheckpointRecord, AppError> {
    git.create_checkpoint(&root_of(&store, &tab_id)?, &tab_id, &label)
        .await
}

/// Newest first.
#[tauri::command]
pub async fn list_checkpoints(
    git: State<'_, Arc<GitService>>,
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
) -> Result<Vec<CheckpointRecord>, AppError> {
    git.list_checkpoints(&root_of(&store, &tab_id)?, &tab_id)
        .await
}

/// Takes a pre-restore safety checkpoint, then moves the working tree to `checkpoint_id`.
/// Returns the **safety checkpoint** (restore it to undo; `isPreRestore: true`).
#[tauri::command]
pub async fn restore_checkpoint(
    git: State<'_, Arc<GitService>>,
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    checkpoint_id: String,
) -> Result<CheckpointRecord, AppError> {
    git.restore_checkpoint(&root_of(&store, &tab_id)?, &tab_id, &checkpoint_id)
        .await
}
