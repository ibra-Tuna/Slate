//! `grep_search` command (Task 2.2). The scope path goes through the tab's `Sandbox` before
//! any I/O; a newer search for the same tab cancels the running one.

use std::sync::Arc;

use tauri::State;

use crate::error::AppError;
use crate::services::grep::{GrepOptions, GrepResult, REGISTRY, grep_search as run_grep};
use crate::services::workspace::{Intent, WorkspaceStore};

#[tauri::command]
pub async fn grep_search(
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    pattern: String,
    options: Option<GrepOptions>,
) -> Result<GrepResult, AppError> {
    let opts = options.unwrap_or_default();
    let sb = store.sandbox_for_tab(&tab_id)?;
    let scope = sb.resolve(opts.path.as_deref().unwrap_or(""), Intent::List)?;
    let flag = REGISTRY.begin(&tab_id);
    let f2 = flag.clone();
    let res = tokio::task::spawn_blocking(move || run_grep(&sb, &scope, &pattern, &opts, &f2))
        .await
        .map_err(|e| AppError::Internal(e.to_string()));
    REGISTRY.end(&tab_id, &flag);
    res?
}
