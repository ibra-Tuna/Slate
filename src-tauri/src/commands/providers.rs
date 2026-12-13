//! v0.2.0: provider model discovery.
//!
//! The window sends a provider id, its wire kind and its base URL. Rust reads the API key
//! from the OS keychain, allows the endpoint for this call only, and returns model ids.
//! The key never crosses IPC.

use tauri::State;

use crate::error::AppError;
use crate::models::ProviderKind;
use crate::services::provider_catalog;
use crate::state::AppState;

/// Model ids for a saved cloud provider (`GET {base}/models`).
///
/// Failures: `Secret` when no key is stored or the provider rejects it, `Config` when the
/// endpoint has no model list, `PermissionDenied` when a remote base URL is not https.
#[tauri::command]
pub async fn provider_models(
    state: State<'_, AppState>,
    provider: String,
    kind: ProviderKind,
    base_url: String,
) -> Result<Vec<String>, AppError> {
    provider_catalog::models_for(&state, &provider, kind, &base_url).await
}
