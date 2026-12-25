//! File tree, reader and watcher commands (Task 2.1). Every path goes through the tab's
//! `Sandbox` (Task 2.0) before any I/O.

use std::sync::Arc;

use tauri::State;
use tauri::ipc::Channel;

use crate::error::AppError;
use crate::models::{DirectoryListing, FileRead};
use crate::services::file_watcher::{self, FsChange};
use crate::services::workspace::{Intent, WorkspaceStore, list_directory, read_text_file};

/// Lists one directory of the tab's workspace (`path` relative to the root, `""` = root).
/// `depth` defaults to 1: sub-folders come back with `children: null` and are loaded lazily.
#[tauri::command]
pub async fn read_directory(
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    path: String,
    depth: Option<u32>,
) -> Result<DirectoryListing, AppError> {
    let sb = store.sandbox_for_tab(&tab_id)?;
    let dir = sb.resolve(&path, Intent::List)?;
    tokio::task::spawn_blocking(move || list_directory(&sb, &dir, depth.unwrap_or(1)))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Reads a text file (2 MB cap, `truncated` flag, `binary` flag). Lines are 1-based, inclusive.
#[tauri::command]
pub async fn read_file(
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    path: String,
    start_line: Option<u32>,
    end_line: Option<u32>,
) -> Result<FileRead, AppError> {
    let sb = store.sandbox_for_tab(&tab_id)?;
    let file = sb.resolve(&path, Intent::Read)?;
    tokio::task::spawn_blocking(move || read_text_file(&sb, &file, start_line, end_line))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Starts the debounced (150 ms) watcher for the tab's folder; batches arrive on `channel`.
/// A second call for the same tab replaces the first.
#[tauri::command]
pub async fn watch_workspace(
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    channel: Channel<Vec<FsChange>>,
) -> Result<(), AppError> {
    let sb = store.sandbox_for_tab(&tab_id)?;
    // SPEED-5: watch() may scan a large folder; keep it off the async runtime thread.
    let root = sb.root().to_path_buf();
    let tab = tab_id.clone();
    tokio::task::spawn_blocking(move || {
        file_watcher::watch(
            &tab,
            &root,
            Arc::new(move |batch| {
                let _ = channel.send(batch);
            }),
        )
    })
    .await
    .map_err(|e| AppError::Internal(format!("watch_workspace: {e}")))?
}

/// Stops the tab's watcher. Idempotent.
#[tauri::command]
pub async fn unwatch_workspace(tab_id: String) -> Result<(), AppError> {
    file_watcher::unwatch(&tab_id);
    Ok(())
}
