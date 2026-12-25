//! Normalized provider/model catalog for local Ollama and cloud providers.
//!
//! Discovery follows the same shape for every provider:
//! - Local Ollama: `/api/tags` (name + digest), `/api/show` only when the digest changed, and
//!   `/api/ps` for factual loaded residency. Models that are neither completion- nor
//!   embedding-capable are filtered out of the catalog.
//! - Cloud: `GET {base}/models` with a per-call `HttpEgress` grant. Envelopes are parsed
//!   defensively (OpenAI/Anthropic `{ data: [...] }`, OpenRouter/LiteLLM extra limit fields),
//!   then merged with a small known-model metadata table so documented context limits and
//!   capabilities populate `CatalogModel.context_max` / `CloudTarget.providerMaxContext`.
//!
//! The key never leaves Rust. Provider failures are non-fatal in [`catalog_for`]: each provider
//! carries its own `error` plus a top-level diagnostic, while the old [`models_for`] command
//! keeps its fail-fast contract for the Settings "Fetch models" action.

use std::collections::{BTreeMap, HashSet};
use std::time::Duration;

use futures_util::stream::{self, StreamExt};
use serde_json::Value;
use url::Url;

use crate::error::{AppError, redact_credentials};
use crate::models::{
    CatalogAuthKind, CatalogCapabilities, CatalogDiagnostic, CatalogModel, CatalogProvider,
    CatalogProviderKind, CatalogResidency, CloudProviderInput, ModelCapabilities, ProviderCatalog,
    ProviderKind,
};
use crate::services::http_egress::{self, HttpEgress};
use crate::services::ollama_meta::CapabilityExt;
use crate::services::placement::same_model;
use crate::services::provider::read_body_limited;
use crate::state::AppState;

/// Hard caps so a hostile or broken provider cannot freeze the UI.
pub const MAX_MODELS: usize = 500;
pub const MAX_MODEL_ID: usize = 200;
/// Response body cap for `/models` (lists are small; anything larger is rejected).
pub const MAX_BODY: usize = 1024 * 1024;
pub const MODELS_TIMEOUT: Duration = Duration::from_secs(15);
pub const MODELS_PATH: &str = "models";

/// Local Ollama provider id in the catalog.
pub const LOCAL_PROVIDER_ID: &str = "ollama";
const CLOUD_MODEL_PREFIX: &str = "cloud:";
const SHOW_CONCURRENCY: usize = 4;

// ---------------------------------------------------------------------------------------------
// Envelope parsing
// ---------------------------------------------------------------------------------------------

/// Parse a model list. Both OpenAI-compatible and Anthropic adapters share the
/// `{ "data": [ { "id": "..." } ] }` envelope.
pub fn parse_models(kind: ProviderKind, body: &[u8]) -> Result<Vec<String>, AppError> {
    let _ = kind;
    let parsed = parse_model_entries(body)?;
    Ok(parsed.into_iter().map(|(id, _)| id).collect())
}

fn truncate_id(id: &str) -> String {
    if id.len() <= MAX_MODEL_ID {
        return id.to_string();
    }
    let mut end = MAX_MODEL_ID;
    while !id.is_char_boundary(end) {
        end -= 1;
    }
    id[..end].to_string()
}

/// Everything we can learn about one entry from a `/models` response. Every field is optional:
/// anything the endpoint does not report stays `None` and is filled from known metadata.
#[derive(Debug, Clone, Default)]
struct ParsedEntry {
    display_name: Option<String>,
    context_max: Option<u32>,
    max_input_tokens: Option<u32>,
    max_output_tokens: Option<u32>,
    tools: Option<bool>,
    vision: Option<bool>,
    thinking: Option<bool>,
    embeddings: Option<bool>,
    completion: Option<bool>,
    thinking_values: Vec<Value>,
    thinking_default: Option<Value>,
    media_only: bool,
}

fn parse_model_entries(body: &[u8]) -> Result<Vec<(String, ParsedEntry)>, AppError> {
    let value: Value = serde_json::from_slice(body)
        .map_err(|e| AppError::Config(format!("the provider returned no model list ({e})")))?;
    let data = value
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::Config("the provider returned no model list".into()))?;

    let mut unique: BTreeMap<String, ParsedEntry> = BTreeMap::new();
    for entry in data {
        let Some(id) = entry.get("id").and_then(Value::as_str) else {
            continue;
        };
        let id = id.trim();
        if id.is_empty() {
            continue;
        }
        let id = truncate_id(id);
        if unique.contains_key(&id) {
            continue;
        }
        unique.insert(id.clone(), parse_entry(&id, entry));
    }
    Ok(unique.into_iter().take(MAX_MODELS).collect())
}

fn nested<'a>(v: &'a Value, path: &[&str]) -> Option<&'a Value> {
    path.iter().try_fold(v, |cur, key| cur.get(*key))
}

fn positive_u32(v: &Value) -> Option<u32> {
    if let Some(n) = v.as_u64() {
        return (n > 0).then(|| u32::try_from(n).unwrap_or(u32::MAX));
    }
    if let Some(f) = v.as_f64() {
        if f.is_finite() && f >= 1.0 {
            return Some(if f >= u32::MAX as f64 {
                u32::MAX
            } else {
                f as u32
            });
        }
        return None;
    }
    if let Some(s) = v.as_str() {
        let n = s.trim().parse::<u64>().ok()?;
        if n > 0 {
            return Some(u32::try_from(n).unwrap_or(u32::MAX));
        }
    }
    None
}

fn first_u32(v: &Value, paths: &[&[&str]]) -> Option<u32> {
    paths
        .iter()
        .find_map(|path| nested(v, path).and_then(positive_u32))
}

fn bool_at(v: &Value, paths: &[&[&str]]) -> Option<bool> {
    paths
        .iter()
        .find_map(|path| nested(v, path).and_then(Value::as_bool))
}

fn string_list<'a>(v: &'a Value, paths: &[&[&str]]) -> Vec<&'a str> {
    let Some(arr) = paths
        .iter()
        .find_map(|path| nested(v, path).and_then(Value::as_array))
    else {
        return Vec::new();
    };
    arr.iter().filter_map(Value::as_str).collect()
}

fn normalize_modality(s: &str) -> String {
    s.trim().to_ascii_lowercase()
}

fn parse_entry(id: &str, entry: &Value) -> ParsedEntry {
    let lower_id = id.to_ascii_lowercase();
    let display_name = entry
        .get("display_name")
        .or_else(|| entry.get("name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let context_max = first_u32(
        entry,
        &[
            &["context_length"],
            &["context_window"],
            &["max_context_length"],
            &["max_input_tokens"],
            &["model_info", "max_input_tokens"],
            &["model_info", "max_model_len"],
            &["limit", "context"],
            &["top_provider", "context_length"],
        ],
    );
    let max_input_tokens = first_u32(
        entry,
        &[
            &["max_input_tokens"],
            &["model_info", "max_input_tokens"],
            &["limit", "input"],
        ],
    )
    .or(context_max);
    let max_output_tokens = first_u32(
        entry,
        &[
            &["max_output_tokens"],
            &["top_provider", "max_completion_tokens"],
            &["max_completion_tokens"],
            &["model_info", "max_output_tokens"],
            &["limit", "output"],
        ],
    );

    let modalities: Vec<String> = string_list(
        entry,
        &[
            &["architecture", "input_modalities"],
            &["input_modalities"],
            &["modalities", "input"],
        ],
    )
    .into_iter()
    .map(normalize_modality)
    .collect();
    let vision_from_modalities = if modalities.is_empty() {
        None
    } else {
        Some(
            modalities
                .iter()
                .any(|m| m == "image" || m == "vision" || m == "multimodal"),
        )
    };

    let supported_params: Vec<String> = string_list(entry, &[&["supported_parameters"]])
        .into_iter()
        .map(normalize_modality)
        .collect();
    let tools_from_params = if supported_params.is_empty() {
        None
    } else {
        Some(supported_params.iter().any(|p| {
            matches!(
                p.as_str(),
                "tools" | "tool_choice" | "function_calling" | "functions"
            )
        }))
    };
    let reasoning_from_params = if supported_params.is_empty() {
        None
    } else {
        Some(supported_params.iter().any(|p| {
            matches!(
                p.as_str(),
                "reasoning" | "reasoning_effort" | "include_reasoning"
            )
        }))
    };

    let reasoning_obj = entry.get("reasoning");
    let reasoning_from_obj = match reasoning_obj {
        Some(Value::Bool(b)) => Some(*b),
        Some(Value::Object(_)) => Some(true),
        _ => None,
    };
    let efforts: Vec<String> = string_list(entry, &[&["reasoning", "supported_efforts"]])
        .into_iter()
        .chain(string_list(entry, &[&["reasoning_efforts"]]))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    let thinking_values: Vec<Value> = efforts.iter().cloned().map(Value::String).collect();
    let thinking_default = nested(entry, &["reasoning", "default_effort"])
        .or_else(|| nested(entry, &["reasoning", "default"]))
        .filter(|v| !v.is_null() && **v != Value::Bool(false))
        .cloned();

    let mode = entry.get("type").or_else(|| entry.get("mode")).or_else(|| {
        entry
            .get("model_info")
            .and_then(|mi| mi.get("mode").or_else(|| mi.get("type")))
    });
    let mode_str = mode
        .and_then(Value::as_str)
        .map(|s| s.trim().to_ascii_lowercase());
    let embedding_mode = matches!(
        mode_str.as_deref(),
        Some("embedding" | "embeddings" | "embed")
    );
    let media_mode = matches!(
        mode_str.as_deref(),
        Some("tts" | "stt" | "audio" | "image_generation" | "moderation")
    );

    let embeddings_flag = bool_at(
        entry,
        &[
            &["capabilities", "embeddings"],
            &["supports_embeddings"],
            &["model_info", "supports_embeddings"],
        ],
    );
    let embeddings = embeddings_flag
        .or(embedding_mode.then_some(true))
        .or_else(|| {
            (lower_id.contains("embed") && !lower_id.contains("embeddinggemma-chat"))
                .then_some(true)
        });
    let media_id = [
        "whisper",
        "tts-",
        "dall-e",
        "text-moderation",
        "omni-moderation",
        "gpt-image",
    ]
    .iter()
    .any(|needle| lower_id.contains(needle));
    let media_only = media_mode || media_id;

    let completion_flag = bool_at(
        entry,
        &[
            &["capabilities", "completion"],
            &["supports_chat"],
            &["model_info", "supports_chat"],
        ],
    );
    let completion = completion_flag
        .or_else(|| {
            matches!(
                mode_str.as_deref(),
                Some("chat" | "completion" | "responses")
            )
            .then_some(true)
        })
        .or_else(|| (embeddings == Some(true)).then_some(false));

    let tools = bool_at(
        entry,
        &[
            &["capabilities", "tools"],
            &["supports_function_calling"],
            &["supports_tools"],
            &["model_info", "supports_function_calling"],
            &["model_info", "supports_tools"],
        ],
    )
    .or(tools_from_params);
    let vision = bool_at(
        entry,
        &[
            &["capabilities", "vision"],
            &["supports_vision"],
            &["model_info", "supports_vision"],
        ],
    )
    .or(vision_from_modalities);
    let thinking = bool_at(
        entry,
        &[
            &["capabilities", "thinking"],
            &["capabilities", "reasoning"],
            &["supports_reasoning"],
            &["model_info", "supports_reasoning"],
        ],
    )
    .or(reasoning_from_obj)
    .or(reasoning_from_params)
    .or_else(|| (!thinking_values.is_empty()).then_some(true));

    ParsedEntry {
        display_name,
        context_max,
        max_input_tokens,
        max_output_tokens,
        tools,
        vision,
        thinking,
        embeddings,
        completion,
        thinking_values,
        thinking_default,
        media_only,
    }
}

// ---------------------------------------------------------------------------------------------
// Known provider/model metadata
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Default)]
struct KnownMeta {
    display_name: Option<&'static str>,
    context_max: Option<u32>,
    max_input_tokens: Option<u32>,
    max_output_tokens: Option<u32>,
    tools: Option<bool>,
    vision: Option<bool>,
    thinking: Option<bool>,
    embeddings: Option<bool>,
    thinking_values: &'static [&'static str],
    thinking_default: Option<&'static str>,
}

fn known_provider_host(base_url: &str) -> String {
    Url::parse(base_url.trim())
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .unwrap_or_default()
}

/// Documented metadata for the built-in provider presets. The provider endpoint wins when it
/// reports the same field; this table fills the gaps for plain `/models` lists.
fn known_model_meta(kind: ProviderKind, base_url: &str, model_id: &str) -> Option<KnownMeta> {
    let host = known_provider_host(base_url);
    let id = model_id.trim();
    let id_lower = id.to_ascii_lowercase();
    match (kind, host.as_str()) {
        (ProviderKind::Openai, "api.openai.com") => match id_lower.as_str() {
            "gpt-4o" => Some(KnownMeta {
                display_name: Some("GPT-4o"),
                context_max: Some(128_000),
                max_input_tokens: Some(128_000),
                max_output_tokens: Some(16_384),
                tools: Some(true),
                vision: Some(true),
                thinking: Some(false),
                ..KnownMeta::default()
            }),
            "gpt-4o-mini" => Some(KnownMeta {
                display_name: Some("GPT-4o mini"),
                context_max: Some(128_000),
                max_input_tokens: Some(128_000),
                max_output_tokens: Some(16_384),
                tools: Some(true),
                vision: Some(true),
                thinking: Some(false),
                ..KnownMeta::default()
            }),
            _ => None,
        },
        (ProviderKind::Anthropic, "api.anthropic.com") => {
            let known_claude = id_lower == "claude-sonnet-4-5"
                || id_lower.starts_with("claude-sonnet-4-5-")
                || id_lower == "claude-haiku-4-5"
                || id_lower.starts_with("claude-haiku-4-5-");
            known_claude.then(|| KnownMeta {
                context_max: Some(200_000),
                max_input_tokens: Some(200_000),
                max_output_tokens: Some(64_000),
                tools: Some(true),
                vision: Some(true),
                thinking: Some(true),
                ..KnownMeta::default()
            })
        }
        (ProviderKind::Openai, "openrouter.ai") => match id_lower.as_str() {
            "openai/gpt-4o-mini" | "openai/gpt-4o" => Some(KnownMeta {
                context_max: Some(128_000),
                max_input_tokens: Some(128_000),
                max_output_tokens: Some(16_384),
                tools: Some(true),
                vision: Some(true),
                thinking: Some(false),
                ..KnownMeta::default()
            }),
            "anthropic/claude-sonnet-4-5" => Some(KnownMeta {
                context_max: Some(200_000),
                max_input_tokens: Some(200_000),
                max_output_tokens: Some(64_000),
                tools: Some(true),
                vision: Some(true),
                thinking: Some(true),
                ..KnownMeta::default()
            }),
            _ => None,
        },
        (ProviderKind::Openai, "api.groq.com") => match id_lower.as_str() {
            "openai/gpt-oss-20b" | "openai/gpt-oss-120b" | "openai/gpt-oss-safeguard-20b" => {
                Some(KnownMeta {
                    context_max: Some(131_072),
                    max_input_tokens: Some(131_072),
                    max_output_tokens: Some(32_768),
                    tools: Some(true),
                    vision: Some(false),
                    thinking: Some(true),
                    ..KnownMeta::default()
                })
            }
            "qwen/qwen3.8-27b" => Some(KnownMeta {
                context_max: Some(131_072),
                max_input_tokens: Some(131_072),
                max_output_tokens: Some(32_768),
                tools: Some(true),
                vision: Some(false),
                thinking: Some(true),
                ..KnownMeta::default()
            }),
            _ => None,
        },
        _ => None,
    }
}

fn cloud_model_id(provider_id: &str, model_id: &str) -> String {
    format!("{CLOUD_MODEL_PREFIX}{provider_id}:{model_id}")
}

/// Build one normalized cloud model from an optional parsed entry + known metadata.
fn build_cloud_model(
    provider_id: &str,
    kind: ProviderKind,
    base_url: &str,
    model_id: &str,
    parsed: Option<&ParsedEntry>,
) -> CatalogModel {
    let known = known_model_meta(kind, base_url, model_id);
    let parsed = parsed.cloned().unwrap_or_default();

    let context_max = parsed.context_max.or(known.and_then(|k| k.context_max));
    let max_input_tokens = parsed
        .max_input_tokens
        .or(known.and_then(|k| k.max_input_tokens))
        .or(context_max);
    let max_output_tokens = parsed
        .max_output_tokens
        .or(known.and_then(|k| k.max_output_tokens));

    let embeddings = parsed
        .embeddings
        .or(known.and_then(|k| k.embeddings))
        .unwrap_or(false);
    let completion = parsed.completion.unwrap_or(!embeddings);
    let capabilities = CatalogCapabilities {
        completion,
        tools: parsed
            .tools
            .or(known.and_then(|k| k.tools))
            .unwrap_or(false),
        vision: parsed
            .vision
            .or(known.and_then(|k| k.vision))
            .unwrap_or(false),
        thinking: parsed
            .thinking
            .or(known.and_then(|k| k.thinking))
            .unwrap_or(false),
        embeddings,
    };
    let mut thinking_values = parsed.thinking_values;
    if thinking_values.is_empty()
        && let Some(k) = known
        && !k.thinking_values.is_empty()
    {
        thinking_values = k
            .thinking_values
            .iter()
            .map(|v| Value::String((*v).to_string()))
            .collect();
    }
    if thinking_values.is_empty() && capabilities.thinking {
        thinking_values = vec![Value::Bool(false), Value::Bool(true)];
    }
    let thinking_default = parsed.thinking_default.or_else(|| {
        known
            .and_then(|k| k.thinking_default)
            .map(|s| Value::String(s.to_string()))
    });

    CatalogModel {
        id: cloud_model_id(provider_id, model_id),
        provider_model_id: model_id.to_string(),
        display_name: parsed
            .display_name
            .clone()
            .or_else(|| known.and_then(|k| k.display_name.map(str::to_string)))
            .unwrap_or_else(|| model_id.to_string()),
        provider_id: provider_id.to_string(),
        context_max,
        max_input_tokens,
        max_output_tokens,
        capabilities,
        thinking_values,
        thinking_default,
        fit_context: None,
        residency: None,
        metadata_error: None,
        remote_host: None,
        remote_model: None,
    }
}

/// Parse a cloud `/models` body into normalized catalog models. Exposed for tests and for
/// callers that already have the response body.
pub fn parse_catalog_models(
    kind: ProviderKind,
    base_url: &str,
    provider_id: &str,
    body: &[u8],
) -> Result<Vec<CatalogModel>, AppError> {
    let entries = parse_model_entries(body)?;
    let mut models = Vec::with_capacity(entries.len());
    for (id, parsed) in entries {
        let model = build_cloud_model(provider_id, kind, base_url, &id, Some(&parsed));
        if parsed.media_only && !model.capabilities.embeddings {
            continue;
        }
        if !model.capabilities.completion && !model.capabilities.embeddings {
            continue;
        }
        models.push(model);
    }
    models.sort_by(|a, b| a.provider_model_id.cmp(&b.provider_model_id));
    models.truncate(MAX_MODELS);
    Ok(models)
}

fn parse_configured_model_ids(ids: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in ids {
        let id = raw.trim();
        if id.is_empty() {
            continue;
        }
        let id = truncate_id(id);
        if seen.insert(id.clone()) {
            out.push(id);
        }
        if out.len() >= MAX_MODELS {
            break;
        }
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Cloud transport
// ---------------------------------------------------------------------------------------------

async fn fetch_models_body(
    egress: &HttpEgress,
    kind: ProviderKind,
    base_url: &str,
    key: &str,
) -> Result<Vec<u8>, AppError> {
    let mut allowed = egress.clone();
    allowed.allow_provider(base_url)?;
    let url = allowed.provider_url(base_url, MODELS_PATH)?;
    let client = allowed.client_for(&url)?;

    let mut req = client.get(url).timeout(MODELS_TIMEOUT);
    req = match kind {
        ProviderKind::Openai if !key.is_empty() => {
            req.header("authorization", format!("Bearer {key}"))
        }
        ProviderKind::Openai => req,
        ProviderKind::Anthropic => {
            let req = req.header("anthropic-version", "2023-06-01");
            if key.is_empty() {
                req
            } else {
                req.header("x-api-key", key)
            }
        }
    };

    let resp = req.send().await.map_err(|e| {
        AppError::Http(format!(
            "could not reach the provider: {}",
            redact_credentials(&e.without_url().to_string())
        ))
    })?;
    let status = resp.status();
    // SEC-9: bounded read instead of `resp.bytes()` collecting an unbounded body.
    let bytes = read_body_limited(resp, MAX_BODY).await.map_err(|e| {
        AppError::Http(format!(
            "could not read the provider reply: {}",
            e.message()
        ))
    })?;
    if !status.is_success() {
        let body = String::from_utf8_lossy(&bytes);
        return Err(http_error(status, &body));
    }
    Ok(bytes)
}

/// Fetch the provider's model ids with `key`. This allows `base_url` on its own copy of
/// `egress`, so one call cannot borrow another provider's grant and cannot widen the shared
/// allowlist.
pub async fn fetch_models(
    egress: &HttpEgress,
    kind: ProviderKind,
    base_url: &str,
    key: &str,
) -> Result<Vec<String>, AppError> {
    let bytes = fetch_models_body(egress, kind, base_url, key).await?;
    parse_models(kind, &bytes)
}

/// Fetch the provider's normalized model catalog with `key` (limits, capabilities, thinking).
pub async fn fetch_catalog_models(
    egress: &HttpEgress,
    kind: ProviderKind,
    base_url: &str,
    provider_id: &str,
    key: &str,
) -> Result<Vec<CatalogModel>, AppError> {
    let bytes = fetch_models_body(egress, kind, base_url, key).await?;
    parse_catalog_models(kind, base_url, provider_id, &bytes)
}

/// Read a provider key; a loopback endpoint may intentionally have none (CODE-88).
fn is_local_base(base_url: &str) -> bool {
    url::Url::parse(base_url)
        .map(|u| crate::services::http_egress::is_loopback(&u))
        .unwrap_or(false)
}

async fn read_secret(state: &AppState, provider: &str, base_url: &str) -> Result<String, AppError> {
    let secrets = state.secrets.clone();
    let id = provider.to_string();
    let url = base_url.to_string();
    match tokio::task::spawn_blocking(move || secrets.find_for_host(&id, &url))
        .await
        .map_err(|e| AppError::Internal(format!("secret lookup failed: {e}")))?
    {
        Ok(Some(key)) => Ok(key),
        Ok(None) if is_local_base(base_url) => Ok(String::new()),
        Ok(None) => Err(AppError::Secret(
            "no API key is saved for this provider; add one in Settings → Cloud".into(),
        )),
        // SEC-18: a key saved for another host is refused before any request goes out.
        Err(e) => Err(e),
    }
}

async fn key_status(
    state: &AppState,
    provider: &str,
    base_url: &str,
) -> crate::models::SecretStatus {
    let secrets = state.secrets.clone();
    let id = provider.to_string();
    let url = base_url.to_string();
    tokio::task::spawn_blocking(move || secrets.status_for_host(&id, &url))
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(crate::models::SecretStatus {
            stored: false,
            hint: None,
        })
}

/// Whether any key exists for the provider, regardless of host (to tell a host change apart
/// from a completely missing key in diagnostics).
async fn any_key_stored(state: &AppState, provider: &str) -> bool {
    let secrets = state.secrets.clone();
    let id = provider.to_string();
    tokio::task::spawn_blocking(move || secrets.status(&id))
        .await
        .ok()
        .and_then(Result::ok)
        .is_some_and(|s| s.stored)
}

/// Read the key from the OS keychain and list the provider's models. Missing key fails
/// before any network call.
pub async fn models_for(
    state: &AppState,
    provider: &str,
    kind: ProviderKind,
    base_url: &str,
) -> Result<Vec<String>, AppError> {
    let key = read_secret(state, provider, base_url).await?;
    let egress = state.ollama.egress();
    fetch_models(&egress, kind, base_url, &key).await
}

fn http_error(status: reqwest::StatusCode, body: &str) -> AppError {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.get("error").map(crate::services::provider::error_message))
        .map(|s| redact_credentials(&s))
        .unwrap_or_else(|| {
            redact_credentials(body.trim().chars().take(300).collect::<String>().as_str())
        });
    let lower = detail.to_ascii_lowercase();
    let quota =
        lower.contains("insufficient_quota") || lower.contains("exceeded your current quota");
    let suffix = |advice: &str| {
        if detail.is_empty() {
            advice.to_string()
        } else {
            format!("{advice}: {detail}")
        }
    };
    match status.as_u16() {
        401 => AppError::Secret("the provider rejected this API key".into()),
        403 => AppError::Secret(suffix("the provider refused this request (403)")),
        404 => AppError::Config("this endpoint has no model list; type model ids instead".into()),
        429 if quota => AppError::Http(suffix("the account has no credit or quota left")),
        429 => AppError::Http(suffix(
            "the provider is rate limiting requests; try again shortly",
        )),
        code if detail.is_empty() => AppError::Http(format!("the provider returned HTTP {code}")),
        code => AppError::Http(format!("HTTP {code}: {detail}")),
    }
}

// ---------------------------------------------------------------------------------------------
// Local Ollama discovery
// ---------------------------------------------------------------------------------------------

fn capability_flags(caps: &ModelCapabilities) -> CatalogCapabilities {
    CatalogCapabilities {
        completion: caps.has_capability("completion") || caps.capabilities.is_empty(),
        tools: caps.supports_tools(),
        vision: caps.supports_vision(),
        thinking: caps.supports_thinking(),
        embeddings: caps.has_capability("embeddings") || caps.has_capability("embedding"),
    }
}

fn residency_of(running: &crate::models::RunningModel) -> CatalogResidency {
    CatalogResidency {
        loaded: true,
        fully_on_gpu: running.fully_on_gpu,
        fits_vram: running.fits_vram,
        offload_bytes: running.offload_bytes,
        size_bytes: running.size_bytes,
        size_vram_bytes: running.size_vram_bytes,
        context_length: (running.context_length > 0).then_some(running.context_length),
        expires_at: (!running.expires_at.trim().is_empty()).then(|| running.expires_at.clone()),
    }
}

async fn show_with_cache(
    state: &AppState,
    name: &str,
    digest: Option<&str>,
) -> Result<ModelCapabilities, AppError> {
    if let Some(caps) = state.cached_model_capabilities(name, digest) {
        return Ok(caps);
    }
    let caps = state.ollama.show_model(name).await?;
    state.cache_model_capabilities(name, digest, caps.clone());
    Ok(caps)
}

async fn local_provider(
    state: &AppState,
    diagnostics: &mut Vec<CatalogDiagnostic>,
) -> CatalogProvider {
    let egress = state.ollama.egress();
    let base_url = egress
        .ollama_base()
        .as_str()
        .trim_end_matches('/')
        .to_string();
    let local = egress.ollama_is_loopback();
    let remote = !local;
    let keep_alive = state.keep_alive();
    diagnostics.push(CatalogDiagnostic {
        level: "info".into(),
        code: "ollama.endpoint".into(),
        message: format!(
            "Ollama endpoint {base_url} ({}) with keep_alive `{}`",
            if local { "local" } else { "remote" },
            if keep_alive.is_empty() {
                "default"
            } else {
                keep_alive.as_str()
            }
        ),
    });
    if remote {
        diagnostics.push(CatalogDiagnostic {
            level: "info".into(),
            code: "ollama.remote".into(),
            message: "Remote Ollama endpoint: local GPU probes and residency policy do not describe that host".into(),
        });
    }
    if crate::services::workspace::validate_keep_alive(&keep_alive).is_err() {
        diagnostics.push(CatalogDiagnostic {
            level: "warn".into(),
            code: "ollama.keep_alive".into(),
            message: format!(
                "keep_alive `{keep_alive}` is not a valid Ollama duration; requests may be rejected"
            ),
        });
    }

    let tags = match state.ollama.list_tagged_models().await {
        Ok(t) => t,
        Err(e) => {
            let message = e.message().to_string();
            diagnostics.push(CatalogDiagnostic {
                level: "error".into(),
                code: "ollama.unreachable".into(),
                message: format!("Could not list Ollama models: {message}"),
            });
            return CatalogProvider {
                id: LOCAL_PROVIDER_ID.into(),
                name: "Ollama".into(),
                kind: CatalogProviderKind::Ollama,
                base_url,
                auth: CatalogAuthKind::None,
                remote,
                local,
                enabled: true,
                has_key: false,
                models: Vec::new(),
                error: Some(message),
            };
        }
    };
    let running = match state.ollama.list_running_models().await {
        Ok(r) => r,
        Err(e) => {
            diagnostics.push(CatalogDiagnostic {
                level: "warn".into(),
                code: "ollama.ps_unavailable".into(),
                message: format!("Could not read loaded models from /api/ps: {}", e.message()),
            });
            Vec::new()
        }
    };

    type TaggedSummary = (String, Option<String>, Option<String>, Option<String>);
    type CapabilityResult = (
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Result<ModelCapabilities, AppError>,
    );
    let work: Vec<TaggedSummary> = tags
        .into_iter()
        .map(|t| {
            let remote_host = t.summary.remote_host.clone().or_else(|| {
                crate::services::model_roles::is_ollama_cloud_name(&t.summary.name)
                    .then(|| "ollama.com".to_string())
            });
            (
                t.summary.name,
                t.digest,
                remote_host,
                t.summary.remote_model,
            )
        })
        .collect();
    let results: Vec<CapabilityResult> = stream::iter(work.into_iter().map(
        |(name, digest, remote_host, remote_model)| async move {
            let result = show_with_cache(state, &name, digest.as_deref()).await;
            (name, digest, remote_host, remote_model, result)
        },
    ))
    .buffered(SHOW_CONCURRENCY)
    .collect()
    .await;

    let mut models = Vec::with_capacity(results.len());
    for (name, _digest, remote_host, remote_model, result) in results {
        match result {
            Ok(caps) => {
                let capabilities = capability_flags(&caps);
                if !capabilities.completion && !capabilities.embeddings {
                    continue;
                }
                let residency = running
                    .iter()
                    .find(|r| same_model(&r.name, &name))
                    .map(residency_of);
                models.push(CatalogModel {
                    id: name.clone(),
                    provider_model_id: name.clone(),
                    display_name: name,
                    provider_id: LOCAL_PROVIDER_ID.into(),
                    context_max: caps
                        .max_context_length
                        .filter(|n| *n > 0)
                        .map(|n| u32::try_from(n).unwrap_or(u32::MAX)),
                    max_input_tokens: caps
                        .max_context_length
                        .filter(|n| *n > 0)
                        .map(|n| u32::try_from(n).unwrap_or(u32::MAX)),
                    max_output_tokens: None,
                    capabilities,
                    thinking_values: caps.thinking_values,
                    thinking_default: caps.thinking_default,
                    fit_context: caps.fit_context,
                    residency,
                    metadata_error: None,
                    remote_host: remote_host.clone(),
                    remote_model: remote_model.clone(),
                });
            }
            Err(e) => {
                // One model's `/api/show` failing must not hide the rest of the daemon's list.
                let completion = true;
                let residency = running
                    .iter()
                    .find(|r| same_model(&r.name, &name))
                    .map(residency_of);
                models.push(CatalogModel {
                    id: name.clone(),
                    provider_model_id: name.clone(),
                    display_name: name.clone(),
                    provider_id: LOCAL_PROVIDER_ID.into(),
                    context_max: None,
                    max_input_tokens: None,
                    max_output_tokens: None,
                    capabilities: CatalogCapabilities {
                        completion,
                        ..CatalogCapabilities::default()
                    },
                    thinking_values: Vec::new(),
                    thinking_default: None,
                    fit_context: None,
                    residency,
                    metadata_error: Some(e.message().to_string()),
                    remote_host: remote_host.clone(),
                    remote_model: remote_model.clone(),
                });
            }
        }
    }

    CatalogProvider {
        id: LOCAL_PROVIDER_ID.into(),
        name: "Ollama".into(),
        kind: CatalogProviderKind::Ollama,
        base_url,
        auth: CatalogAuthKind::None,
        remote,
        local,
        enabled: true,
        has_key: false,
        models,
        error: None,
    }
}

// ---------------------------------------------------------------------------------------------
// Catalog assembly
// ---------------------------------------------------------------------------------------------

fn provider_kind(kind: ProviderKind) -> CatalogProviderKind {
    match kind {
        ProviderKind::Openai => CatalogProviderKind::Openai,
        ProviderKind::Anthropic => CatalogProviderKind::Anthropic,
    }
}

fn auth_kind(kind: ProviderKind) -> CatalogAuthKind {
    match kind {
        ProviderKind::Openai => CatalogAuthKind::Bearer,
        ProviderKind::Anthropic => CatalogAuthKind::XApiKey,
    }
}

fn location_of(state: &AppState, base_url: &str) -> (bool, Result<(), AppError>) {
    let parsed = Url::parse(base_url.trim());
    let local = parsed
        .as_ref()
        .map(http_egress::is_loopback)
        .unwrap_or(false);
    let mut probe = (*state.ollama.egress()).clone();
    let result = probe.allow_provider(base_url).map(|_| ());
    (local, result)
}

fn push_provider_diagnostic(
    diagnostics: &mut Vec<CatalogDiagnostic>,
    level: &str,
    code: &str,
    provider_name: &str,
    message: &str,
) {
    diagnostics.push(CatalogDiagnostic {
        level: level.into(),
        code: code.into(),
        message: format!("{provider_name}: {message}"),
    });
}

async fn cloud_provider(
    state: &AppState,
    input: &CloudProviderInput,
    diagnostics: &mut Vec<CatalogDiagnostic>,
) -> CatalogProvider {
    let id = input.id.trim().to_string();
    let name = {
        let n = input.name.trim();
        if n.is_empty() {
            id.clone()
        } else {
            n.to_string()
        }
    };
    let base_url = input.base_url.trim().trim_end_matches('/').to_string();
    let (local, valid) = location_of(state, &base_url);
    let remote = !local;
    let status = key_status(state, &id, &base_url).await;
    let has_key = status.stored;
    let mut error: Option<String> = None;
    let mut models: Vec<CatalogModel> = Vec::new();
    let mut config_ok = true;

    if let Err(e) = valid {
        config_ok = false;
        let message = e.message().to_string();
        push_provider_diagnostic(diagnostics, "error", "provider.endpoint", &name, &message);
        error = Some(message);
    }

    let mut discovered: BTreeMap<String, ParsedEntry> = BTreeMap::new();
    if input.discover == Some(true) && config_ok {
        if has_key || local {
            match read_secret(state, &id, &base_url).await {
                Ok(key) => {
                    let egress = state.ollama.egress();
                    match fetch_models_body(&egress, input.kind, &base_url, &key).await {
                        Ok(bytes) => match parse_model_entries(&bytes) {
                            Ok(entries) => {
                                discovered = entries.into_iter().collect();
                            }
                            Err(e) => {
                                let message = e.message().to_string();
                                push_provider_diagnostic(
                                    diagnostics,
                                    "error",
                                    "provider.discovery",
                                    &name,
                                    &message,
                                );
                                error = Some(message);
                            }
                        },
                        Err(e) => {
                            let message = e.message().to_string();
                            push_provider_diagnostic(
                                diagnostics,
                                "error",
                                "provider.discovery",
                                &name,
                                &message,
                            );
                            error = Some(message);
                        }
                    }
                }
                Err(e) => {
                    let message = e.message().to_string();
                    push_provider_diagnostic(
                        diagnostics,
                        "error",
                        "provider.secret",
                        &name,
                        &message,
                    );
                    error = Some(message);
                }
            }
        } else {
            let message = if any_key_stored(state, &id).await {
                "the saved API key belongs to a different address; enter the key again for this address".to_string()
            } else {
                "no API key is saved; add one in Settings → Cloud".to_string()
            };
            push_provider_diagnostic(diagnostics, "warn", "provider.secret", &name, &message);
            error = Some(message);
        }
    } else if !config_ok {
        // error already set
    }

    // Discovered entries take precedence; configured ids stay available through outages and
    // metadata-only syncs. (Callers that want a pure fetched list send an empty `models`.)
    let mut configured = parse_configured_model_ids(&input.models);
    if input.discover == Some(true) && !discovered.is_empty() {
        for id in discovered.keys() {
            if !configured.contains(id) {
                configured.push(id.clone());
            }
        }
    }

    let mut seen = HashSet::new();
    for model_id in configured {
        if seen.len() >= MAX_MODELS {
            break;
        }
        let parsed = discovered.get(&model_id);
        if let Some(p) = parsed
            && p.media_only
        {
            continue;
        }
        let model = build_cloud_model(&id, input.kind, &base_url, &model_id, parsed);
        if !model.capabilities.completion && !model.capabilities.embeddings {
            continue;
        }
        if seen.insert(model.provider_model_id.clone()) {
            models.push(model);
        }
    }
    // If discovery succeeded with no configured ids and the list was all filtered out, nothing
    // to show; if discovery was skipped/failed and no configured ids exist, nothing to show.
    models.sort_by(|a, b| a.provider_model_id.cmp(&b.provider_model_id));
    if models.len() > MAX_MODELS {
        models.truncate(MAX_MODELS);
    }

    let enabled = config_ok && has_key;
    CatalogProvider {
        id,
        name,
        kind: provider_kind(input.kind),
        base_url,
        auth: auth_kind(input.kind),
        remote,
        local,
        enabled,
        has_key,
        models,
        error,
    }
}

/// Build the normalized catalog: local Ollama first (id `ollama`), then each cloud provider in
/// input order. Provider failures are reported per provider and in `diagnostics` rather than
/// failing the whole call.
pub async fn catalog_for(
    state: &AppState,
    inputs: &[CloudProviderInput],
) -> Result<ProviderCatalog, AppError> {
    let mut diagnostics = Vec::new();
    let mut providers = Vec::with_capacity(inputs.len() + 1);
    providers.push(local_provider(state, &mut diagnostics).await);
    for input in inputs {
        providers.push(cloud_provider(state, input, &mut diagnostics).await);
    }
    Ok(ProviderCatalog {
        providers,
        diagnostics,
        generated_at: chrono::Utc::now().to_rfc3339(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_openai_envelope_sorted_and_deduped() {
        let body = br#"{"data":[{"id":"zeta"},{"id":"alpha"},{"id":"zeta"}]}"#;
        assert_eq!(
            parse_models(ProviderKind::Openai, body).unwrap(),
            ["alpha", "zeta"]
        );
    }

    #[test]
    fn reads_the_same_envelope_for_anthropic() {
        let body = br#"{"data":[{"id":"claude-sonnet-4-5"},{"id":"claude-haiku-4-5"}]}"#;
        assert_eq!(
            parse_models(ProviderKind::Anthropic, body).unwrap().len(),
            2
        );
    }

    #[test]
    fn rejects_a_body_that_is_not_a_model_list() {
        for body in [
            &b"not json"[..],
            br#"{"error":{"message":"nope"}}"#,
            br#"{"data":"x"}"#,
        ] {
            assert!(
                parse_models(ProviderKind::Openai, body).is_err(),
                "{:?}",
                body
            );
        }
    }

    #[test]
    fn skips_non_string_ids_and_caps_the_result() {
        let mut ids = String::new();
        for i in 0..(MAX_MODELS + 20) {
            if i > 0 {
                ids.push(',');
            }
            ids.push_str(&format!("{{\"id\":\"m{i:04}\"}}"));
        }
        let body = format!("{{\"data\":[{ids},{{\"id\":7}},{{}},{{\"id\":\"\"}}]}}");
        let got = parse_models(ProviderKind::Openai, body.as_bytes()).unwrap();
        assert_eq!(got.len(), MAX_MODELS);
        assert!(
            got.iter()
                .all(|id| !id.is_empty() && id.len() <= MAX_MODEL_ID)
        );
    }

    #[test]
    fn parses_openrouter_and_litellm_limit_and_modality_fields() {
        let body = json!({
            "data": [
                {
                    "id": "openai/gpt-4o-mini",
                    "context_length": 128000,
                    "max_output_tokens": 16384,
                    "top_provider": { "max_completion_tokens": 16000 },
                    "architecture": { "input_modalities": ["text", "image"] },
                    "supported_parameters": ["tools", "reasoning_effort"],
                    "reasoning": { "supported_efforts": ["low", "high"], "default_effort": "high" }
                },
                {
                    "id": "acme/embed-1",
                    "model_info": { "mode": "embedding", "max_input_tokens": 8192 },
                    "type": "embedding"
                }
            ]
        });
        let models = parse_catalog_models(
            ProviderKind::Openai,
            "https://openrouter.ai/api/v1",
            "cp-1",
            body.to_string().as_bytes(),
        )
        .unwrap();
        assert_eq!(models.len(), 2);
        let mini = models
            .iter()
            .find(|m| m.provider_model_id == "openai/gpt-4o-mini")
            .unwrap();
        assert_eq!(mini.id, "cloud:cp-1:openai/gpt-4o-mini");
        assert_eq!(mini.context_max, Some(128_000));
        assert_eq!(mini.max_output_tokens, Some(16_384));
        assert!(mini.capabilities.completion);
        assert!(mini.capabilities.vision);
        assert!(mini.capabilities.tools);
        assert!(mini.capabilities.thinking);
        assert_eq!(mini.thinking_values, vec![json!("low"), json!("high")]);
        assert_eq!(mini.thinking_default, Some(json!("high")));

        let embed = models
            .iter()
            .find(|m| m.provider_model_id == "acme/embed-1")
            .unwrap();
        assert!(!embed.capabilities.completion);
        assert!(embed.capabilities.embeddings);
        assert_eq!(embed.context_max, Some(8192));
    }

    #[test]
    fn plain_list_merges_known_provider_metadata() {
        let body = br#"{"data":[{"id":"openai/gpt-oss-20b"},{"id":"openai/gpt-oss-safeguard-20b"},{"id":"custom-local"}]}"#;
        let models = parse_catalog_models(
            ProviderKind::Openai,
            "https://api.groq.com/openai/v1",
            "cp-groq",
            body,
        )
        .unwrap();
        let guarded = models
            .iter()
            .find(|m| m.provider_model_id == "openai/gpt-oss-safeguard-20b")
            .unwrap();
        assert_eq!(guarded.context_max, Some(131_072));
        assert_eq!(guarded.max_output_tokens, Some(32_768));
        assert!(guarded.capabilities.tools);
        assert!(guarded.capabilities.thinking);
        assert!(!guarded.capabilities.vision);

        let custom = models
            .iter()
            .find(|m| m.provider_model_id == "custom-local")
            .unwrap();
        assert_eq!(custom.context_max, None);
        assert!(custom.capabilities.completion);

        let anthropic = parse_catalog_models(
            ProviderKind::Anthropic,
            "https://api.anthropic.com/v1",
            "cp-ant",
            br#"{"data":[{"id":"claude-sonnet-4-5","display_name":"Claude Sonnet 4.5"}]}"#,
        )
        .unwrap();
        assert_eq!(anthropic.len(), 1);
        assert_eq!(anthropic[0].display_name, "Claude Sonnet 4.5");
        assert_eq!(anthropic[0].context_max, Some(200_000));
        assert_eq!(anthropic[0].max_output_tokens, Some(64_000));
        assert!(anthropic[0].capabilities.vision);
        assert!(anthropic[0].capabilities.thinking);
    }

    #[test]
    fn configured_models_without_discovery_keep_known_context() {
        let parsed = build_cloud_model(
            "cp-groq",
            ProviderKind::Openai,
            "https://api.groq.com/openai/v1",
            "openai/gpt-oss-120b",
            None,
        );
        assert_eq!(parsed.context_max, Some(131_072));
        assert_eq!(parsed.id, "cloud:cp-groq:openai/gpt-oss-120b");
        let unknown = build_cloud_model(
            "cp-custom",
            ProviderKind::Openai,
            "http://localhost:8000/v1",
            "my-model",
            None,
        );
        assert_eq!(unknown.context_max, None);
        assert_eq!(unknown.max_input_tokens, None);
    }

    #[test]
    fn trims_ids_and_dedupes_configured_models() {
        let ids = vec![
            " a ".into(),
            "a".into(),
            "".into(),
            "b".into(),
            "x".repeat(MAX_MODEL_ID + 20),
        ];
        let out = parse_configured_model_ids(&ids);
        assert_eq!(out.len(), 3);
        assert_eq!(out[0], "a");
        assert_eq!(out[1], "b");
        assert_eq!(out[2].len(), MAX_MODEL_ID);
    }
}
