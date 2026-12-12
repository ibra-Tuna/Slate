//! Attachment commands (Task 2.4). Bytes live in `$APPLOCALDATA/attachments/`; the webview only
//! ever sees ids and metadata.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::State;
use tauri::ipc::{InvokeBody, Request};

use crate::error::AppError;
use crate::models::AttachmentMeta;
use crate::services::attachments::AttachmentStore;
use crate::state::AppState;

fn store(state: &AppState) -> Result<Arc<AttachmentStore>, AppError> {
    state
        .attachments()
        .ok_or_else(|| AppError::Internal("attachment store is not ready".into()))
}

/// Copies the file at the absolute `path` (open dialog, drop) into the store.
/// Refuses files over 50 MB, images over 20 MB, and content that is not an image, PDF or text.
#[tauri::command]
pub async fn add_attachment(
    state: State<'_, AppState>,
    path: String,
) -> Result<AttachmentMeta, AppError> {
    let store = store(&state)?;
    tauri::async_runtime::spawn_blocking(move || store.add_from_path(&PathBuf::from(path)))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Stores raw bytes (paste, drag from the browser). Call with the raw `invoke`: body = the
/// bytes (`Uint8Array`/`ArrayBuffer`), headers `fileName` (percent-encoded) and `mimeType`
/// (advisory; the type is sniffed).
#[tauri::command]
pub async fn attachment_put(
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<AttachmentMeta, AppError> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::Config(
            "attachment_put needs a raw byte body".into(),
        ));
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(|v| percent_decode(v))
    };
    let file_name = header("fileName").unwrap_or_else(|| "attachment".into());
    let mime = header("mimeType");
    store(&state)?.put(&file_name, mime.as_deref(), bytes)
}

/// Deletes an attachment file. Idempotent.
#[tauri::command]
pub async fn remove_attachment(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    store(&state)?.remove(&id)
}

/// Absolute path of an attachment, for `convertFileSrc` (thumbnails; asset scope is
/// `$APPLOCALDATA/attachments/**`).
#[tauri::command]
pub async fn attachment_url(state: State<'_, AppState>, id: String) -> Result<String, AppError> {
    let path = store(&state)?.path_of(&id)?;
    Ok(path.to_string_lossy().into_owned())
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16)
        {
            out.push(v);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}
