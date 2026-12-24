//! Provider catalog + cloud model discovery.
//!
//! The window sends cloud provider metadata (never keys). Rust reads API keys from the OS
//! keychain, allows each endpoint on a per-call copy of the egress, and returns either a flat
//! id list (`provider_models`, kept for Settings "Fetch models") or the normalized catalog
//! (`provider_catalog`, local Ollama + cloud in one shape).

use tauri::State;

use crate::error::AppError;
use crate::models::{CloudProviderInput, ProviderCatalog, ProviderKind};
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

/// Normalized catalog of local Ollama models plus configured cloud providers.
///
/// Per-provider discovery failures are reported in each provider's `error` and in
/// `diagnostics`; the call itself only fails on internal errors.
#[tauri::command]
pub async fn provider_catalog(
    state: State<'_, AppState>,
    providers: Vec<CloudProviderInput>,
) -> Result<ProviderCatalog, AppError> {
    provider_catalog::catalog_for(&state, &providers).await
}
