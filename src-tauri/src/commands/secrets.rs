//! Task 5.3: the only keychain IPC surface.
//!
//! No command returns the raw secret. `secret_set` stores (an empty value deletes),
//! `secret_status` reports `{ stored, hint }` with the last four characters, and
//! `secret_delete` is idempotent. Keychain calls block, so they run on the blocking pool.

use tauri::State;

use crate::error::AppError;
use crate::models::SecretStatus;
use crate::state::AppState;

async fn blocking<T, F>(f: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, AppError> + Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| AppError::Internal(format!("secret task failed: {e}")))?
}

/// Saves the API key for `provider` in the OS keychain, bound to `base_url`'s host (SEC-18);
/// an empty `secret` deletes it.
#[tauri::command]
pub async fn secret_set(
    state: State<'_, AppState>,
    provider: String,
    secret: String,
    base_url: String,
) -> Result<(), AppError> {
    let secrets = state.secrets.clone();
    blocking(move || secrets.set_for_host(&provider, &secret, &base_url)).await
}

/// `{ stored, hint }` for `provider`; `hint` is the last four characters, never the key.
/// With `base_url`, a key saved for another host reports `stored: false` (SEC-18).
#[tauri::command]
pub async fn secret_status(
    state: State<'_, AppState>,
    provider: String,
    base_url: Option<String>,
) -> Result<SecretStatus, AppError> {
    let secrets = state.secrets.clone();
    blocking(move || match base_url {
        Some(url) => secrets.status_for_host(&provider, &url),
        None => secrets.status(&provider),
    })
    .await
}

/// Deletes the key for `provider`. Idempotent.
#[tauri::command]
pub async fn secret_delete(state: State<'_, AppState>, provider: String) -> Result<(), AppError> {
    let secrets = state.secrets.clone();
    blocking(move || secrets.delete(&provider)).await
}
