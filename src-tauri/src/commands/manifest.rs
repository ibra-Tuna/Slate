//! `verify_model_manifest`: re-checks the local model folder against its `MANIFEST.json`.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::State;

use crate::error::AppError;
use crate::models::ManifestFileStatus;
use crate::services::model_manifest;
use crate::services::workspace::WorkspaceStore;

/// The real default model folder for this user, not an example path (CODE-86).
#[tauri::command]
pub fn default_model_root() -> Option<String> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(
        PathBuf::from(home)
            .join("Documents")
            .join("Slate-Models")
            .join("models")
            .to_string_lossy()
            .into_owned(),
    )
}

/// Stream-hashes every file listed in `MANIFEST.json` (model root, or its parent) and reports
/// `ok | mismatch | missing | unlisted` per file. `model_root` defaults to
/// `settings.modelRoot`, then `SLATE_MODEL_ROOT`.
/// Paths that leave the root are reported as `missing` and never opened.
#[tauri::command]
pub async fn verify_model_manifest(
    store: State<'_, Arc<WorkspaceStore>>,
    model_root: Option<String>,
) -> Result<Vec<ManifestFileStatus>, AppError> {
    let configured = model_root
        .filter(|r| !r.trim().is_empty())
        .unwrap_or_else(|| store.settings().model_root);
    let root = crate::services::voice::resolve_model_root(&configured)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or(configured);
    if root.trim().is_empty() {
        return Err(AppError::Config("no models folder is set".into()));
    }
    let root = PathBuf::from(root);
    tauri::async_runtime::spawn_blocking(move || model_manifest::verify_manifest(&root))
        .await
        .map_err(|e| AppError::Internal(format!("verify_model_manifest: {e}")))?
}
