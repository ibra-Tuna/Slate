//! Ollama metadata commands (Task 0.3, roadmap §4.1). Thin wrappers over
//! `services::ollama_meta::OllamaMeta`; all HTTP goes through `HttpEgress`.

use tauri::State;
use tauri::ipc::Channel;

use crate::error::AppError;
use crate::models::{ModelCapabilities, ModelSummary, PullProgress, RunningModel};
use crate::state::AppState;

/// Whether the Ollama daemon answers (`GET /api/version`, 2 s timeout). Never spawns:
/// starting a local daemon happens once at app start (`OllamaDaemon::ensure_running`).
#[tauri::command]
pub async fn health_check(state: State<'_, AppState>) -> Result<bool, AppError> {
    Ok(state.ollama.health_check().await)
}

/// Daemon version string (`GET /api/version`).
#[tauri::command]
pub async fn ollama_version(state: State<'_, AppState>) -> Result<String, AppError> {
    state.ollama.version().await
}

/// Checks the daemon version string (`GET /api/version`) against the minimum Slate supports
/// (DRILL-1). Returns the version when supported; otherwise a `Config` error naming the
/// installed and required versions for the UI banner.
#[tauri::command]
pub async fn ollama_version_check(state: State<'_, AppState>) -> Result<String, AppError> {
    state.ollama.check_version().await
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
    state.model_capabilities(&model).await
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

/// Launch warm-up: waits for the local Ollama daemon, loads and warms every installed local
/// model and the saved local STT/TTS engines. Returns the labels that warmed; individual model
/// failures are logged so the boot gate still clears. Single-flight: concurrent or repeated
/// invocations await the same run and receive the cached result instead of racing.
#[tauri::command]
pub async fn warm_models(
    state: State<'_, AppState>,
    store: State<'_, std::sync::Arc<crate::services::workspace::WorkspaceStore>>,
) -> Result<Vec<String>, AppError> {
    let mut slot = state.warmup.lock().await;
    if let Some(done) = slot.as_ref() {
        return Ok(done.clone());
    }
    let settings = store.settings();
    let result = crate::services::boot_warmup::warm_all(&state, &settings).await;
    if !result.is_empty() {
        *slot = Some(result.clone());
    }
    Ok(result)
}

/// Unloads every running Ollama model and returns their names (the "Free GPU memory" action).
#[tauri::command]
pub async fn free_gpu_memory(state: State<'_, AppState>) -> Result<Vec<String>, AppError> {
    // Refuse to unload in-use models while a chat reply or agent run is active.
    if state.has_active_turns() {
        return Err(AppError::Config(
            "Stop the active reply or agent run before freeing GPU memory.".into(),
        ));
    }
    // An explicit user request frees everything idle, including cached voice engines.
    state.voice.evict_idle_engines();
    let running = state.ollama.list_running_models().await?;
    let mut freed = Vec::new();
    let mut errors = Vec::new();
    for model in running {
        match state.ollama.unload_model(&model.name).await {
            Ok(()) => freed.push(model.name),
            Err(e) => errors.push(format!("{}: {}", model.name, e.message())),
        }
    }
    if !errors.is_empty() {
        return Err(AppError::Internal(format!(
            "Unloaded [{}]; failed to unload [{}]",
            freed.join(", "),
            errors.join("; ")
        )));
    }
    Ok(freed)
}

/// Downloads `model` (`POST /api/pull`), sending a `PullProgress` per NDJSON line over
/// `channel`. Resolves after `status: "success"`. A failure also arrives as a frame with
/// `error` set; `cancel_pull` rejects with `StreamAborted`. One pull per model: a second call
/// cancels the first.
#[tauri::command]
pub async fn pull_model(
    state: State<'_, AppState>,
    model: String,
    channel: Channel<PullProgress>,
) -> Result<(), AppError> {
    let key = pull_key(&model);
    let run = state.begin(key.clone());
    let result = state
        .ollama
        .pull_model(&model, &run, &mut |p| {
            channel.send(p).map_err(AppError::from)
        })
        .await;
    state.finish(&key, &run);
    state.clear_model_cache();
    result
}

/// Cancels the running pull of `model`. Idempotent; returns whether one was running.
#[tauri::command]
pub async fn cancel_pull(state: State<'_, AppState>, model: String) -> Result<bool, AppError> {
    Ok(state.cancel(&pull_key(&model)))
}

/// Deletes an installed model (`DELETE /api/delete`).
#[tauri::command]
pub async fn delete_model(state: State<'_, AppState>, model: String) -> Result<(), AppError> {
    state.ollama.delete_model(&model).await?;
    state.clear_model_cache();
    Ok(())
}

fn pull_key(model: &str) -> String {
    format!("pull:{}", model.trim())
}
