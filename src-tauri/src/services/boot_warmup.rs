//! Launch model warm-up: loads every installed local Ollama model and the saved local voice
//! engines before the boot gate clears, so the first reply and first voice turn do not pay a
//! cold model load. Failures are logged and never fail startup.

use crate::models::AppSettings;
use crate::services::model_roles::{
    DEFAULT_CHAT_MODEL, DEFAULT_ROUTER_MODEL, LEGACY_COMPAT_ALIASES, is_cloud_model,
    is_ollama_cloud_name, role_alias,
};
use crate::services::ollama_meta::is_default_chat;
use crate::services::placement::same_model;
use crate::services::voice::{VoiceConfig, resolve_model_root};
use crate::state::AppState;

/// Total time budget for the whole launch warm-up (matches the frontend boot gate).
const WARMUP_DEADLINE: std::time::Duration = std::time::Duration::from_secs(300);

/// Drop legacy compatibility aliases when `slate-unified` is installed and collapse duplicate
/// digests so warming never reloads the same runner under several tags (e.g. `slate-chat`,
/// `slate-tool`, `slate-vision` are zero-copy copies of `slate-unified`). `slate-unified` and
/// `slate-router` win digest ownership over other tags with the same content.
pub fn select_warm_models(installed: &[(String, Option<String>)]) -> Vec<String> {
    let has_unified = installed
        .iter()
        .any(|(name, _)| role_alias(name, DEFAULT_CHAT_MODEL));
    let unified_digests: Vec<&str> = installed
        .iter()
        .filter(|(name, _)| role_alias(name, DEFAULT_CHAT_MODEL))
        .filter_map(|(_, digest)| digest.as_deref().map(str::trim))
        .filter(|digest| !digest.is_empty())
        .collect();
    let is_legacy = |name: &str| {
        LEGACY_COMPAT_ALIASES
            .iter()
            .any(|alias| role_alias(name, alias))
    };
    // Only skip legacy aliases that are actually copies of `slate-unified` (same digest, or no
    // digest metadata to distinguish them). A distinct legacy tag is kept and warmed normally.
    let is_legacy_copy = |name: &str, digest: &Option<String>| {
        if !has_unified || !is_legacy(name) {
            return false;
        }
        match digest.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
            Some(d) if !unified_digests.is_empty() => unified_digests.contains(&d),
            _ => true,
        }
    };
    let priority = |name: &str| {
        if role_alias(name, DEFAULT_CHAT_MODEL) {
            0
        } else if role_alias(name, DEFAULT_ROUTER_MODEL) {
            1
        } else {
            2
        }
    };
    let mut indices: Vec<usize> = (0..installed.len())
        .filter(|&i| !is_legacy_copy(&installed[i].0, &installed[i].1))
        .collect();
    indices.sort_by_key(|&i| (priority(&installed[i].0), i));
    let mut seen: Vec<String> = Vec::new();
    let mut kept = vec![false; installed.len()];
    for i in indices {
        if let Some(digest) = installed[i]
            .1
            .as_deref()
            .map(str::trim)
            .filter(|digest| !digest.is_empty())
        {
            if seen.iter().any(|other| other == digest) {
                continue;
            }
            seen.push(digest.to_string());
        }
        kept[i] = true;
    }
    installed
        .iter()
        .enumerate()
        .filter(|(i, _)| kept[*i])
        .map(|(_, (name, _))| name.clone())
        .collect()
}

/// Order installed local models for sequential warm-up. The router helper warms first so it is
/// unloaded before the model the user keeps resident; the preferred/default chat model comes
/// last so it is the model left resident after helpers have been loaded and unloaded.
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
    order.sort_by_key(|name| !role_alias(name, DEFAULT_ROUTER_MODEL));
    order.push(unique[primary].clone());
    order
}

/// Ensure the local daemon is up, warm every installed local Ollama model, then warm the local
/// STT/TTS engines when a model folder is configured. Returns labels of what warmed. Helper
/// models unload immediately after warming (`keep_alive: 0`) so only the default/chat model stays
/// resident, even on an adopted daemon whose `OLLAMA_MAX_LOADED_MODELS` is not 1. Remote Ollama
/// endpoints are skipped (the warm-up contract is local-only) and the whole run is bounded.
pub async fn warm_all(state: &AppState, settings: &AppSettings) -> Vec<String> {
    let deadline = tokio::time::Instant::now() + WARMUP_DEADLINE;
    let mut warmed = Vec::new();

    if !state.ollama.ollama_is_loopback() {
        log::info!("boot: skipping local model warm-up for a remote Ollama endpoint");
    } else {
        match state.daemon.ensure_running(&state.ollama).await {
            Ok(ownership) => log::info!("boot: Ollama daemon ready ({ownership:?})"),
            Err(err) => log::warn!("boot: Ollama daemon not available: {err}"),
        }

        if state.ollama.health_check().await {
            match state.ollama.list_tagged_models().await {
                Ok(models) => {
                    let candidates: Vec<(String, Option<String>)> = models
                        .into_iter()
                        .filter(|m| {
                            m.summary.remote_host.is_none()
                                && !is_cloud_model(&m.summary.name)
                                && !is_ollama_cloud_name(&m.summary.name)
                        })
                        .map(|m| (m.summary.name, m.digest))
                        .collect();
                    let installed = select_warm_models(&candidates);
                    let order = warm_order(&installed, settings.default_model.as_deref());
                    let last = order.len().saturating_sub(1);
                    for (index, name) in order.into_iter().enumerate() {
                        let remaining =
                            deadline.saturating_duration_since(tokio::time::Instant::now());
                        if remaining.is_zero() {
                            log::warn!("boot: model warm-up deadline reached; stopping");
                            break;
                        }
                        // Only the final default/chat model keeps the user's keep-alive; helpers
                        // unload right after loading so they do not stack up on adopted daemons.
                        let keep_alive = if index == last {
                            settings.keep_alive.as_str()
                        } else {
                            "0"
                        };
                        match tokio::time::timeout(
                            remaining,
                            state.ollama.warm_model(&name, Some(keep_alive)),
                        )
                        .await
                        {
                            Ok(Ok(())) => {
                                log::info!("boot: warmed local model {name}");
                                warmed.push(format!("model:{name}"));
                            }
                            Ok(Err(err)) => {
                                log::warn!("boot: could not warm model {name}: {err}")
                            }
                            Err(_) => {
                                log::warn!(
                                    "boot: model warm-up deadline reached while loading {name}"
                                );
                                break;
                            }
                        }
                    }
                }
                Err(err) => log::warn!("boot: could not list models for warm-up: {err}"),
            }
        }
    }

    let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
    let model_root = resolve_model_root(&settings.model_root);
    if !remaining.is_zero()
        && let Some(model_root) = model_root.filter(|root| root.is_dir())
    {
        let config = VoiceConfig::from_prefs(&settings.voice, Some(model_root));
        match tokio::time::timeout(remaining, state.voice.warm(config)).await {
            Ok(voice) => {
                for engine in voice.warmed {
                    log::info!("boot: warmed voice engine {engine}");
                    warmed.push(format!("voice:{engine}"));
                }
                for err in voice.errors {
                    log::warn!("boot: voice model warm-up failed: {err}");
                }
            }
            Err(_) => log::warn!("boot: voice model warm-up deadline reached"),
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
        let installed = names(&["slate-unified", "slate-router", "nomic-embed-text"]);
        assert_eq!(
            warm_order(&installed, None),
            names(&["slate-router", "nomic-embed-text", "slate-unified"])
        );
        assert_eq!(
            warm_order(&installed, Some("nomic-embed-text")),
            names(&["slate-router", "slate-unified", "nomic-embed-text"])
        );
        // Tagged aliases match the untagged preferred id; duplicates are collapsed.
        let tagged = names(&[
            "slate-unified:latest",
            "slate-router:latest",
            "slate-unified",
        ]);
        assert_eq!(
            warm_order(&tagged, Some("slate-unified")),
            names(&["slate-router:latest", "slate-unified:latest"])
        );
        assert_eq!(warm_order(&[], None), Vec::<String>::new());
    }

    #[test]
    fn select_warm_models_skips_legacy_aliases_when_unified_exists() {
        let installed = vec![
            ("slate-unified".to_string(), Some("aaa".to_string())),
            ("slate-router".to_string(), Some("bbb".to_string())),
            ("slate-chat".to_string(), Some("aaa".to_string())),
            ("slate-tool".to_string(), Some("aaa".to_string())),
            ("slate-vision".to_string(), Some("aaa".to_string())),
        ];
        assert_eq!(
            select_warm_models(&installed),
            names(&["slate-unified", "slate-router"])
        );
    }

    #[test]
    fn select_warm_models_keeps_distinct_legacy_tags_with_unified() {
        let installed = vec![
            ("slate-unified".to_string(), Some("aaa".to_string())),
            ("slate-router".to_string(), Some("bbb".to_string())),
            ("slate-chat".to_string(), Some("old".to_string())),
            ("slate-tool".to_string(), Some("aaa".to_string())),
        ];
        assert_eq!(
            select_warm_models(&installed),
            names(&["slate-unified", "slate-router", "slate-chat"])
        );
    }

    #[test]
    fn select_warm_models_dedupes_shared_digests_without_unified() {
        let installed = vec![
            ("slate-chat".to_string(), Some("same".to_string())),
            ("slate-tool".to_string(), Some("same".to_string())),
            ("slate-router".to_string(), Some("router".to_string())),
            ("other:latest".to_string(), Some("other".to_string())),
        ];
        let kept = select_warm_models(&installed);
        assert_eq!(kept.len(), 3);
        assert!(kept.contains(&"slate-router".to_string()));
        assert!(kept.contains(&"other:latest".to_string()));
        assert_eq!(
            kept.iter()
                .filter(|n| role_alias(n, "slate-chat") || role_alias(n, "slate-tool"))
                .count(),
            1
        );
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
