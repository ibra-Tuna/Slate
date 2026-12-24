//! Local model catalog command: adapter-based read-only scan of `modelRoot` + Ollama models.

use std::sync::Arc;

use tauri::State;

use crate::error::AppError;
use crate::models::ModelCatalog;
use crate::services::model_catalog::build_catalog;
use crate::services::workspace::WorkspaceStore;
use crate::state::AppState;

/// Scan the configured model folder and Ollama store. `verify` hashes files listed in per-model
/// checksum manifests (slow for large ONNX graphs; pass false for quick listing).
#[tauri::command]
pub async fn model_catalog(
    state: State<'_, AppState>,
    store: State<'_, Arc<WorkspaceStore>>,
    verify: Option<bool>,
) -> Result<ModelCatalog, AppError> {
    let root = store.settings().model_root;
    Ok(build_catalog(&state, &root, verify.unwrap_or(false)).await)
}
