//! Terminal commands (Task 4.1). The tab root comes from the Rust-owned workspace store; the
//! webview only sends keystrokes and sizes. Output arrives as raw bytes (`ArrayBuffer`) on
//! the channel, and `Exited` as a JSON `{ exited: { code } }` object.

use std::sync::Arc;

use tauri::State;
use tauri::ipc::Channel;

use crate::error::AppError;
use crate::services::persistence::validate_id;
use crate::services::pty::{self, TermSink, TermWire};
use crate::services::workspace::WorkspaceStore;

/// Starts (or restarts) the tab's shell with cwd = the workspace root. `Data` goes out as a
/// raw binary body, `Exited` as JSON `{"exited":{"code":n|null}}`.
#[tauri::command]
pub async fn spawn_terminal(
    store: State<'_, Arc<WorkspaceStore>>,
    tab_id: String,
    cols: u16,
    rows: u16,
    channel: Channel<TermWire>,
) -> Result<(), AppError> {
    validate_id(&tab_id)?;
    let cwd = store.sandbox_for_tab(&tab_id)?.root().to_path_buf();
    let sink: TermSink = Arc::new(move |ev| {
        let _ = channel.send(TermWire(ev));
    });
    pty::global().spawn(&tab_id, &cwd, cols, rows, None, sink)
}

#[tauri::command]
pub async fn write_terminal(tab_id: String, data: String) -> Result<(), AppError> {
    pty::global().write(&tab_id, data.as_bytes())
}

#[tauri::command]
pub async fn resize_terminal(tab_id: String, cols: u16, rows: u16) -> Result<(), AppError> {
    pty::global().resize(&tab_id, cols, rows)
}

#[tauri::command]
pub async fn kill_terminal(tab_id: String) -> Result<(), AppError> {
    pty::global().kill(&tab_id);
    Ok(())
}
