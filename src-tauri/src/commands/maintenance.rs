//! v0.5.1 support commands (SURV-4, SURV-5): open the data folder, back up everything and
//! restore from a backup; checked update check (never auto-installs).

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::error::AppError;
use crate::models::{BackupReport, RestoreReport, UpdateInfo};
use crate::services::workspace::WorkspaceStore;

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Opens the local data folder in the OS file manager and returns its path (SURV-4).
#[tauri::command]
pub async fn open_data_folder(store: State<'_, Arc<WorkspaceStore>>) -> Result<String, AppError> {
    let dir = store.persistence().data_dir().to_path_buf();
    std::fs::create_dir_all(&dir)?;
    tauri_plugin_opener::open_path(&dir, None::<&str>)
        .map_err(|e| AppError::Io(format!("could not open {}: {e}", dir.display())))?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Writes a zip with settings, tabs, drafts, conversations and attachments to `dest_path`
/// (never API keys; SURV-4).
#[tauri::command]
pub async fn backup_data(
    store: State<'_, Arc<WorkspaceStore>>,
    dest_path: String,
) -> Result<BackupReport, AppError> {
    let dest = PathBuf::from(dest_path.trim());
    if dest.as_os_str().is_empty() {
        return Err(AppError::Config("no backup file path was chosen".into()));
    }
    let persistence = store.persistence().clone();
    blocking(move || crate::services::backup::backup(&persistence, &dest)).await
}

/// Restores a backup zip: validates names/sizes, moves the current data aside, then unpacks
/// (SURV-4). A restart is needed to load the restored data.
#[tauri::command]
pub async fn restore_backup(
    store: State<'_, Arc<WorkspaceStore>>,
    archive_path: String,
) -> Result<RestoreReport, AppError> {
    let archive = PathBuf::from(archive_path.trim());
    if archive.as_os_str().is_empty() {
        return Err(AppError::Config("no backup file was chosen".into()));
    }
    let persistence = store.persistence().clone();
    blocking(move || crate::services::backup::restore(&persistence, &archive)).await
}

/// Restarts Slate after a backup restore so the Rust workspace reloads the restored data from
/// disk. The webview freezes persistence first so old in-memory state cannot be flushed back.
#[tauri::command]
pub fn restart_app(app: AppHandle) -> Result<(), AppError> {
    app.restart()
}

/// Asks GitHub for the latest release version (SURV-5). Only called on user request; nothing is
/// downloaded or installed automatically.
#[tauri::command]
pub async fn check_for_update() -> Result<UpdateInfo, AppError> {
    crate::services::update::check_for_update().await
}

/// Queues a WebView2 cache/profile reset for the next launch. User data and workspaces are
/// never touched.
#[tauri::command]
pub async fn reset_webview_cache(store: State<'_, Arc<WorkspaceStore>>) -> Result<(), AppError> {
    store.persistence().request_webview_cache_reset()
}
