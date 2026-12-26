//! Workspace commands (Task 1.1, roadmap §4.1): load/save the workspace, settings, tabs.

use std::sync::Arc;

use tauri::{Manager, State};

use crate::error::AppError;
use crate::models::{AppSettings, ProjectTabState, WorkspaceSnapshot};
use crate::services::http_egress::HttpEgress;
use crate::services::workspace::WorkspaceStore;
use crate::state::AppState;

/// Settings, tabs, drafts, every conversation summary and pending notices (corrupt-file
/// recovery, migrations, read-only mode). Later notices arrive as `APP_NOTICE` events.
#[tauri::command]
pub async fn load_workspace(
    store: State<'_, Arc<WorkspaceStore>>,
) -> Result<WorkspaceSnapshot, AppError> {
    // SPEED-7: snapshot() may read changed conversations; keep it off the async runtime thread.
    let store = store.inner().clone();
    tokio::task::spawn_blocking(move || store.snapshot())
        .await
        .map_err(|e| AppError::Internal(format!("load_workspace: {e}")))
}

/// Persists tabs and drafts. Rooted tabs keep their Rust-side `workspaceRoot`/worktree fields
/// (roots come only from `open_workspace_tab`); tabs unknown to Rust are saved root-less.
/// `settings` and `conversations` in the snapshot are ignored (`update_settings`,
/// `conversation_save`). Fails with `Migration` when the workspace is read-only.
#[tauri::command]
pub async fn save_workspace(
    store: State<'_, Arc<WorkspaceStore>>,
    snapshot: WorkspaceSnapshot,
) -> Result<(), AppError> {
    store.save(&snapshot)?;
    Ok(())
}

/// Signals that the pre-close flush finished (CODE-64). `lib.rs` waits for this dedicated
/// signal instead of the first `save_workspace` call, so a conversation save still in flight
/// cannot be cut short by closing.
#[tauri::command]
pub async fn flush_done(store: State<'_, Arc<WorkspaceStore>>) -> Result<(), AppError> {
    store.notify_saved();
    Ok(())
}

/// Current settings (same value as `load_workspace().settings`).
#[tauri::command]
pub async fn get_settings(store: State<'_, Arc<WorkspaceStore>>) -> Result<AppSettings, AppError> {
    Ok(store.settings())
}

/// Validates and persists settings, then applies the Ollama URL. A non-loopback URL without
/// `allowRemoteOllama` fails with `PermissionDenied` and nothing is saved.
#[tauri::command]
pub async fn update_settings(
    state: State<'_, AppState>,
    store: State<'_, Arc<WorkspaceStore>>,
    settings: AppSettings,
) -> Result<(), AppError> {
    apply_settings(&state, &store, &settings).map(|_| ())
}

pub fn apply_settings(
    state: &AppState,
    store: &WorkspaceStore,
    settings: &AppSettings,
) -> Result<AppSettings, AppError> {
    let egress = HttpEgress::from_settings(settings)?;
    let previous = store.settings();
    let saved = store.update_settings(settings)?;
    state.set_keep_alive(&saved.keep_alive);
    state.set_auto_fit_context(saved.auto_fit_context);
    state.set_memory_profile(&saved.memory_profile);
    if previous.ollama_base_url != saved.ollama_base_url
        || previous.allow_remote_ollama != saved.allow_remote_ollama
    {
        state.ollama.reconfigure(egress);
        state.clear_model_cache();
    }
    Ok(saved)
}

/// Opens an existing folder (absolute path, e.g. from the folder dialog) as a project tab.
/// Returns the existing tab when that folder is already open.
#[tauri::command]
pub async fn open_workspace_tab(
    store: State<'_, Arc<WorkspaceStore>>,
    path: String,
) -> Result<ProjectTabState, AppError> {
    store.open_tab(&path)
}

/// User profile folder (used by the "Use my user folder" workspace action).
#[tauri::command]
pub fn home_folder() -> Result<String, AppError> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or_else(|| AppError::Config("could not find the user folder".into()))?;
    let path = std::path::PathBuf::from(home);
    let root = crate::services::workspace::canonical_workspace_root(&path)?;
    Ok(root.to_string_lossy().into_owned())
}

/// Renderer boot heartbeat: `painted`, `ready` or `error`. Shows the hidden window on the
/// first painted frame, records readiness in the startup marker and logs renderer failures.
#[tauri::command]
pub async fn app_boot_event(
    app: tauri::AppHandle,
    store: State<'_, Arc<WorkspaceStore>>,
    stage: String,
    detail: String,
) -> Result<(), AppError> {
    let window = app.get_webview_window("main");
    match stage.as_str() {
        "painted" => {
            log::info!("boot: overlay painted");
            if let Some(w) = window {
                let _ = w.show();
                let _ = w.set_focus();
            }
        }
        "ready" => {
            log::info!("boot: frontend ready");
            if let Some(w) = window {
                let _ = w.show();
                let _ = w.set_focus();
            }
            // Marker I/O is best-effort: a read-only profile or AV lock must not keep the
            // window hidden or block focus.
            if let Err(e) = store.persistence().mark_startup_ready() {
                log::warn!("could not mark startup ready: {}", e.message());
            }
        }
        "error" => {
            let detail: String = detail
                .replace('\0', "")
                .chars()
                .take(4000)
                .collect::<String>();
            log::error!("boot: renderer error: {detail}");
            store.persistence().mark_startup_failed();
            if let Some(w) = window {
                let _ = w.show();
            }
        }
        other => log::warn!("boot: unknown stage {other}"),
    }
    Ok(())
}

/// Moves a broken tab to a folder it was relocated to, keeping its id and history (CODE-18).
#[tauri::command]
pub async fn relocate_workspace_tab(
    store: State<'_, Arc<WorkspaceStore>>,
    old_tab_id: String,
    path: String,
) -> Result<ProjectTabState, AppError> {
    store.relocate_tab(&old_tab_id, &path)
}

/// Closes a tab: aborts its chat stream, forgets its root and draft. Conversations stay.
#[tauri::command]
pub async fn close_tab(
    state: State<'_, AppState>,
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
) -> Result<(), AppError> {
    crate::services::pty::global().kill(&tab_id);
    state.cancel(&tab_id);
    state.abort_agent_run_for_tab(&tab_id);
    store.close_tab(&tab_id)
}
