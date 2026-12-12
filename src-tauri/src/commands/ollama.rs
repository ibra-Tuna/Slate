//! Ollama metadata commands (Task 0.3, roadmap §4.1). Thin wrappers over
//! `services::ollama_meta::OllamaMeta`; all HTTP goes through `HttpEgress`.

use tauri::State;

use crate::error::AppError;
use crate::models::{ModelCapabilities, ModelSummary, RunningModel};
use crate::state::AppState;

/// Whether the Ollama daemon answers (`GET /api/version`, 2 s timeout). Never spawns:
/// starting a local daemon happens once at app start (`OllamaDaemon::ensure_running`).
#[tauri::command]
pub async fn health_check(state: State<'_, AppState>) -> Result<bool, AppError> {
    Ok(state.ollama.health_check().await)
}

/// Installed models (`GET /api/tags`).
#[tauri::command]
pub async fn list_models(state: State<'_, AppState>) -> Result<Vec<ModelSummary>, AppError> {
    state.ollama.list_models().await
}

/// Capabilities, thinking values and max context of one model (`POST /api/show`).
#[tauri::command]
pub async fn show_model(
    state: State<'_, AppState>,
    model: String,
) -> Result<ModelCapabilities, AppError> {
    state.ollama.show_model(&model).await
}

/// Loaded models with VRAM residency (`GET /api/ps`).
#[tauri::command]
pub async fn list_running_models(
    state: State<'_, AppState>,
) -> Result<Vec<RunningModel>, AppError> {
    state.ollama.list_running_models().await
}

/// Unloads `model` from memory (`POST /api/generate` with `keep_alive: 0`).
#[tauri::command]
pub async fn unload_model(state: State<'_, AppState>, model: String) -> Result<(), AppError> {
    state.ollama.unload_model(&model).await
}
