//! Launch model warm-up: loads every installed local Ollama model and the saved local voice
//! engines before the boot gate clears, so the first reply and first voice turn do not pay a
//! cold model load. Failures are logged and never fail startup.

use crate::models::AppSettings;
use crate::services::model_roles::{is_cloud_model, is_ollama_cloud_name};
use crate::services::ollama_meta::is_default_chat;
use crate::services::placement::same_model;
use crate::services::voice::{VoiceConfig, resolve_model_root};
use crate::state::AppState;

/// Order installed local models for sequential warm-up. The preferred/default chat model comes
/// last so that with `OLLAMA_MAX_LOADED_MODELS=1` the model a new reply uses is the one left
/// resident after all models have been loaded and warmed.
pub fn warm_order(installed: &[String], preferred: Option<&str>) -> Vec<String> {
    let mut unique: Vec<String> = Vec::new();
    for name in installed {
        let trimmed = name.trim();
        if trimmed.is_empty() || unique.iter().any(|n| same_model(n, trimmed)) {
            continue;
        }
        unique.push(trimmed.to_string());
    }
    let fallback = (!unique.is_empty()).then_some(0);
    let primary = preferred
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .and_then(|p| unique.iter().position(|n| same_model(n, p)))
        .or_else(|| unique.iter().position(|n| is_default_chat(n)))
        .or(fallback);
    let Some(primary) = primary else {
        return Vec::new();
    };
    let mut order: Vec<String> = unique
        .iter()
        .enumerate()
        .filter(|(i, _)| *i != primary)
        .map(|(_, name)| name.clone())
        .collect();
    order.push(unique[primary].clone());
    order
}

/// Ensure the local daemon is up, warm every installed local Ollama model, then warm the local
/// STT/TTS engines when a model folder is configured. Returns labels of what warmed.
pub async fn warm_all(state: &AppState, settings: &AppSettings) -> Vec<String> {
    let mut warmed = Vec::new();

    match state.daemon.ensure_running(&state.ollama).await {
        Ok(ownership) => log::info!("boot: Ollama daemon ready ({ownership:?})"),
        Err(err) => log::warn!("boot: Ollama daemon not available: {err}"),
    }

    if state.ollama.health_check().await {
        match state.ollama.list_models().await {
            Ok(models) => {
                let installed: Vec<String> = models
                    .into_iter()
                    .filter(|m| {
                        m.remote_host.is_none()
                            && !is_cloud_model(&m.name)
                            && !is_ollama_cloud_name(&m.name)
                    })
                    .map(|m| m.name)
                    .collect();
                let keep_alive = settings.keep_alive.as_str();
                for name in warm_order(&installed, settings.default_model.as_deref()) {
                    match state.ollama.warm_model(&name, Some(keep_alive)).await {
                        Ok(()) => {
                            log::info!("boot: warmed local model {name}");
                            warmed.push(format!("model:{name}"));
                        }
                        Err(err) => log::warn!("boot: could not warm model {name}: {err}"),
                    }
                }
            }
            Err(err) => log::warn!("boot: could not list models for warm-up: {err}"),
        }
    }

    let model_root = resolve_model_root(&settings.model_root);
    if model_root.as_ref().is_some_and(|root| root.is_dir()) {
        let config = VoiceConfig::from_prefs(&settings.voice, model_root);
        let voice = state.voice.warm(config).await;
        for engine in voice.warmed {
            log::info!("boot: warmed voice engine {engine}");
            warmed.push(format!("voice:{engine}"));
        }
        for err in voice.errors {
            log::warn!("boot: voice model warm-up failed: {err}");
        }
    }

    warmed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn warm_order_puts_helpers_first_and_chat_last() {
        let installed = names(&["slate-chat", "slate-router", "slate-tool", "slate-vision"]);
        assert_eq!(
            warm_order(&installed, None),
            names(&["slate-router", "slate-tool", "slate-vision", "slate-chat"])
        );
        assert_eq!(
            warm_order(&installed, Some("slate-vision")),
            names(&["slate-chat", "slate-router", "slate-tool", "slate-vision"])
        );
        // Tagged aliases match the untagged preferred id; duplicates are collapsed.
        let tagged = names(&["slate-chat:latest", "slate-router:latest", "slate-chat"]);
        assert_eq!(
            warm_order(&tagged, Some("slate-chat")),
            names(&["slate-router:latest", "slate-chat:latest"])
        );
        assert_eq!(warm_order(&[], None), Vec::<String>::new());
    }

    #[test]
    fn warm_order_falls_back_to_first_installed_model() {
        let installed = names(&["qwen3:4b", "other"]);
        assert_eq!(warm_order(&installed, None), names(&["other", "qwen3:4b"]));
        assert_eq!(
            warm_order(&installed, Some("missing")),
            names(&["other", "qwen3:4b"])
        );
    }
}
