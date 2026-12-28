//! Model role resolution (chat / tool / router / vision / embeddings) for the persisted
//! `ModelRoles` contract. Auto mode matches installed model capabilities and the default
//! `slate-*` aliases; manual mode uses only the explicitly assigned slots (with the active chat
//! model as the chat fallback when the chat slot is empty).
//!
//! Resolution is pure apart from [`available_models`], which reuses the S5 normalized catalog
//! (digest-aware `/api/show` cache) so a run does not re-probe every model.

use crate::models::{
    AppSettings, CatalogProviderKind, ModelCapabilities, ModelRoles, ModelSelectionMode,
};
use crate::services::ollama_meta::CapabilityExt;
use crate::services::placement::same_model;
use crate::services::provider_catalog;
use crate::state::AppState;

pub const DEFAULT_CHAT_MODEL: &str = crate::services::ollama_meta::DEFAULT_CHAT_MODEL;
pub const DEFAULT_ROUTER_MODEL: &str = "slate-router";
pub const DEFAULT_TOOL_MODEL: &str = "slate-unified";
pub const DEFAULT_VISION_MODEL: &str = "slate-unified";

/// Compatibility aliases kept as zero-copy copies of `slate-unified` for one release. Boot
/// warm-up skips them when `slate-unified` is installed so loading aliases never reloads the
/// same runner; Slate itself resolves roles directly to `slate-unified` / `slate-router`.
pub const LEGACY_COMPAT_ALIASES: [&str; 3] = ["slate-chat", "slate-tool", "slate-vision"];

/// Cloud ids never act as local router/tool/vision helper models. Ollama's own cloud models
/// (`x:120b-cloud`, `x:cloud`) also run remotely and are treated as cloud (AI-3).
pub fn is_ollama_cloud_name(name: &str) -> bool {
    let s = name.trim().to_ascii_lowercase();
    s.ends_with("-cloud") || s.ends_with(":cloud")
}

pub fn is_cloud_model(id: &str) -> bool {
    let t = id.trim();
    t.starts_with("cloud:") || is_ollama_cloud_name(t)
}

/// `slate-unified` matches `slate-unified` and `slate-unified:<tag>` but not `slate-unifiedx`.
pub fn role_alias(name: &str, alias: &str) -> bool {
    let name = name.trim();
    name == alias
        || name
            .strip_prefix(alias)
            .is_some_and(|rest| rest.starts_with(':'))
}

/// Capability facets used by the pure resolver (also easy to construct in tests).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ModelFacets {
    pub id: String,
    pub completion: bool,
    pub tools: bool,
    pub vision: bool,
    pub thinking: bool,
    pub embeddings: bool,
}

impl ModelFacets {
    pub fn from_caps(name: &str, caps: &ModelCapabilities) -> Self {
        let completion = caps.has_capability("completion") || caps.capabilities.is_empty();
        Self {
            id: name.to_string(),
            completion,
            tools: caps.supports_tools(),
            vision: caps.supports_vision(),
            thinking: caps.supports_thinking(),
            embeddings: caps.has_capability("embeddings") || caps.has_capability("embedding"),
        }
    }

    pub fn from_catalog(model: &crate::models::CatalogModel) -> Self {
        Self {
            id: model.id.clone(),
            completion: model.capabilities.completion || model.capabilities.embeddings,
            tools: model.capabilities.tools,
            vision: model.capabilities.vision,
            thinking: model.capabilities.thinking,
            embeddings: model.capabilities.embeddings,
        }
    }
}

/// Resolved role assignment for one run/turn.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedRoles {
    pub mode: ModelSelectionMode,
    pub chat: Option<String>,
    pub tool: Option<String>,
    pub router: Option<String>,
    pub vision: Option<String>,
    pub embeddings: Option<String>,
}

fn non_empty(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn local(value: &Option<String>) -> Option<String> {
    non_empty(value).filter(|id| !is_cloud_model(id))
}

fn facets_of<'a>(available: &'a [ModelFacets], id: &str) -> Option<&'a ModelFacets> {
    available.iter().find(|m| same_model(&m.id, id))
}

fn alias_model(
    available: &[ModelFacets],
    alias: &str,
    capable: impl Fn(&ModelFacets) -> bool,
) -> Option<String> {
    // Prefer exact alias, then any tag of it; require the capability the role needs.
    available
        .iter()
        .filter(|m| role_alias(&m.id, alias) && m.completion && capable(m))
        .min_by_key(|m| m.id != alias)
        .map(|m| m.id.clone())
}

fn first_with(available: &[ModelFacets], pred: impl Fn(&ModelFacets) -> bool) -> Option<String> {
    available.iter().find(|m| pred(m)).map(|m| m.id.clone())
}

/// Resolve every role from persisted settings. `requested_model` is the explicit composer /
/// run executor choice; it always wins as the chat role when no explicit chat slot is assigned.
pub fn resolve_roles(
    roles: &ModelRoles,
    requested_model: Option<&str>,
    available: &[ModelFacets],
) -> ResolvedRoles {
    let requested = requested_model
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let requested_local = requested.as_ref().filter(|id| !is_cloud_model(id)).cloned();
    match roles.mode {
        ModelSelectionMode::Manual => ResolvedRoles {
            mode: roles.mode,
            chat: local(&roles.chat).or(requested_local.or(requested)),
            tool: local(&roles.tool),
            router: local(&roles.router),
            vision: local(&roles.vision),
            embeddings: non_empty(&roles.embeddings),
        },
        ModelSelectionMode::Auto => {
            let chat = requested_local
                .or_else(|| alias_model(available, DEFAULT_CHAT_MODEL, |m| m.completion))
                .or_else(|| first_with(available, |m| m.completion));
            let router =
                alias_model(available, DEFAULT_ROUTER_MODEL, |m| m.completion).or_else(|| {
                    first_with(available, |m| {
                        m.completion && m.id.to_ascii_lowercase().contains("router")
                    })
                });
            let tool = alias_model(available, DEFAULT_TOOL_MODEL, |m| m.tools)
                .or_else(|| first_with(available, |m| m.completion && m.tools));
            let chat_has_vision = chat
                .as_deref()
                .and_then(|id| facets_of(available, id))
                .is_some_and(|m| m.vision);
            let vision = alias_model(available, DEFAULT_VISION_MODEL, |m| m.vision)
                .or_else(|| (chat_has_vision).then(|| chat.clone()).flatten())
                .or_else(|| first_with(available, |m| m.completion && m.vision));
            let embeddings = first_with(available, |m| m.embeddings);
            ResolvedRoles {
                mode: roles.mode,
                chat,
                tool,
                router,
                vision,
                embeddings,
            }
        }
    }
}

/// Facets for the installed local models, reusing the normalized provider catalog (which caches
/// `/api/show` by digest). Returns empty when `/api/tags` is unreachable; callers then fall back
/// to the requested model and deterministic heuristics.
pub async fn available_models(state: &AppState) -> Vec<ModelFacets> {
    let Ok(catalog) = provider_catalog::catalog_for(state, &[]).await else {
        return Vec::new();
    };
    let Some(local) = catalog
        .providers
        .iter()
        .find(|p| p.kind == CatalogProviderKind::Ollama)
    else {
        return Vec::new();
    };
    local.models.iter().map(ModelFacets::from_catalog).collect()
}

/// Resolve roles for `settings`, using the live local catalog in auto mode.
pub async fn resolve_for_settings(
    state: &AppState,
    settings: &AppSettings,
    requested_model: Option<&str>,
) -> ResolvedRoles {
    let roles = settings.model_roles.clone().unwrap_or_default();
    let available = available_models(state).await;
    resolve_roles(&roles, requested_model, &available)
}

/// Pick the local vision-role model for an image chat turn, if it should replace `requested`.
/// Manual mode honors an explicit vision assignment; auto mode only substitutes when the active
/// model cannot read images (so a vision-capable composer choice is never replaced).
pub fn vision_override_for_chat(
    roles: &ModelRoles,
    requested_model: &str,
    available: &[ModelFacets],
    active_supports_vision: bool,
) -> Option<String> {
    if is_cloud_model(requested_model) {
        return None;
    }
    let resolved = resolve_roles(roles, Some(requested_model), available);
    match roles.mode {
        ModelSelectionMode::Manual => local(&roles.vision).filter(|v| v != requested_model),
        ModelSelectionMode::Auto => {
            if active_supports_vision {
                return None;
            }
            resolved
                .vision
                .filter(|v| !is_cloud_model(v) && v != requested_model)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facets(
        id: &str,
        completion: bool,
        tools: bool,
        vision: bool,
        embeddings: bool,
    ) -> ModelFacets {
        ModelFacets {
            id: id.into(),
            completion,
            tools,
            vision,
            thinking: false,
            embeddings,
        }
    }

    fn manual(
        chat: Option<&str>,
        tool: Option<&str>,
        router: Option<&str>,
        vision: Option<&str>,
    ) -> ModelRoles {
        ModelRoles {
            mode: ModelSelectionMode::Manual,
            chat: chat.map(str::to_string),
            tool: tool.map(str::to_string),
            router: router.map(str::to_string),
            vision: vision.map(str::to_string),
            embeddings: None,
        }
    }

    #[test]
    fn manual_uses_only_explicit_slots_with_active_chat_fallback() {
        let roles = manual(Some("slate-chat"), None, Some("slate-router:latest"), None);
        let available = vec![
            facets("slate-chat", true, true, true, false),
            facets("slate-tool", true, true, false, false),
            facets("slate-router:latest", true, false, false, false),
        ];
        let r = resolve_roles(&roles, Some("qwen3:4b"), &available);
        assert_eq!(r.mode, ModelSelectionMode::Manual);
        assert_eq!(r.chat.as_deref(), Some("slate-chat"));
        assert_eq!(r.router.as_deref(), Some("slate-router:latest"));
        assert_eq!(r.tool, None, "manual never auto-assigns unset slots");
        assert_eq!(r.vision, None);
        assert_eq!(r.embeddings, None);
        // Empty chat slot falls back to the active model.
        let r = resolve_roles(
            &manual(None, None, None, None),
            Some("qwen3:4b"),
            &available,
        );
        assert_eq!(r.chat.as_deref(), Some("qwen3:4b"));
        // Cloud ids are ignored for local helper roles.
        let r = resolve_roles(
            &manual(
                None,
                Some("cloud:cp:gpt"),
                Some("cloud:cp:gpt"),
                Some("cloud:cp:gpt"),
            ),
            Some("qwen3:4b"),
            &available,
        );
        assert_eq!(r.tool, None);
        assert_eq!(r.router, None);
        assert_eq!(r.vision, None);
    }

    #[test]
    fn auto_prefers_aliases_and_capability_fallbacks() {
        let roles = ModelRoles::default();
        let available = vec![
            facets("slate-unified", true, true, true, false),
            facets("slate-router", true, false, false, false),
            facets("nomic-embed-text", true, false, false, true),
        ];
        let r = resolve_roles(&roles, Some("slate-unified"), &available);
        assert_eq!(r.mode, ModelSelectionMode::Auto);
        assert_eq!(r.chat.as_deref(), Some("slate-unified"));
        assert_eq!(r.router.as_deref(), Some("slate-router"));
        assert_eq!(r.tool.as_deref(), Some("slate-unified"));
        assert_eq!(r.vision.as_deref(), Some("slate-unified"));
        assert_eq!(r.embeddings.as_deref(), Some("nomic-embed-text"));

        // Without dedicated aliases, capability matching fills tool/vision; router stays None
        // so the deterministic local classifier handles routing.
        let caps = vec![
            facets("qwen3:4b", true, true, true, false),
            facets("embed", true, false, false, true),
        ];
        let r = resolve_roles(&roles, Some("qwen3:4b"), &caps);
        assert_eq!(r.router, None);
        assert_eq!(r.tool.as_deref(), Some("qwen3:4b"));
        assert_eq!(r.vision.as_deref(), Some("qwen3:4b"));
        assert_eq!(r.embeddings.as_deref(), Some("embed"));

        // No requested model: slate-unified alias wins; otherwise first completion model.
        let r = resolve_roles(&roles, None, &available);
        assert_eq!(r.chat.as_deref(), Some("slate-unified"));
        let r = resolve_roles(&roles, None, &caps);
        assert_eq!(r.chat.as_deref(), Some("qwen3:4b"));
    }

    #[test]
    fn auto_alias_matches_tagged_models() {
        let available = vec![
            facets("slate-unified:latest", true, true, true, false),
            facets("slate-router:latest", true, false, false, false),
        ];
        let r = resolve_roles(&ModelRoles::default(), None, &available);
        assert_eq!(r.chat.as_deref(), Some("slate-unified:latest"));
        assert_eq!(r.router.as_deref(), Some("slate-router:latest"));
        assert_eq!(r.tool.as_deref(), Some("slate-unified:latest"));
        assert_eq!(r.vision.as_deref(), Some("slate-unified:latest"));
        assert!(role_alias("slate-unified:latest", "slate-unified"));
        assert!(!role_alias("slate-unifiedx", "slate-unified"));
    }

    #[test]
    fn one_unified_model_fills_chat_tool_vision_while_router_stays_router() {
        let available = vec![
            facets("slate-router:latest", true, false, false, false),
            facets("slate-unified:latest", true, true, true, false),
        ];
        let r = resolve_roles(&ModelRoles::default(), None, &available);
        assert_eq!(r.chat.as_deref(), Some("slate-unified:latest"));
        assert_eq!(r.tool.as_deref(), Some("slate-unified:latest"));
        assert_eq!(r.vision.as_deref(), Some("slate-unified:latest"));
        assert_eq!(r.router.as_deref(), Some("slate-router:latest"));
        assert_ne!(r.router, r.chat);
    }

    #[test]
    fn auto_unified_alias_requires_tools_and_vision_capabilities() {
        let available = vec![
            facets("slate-unified", true, false, false, false),
            facets("tool-helper", true, true, false, false),
            facets("vision-helper", true, false, true, false),
        ];
        let r = resolve_roles(&ModelRoles::default(), None, &available);
        assert_eq!(r.chat.as_deref(), Some("slate-unified"));
        assert_eq!(r.tool.as_deref(), Some("tool-helper"));
        assert_eq!(r.vision.as_deref(), Some("vision-helper"));

        // An incapable unified tag is never assigned tool/vision when nothing else fits.
        let only = vec![facets("slate-unified", true, false, false, false)];
        let r = resolve_roles(&ModelRoles::default(), None, &only);
        assert_eq!(r.chat.as_deref(), Some("slate-unified"));
        assert_eq!(r.tool, None);
        assert_eq!(r.vision, None);
    }

    #[test]
    fn vision_override_honors_manual_and_only_substitutes_missing_auto_vision() {
        let available = vec![
            facets("slate-unified", true, true, true, false),
            facets("qwen-plain", true, true, false, false),
        ];
        let auto = ModelRoles::default();
        assert_eq!(
            vision_override_for_chat(&auto, "qwen-plain", &available, false).as_deref(),
            Some("slate-unified")
        );
        // Auto never replaces a vision-capable active model.
        assert_eq!(
            vision_override_for_chat(&auto, "slate-unified", &available, true),
            None
        );
        let explicit = manual(None, None, None, Some("slate-unified"));
        assert_eq!(
            vision_override_for_chat(&explicit, "qwen-plain", &available, true).as_deref(),
            Some("slate-unified")
        );
        assert_eq!(
            vision_override_for_chat(
                &ModelRoles {
                    mode: ModelSelectionMode::Auto,
                    ..ModelRoles::default()
                },
                "qwen3:4b",
                &[facets("qwen3:4b", true, true, false, false)],
                false,
            ),
            None
        );
    }
}
