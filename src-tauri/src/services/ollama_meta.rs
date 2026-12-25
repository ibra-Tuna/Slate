//! Ollama metadata client (Task 0.3): version, `/api/tags`, `/api/show`, `/api/ps`,
//! unload. All traffic goes through `HttpEgress`.
//!
//! Wire shapes verified against docs.ollama.com/openapi.yaml (2026-12):
//! - `GET  /api/version` → `{ version }`
//! - `GET  /api/tags`    → `{ models: [{ name, model, modified_at, size, digest, details{format,family,families,parameter_size,quantization_level} }] }`
//! - `POST /api/show {model}` → `{ capabilities[], model_info{"<arch>.context_length",...}, details, thinking?{values[], default} , ... }`
//! - `GET  /api/ps`      → `{ models: [{ name, model, size, size_vram, context_length, expires_at, digest, details }] }`
//! - `POST /api/generate {model, keep_alive:0}` unloads.
//! - errors: non-2xx with `{ "error": "..." }`; 404 for unknown models.

use std::sync::{Arc, RwLock};

use reqwest::{Response, StatusCode};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};

use crate::error::{AppError, redact_credentials};
use crate::models::{ModelCapabilities, ModelDetails, ModelSummary, RunningModel};
use crate::services::http_egress::{HttpEgress, META_TIMEOUT};
use crate::services::provider::{MAX_REPLY_BYTES, read_body_limited};

/// Minimum Ollama version (roadmap §1 said 0.40; lowered, see below).
// Thinking support (`think` + /api/show thinking fields) landed in Ollama 0.9.0. The roadmap's 0.40 floor
// would reject current daemons (0.1x-0.3x versions are current as of Dec 2026).
pub const MIN_OLLAMA_VERSION: (u64, u64, u64) = (0, 9, 0);

/// Alias of the default chat model.
pub const DEFAULT_CHAT_MODEL: &str = "slate-chat";

/// Unloading may have to wait for an in-flight generation to release the runner.
const UNLOAD_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

/// Shared metadata client. Cheap to clone; the egress can be swapped when the
/// user changes `ollamaBaseUrl` / `allowRemoteOllama`.
#[derive(Debug, Clone)]
pub struct OllamaMeta {
    egress: Arc<RwLock<Arc<HttpEgress>>>,
}

impl OllamaMeta {
    pub fn new(egress: HttpEgress) -> Self {
        Self {
            egress: Arc::new(RwLock::new(Arc::new(egress))),
        }
    }

    /// Current egress (the stream bridge in Task 1.3 uses the same one).
    pub fn egress(&self) -> Arc<HttpEgress> {
        self.egress
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    /// Swap the egress after a settings change.
    pub fn reconfigure(&self, egress: HttpEgress) {
        *self.egress.write().unwrap_or_else(|p| p.into_inner()) = Arc::new(egress);
    }

    /// Whether the configured Ollama endpoint is on this machine.
    pub fn ollama_is_loopback(&self) -> bool {
        self.egress().ollama_is_loopback()
    }

    /// `true` iff `/api/version` answers 2xx within `timeout`.
    pub async fn ping(&self, timeout: std::time::Duration) -> bool {
        let egress = self.egress();
        let Ok((client, url)) = egress.ollama("api/version") else {
            return false;
        };
        matches!(client.get(url).timeout(timeout).send().await, Ok(r) if r.status().is_success())
    }

    /// `health_check` command: daemon reachable.
    pub async fn health_check(&self) -> bool {
        self.ping(std::time::Duration::from_secs(2)).await
    }

    pub async fn version(&self) -> Result<String, AppError> {
        #[derive(Deserialize)]
        struct V {
            version: String,
        }
        let v: V = self.get_json("api/version").await?;
        Ok(v.version)
    }

    /// `Config` error when the daemon is older than `MIN_OLLAMA_VERSION`.
    pub async fn check_version(&self) -> Result<String, AppError> {
        let v = self.version().await?;
        match parse_version(&v) {
            Some(parsed) if parsed < MIN_OLLAMA_VERSION => Err(AppError::Config(format!(
                "Ollama {v} is too old; Slate needs {}.{}.{} or newer",
                MIN_OLLAMA_VERSION.0, MIN_OLLAMA_VERSION.1, MIN_OLLAMA_VERSION.2
            ))),
            // unparsable (dev builds such as "0.0.0" are caught above; custom strings pass)
            _ => Ok(v),
        }
    }

    pub async fn list_models(&self) -> Result<Vec<ModelSummary>, AppError> {
        Ok(self
            .list_tagged_models()
            .await?
            .into_iter()
            .map(|tag| tag.summary)
            .collect())
    }

    /// `/api/tags` summaries with their content digest, for digest-aware catalog caches.
    pub async fn list_tagged_models(&self) -> Result<Vec<TaggedModel>, AppError> {
        let tags: WireTags = self.get_json("api/tags").await?;
        let mut models: Vec<TaggedModel> = tags
            .models
            .into_iter()
            .map(|t| {
                let digest = t
                    .digest
                    .as_deref()
                    .map(str::trim)
                    .filter(|d| !d.is_empty())
                    .map(str::to_string);
                TaggedModel {
                    summary: map_tag(t),
                    digest,
                }
            })
            .collect();
        // The default chat alias leads the list (stable: the rest keep Ollama's order).
        models.sort_by_key(|m| !is_default_chat(&m.summary.name));
        Ok(models)
    }

    pub async fn show_model(&self, model: &str) -> Result<ModelCapabilities, AppError> {
        let model = validate_model_name(model)?;
        let egress = self.egress();
        let (client, url) = egress.ollama("api/show")?;
        let resp = client
            .post(url)
            .timeout(META_TIMEOUT)
            .json(&json!({ "model": model }))
            .send()
            .await?;
        let show: WireShow = read_json(resp, Some(model)).await?;
        Ok(map_show(model, show))
    }

    pub async fn list_running_models(&self) -> Result<Vec<RunningModel>, AppError> {
        let ps: WirePs = self.get_json("api/ps").await?;
        Ok(ps.models.into_iter().map(map_ps).collect())
    }

    /// `POST /api/generate { model, keep_alive: 0 }` (no prompt → load/unload only).
    pub async fn unload_model(&self, model: &str) -> Result<(), AppError> {
        let model = validate_model_name(model)?;
        let egress = self.egress();
        let (client, url) = egress.ollama("api/generate")?;
        let resp = client
            .post(url)
            .timeout(UNLOAD_TIMEOUT)
            .json(&json!({ "model": model, "keep_alive": 0, "stream": false }))
            .send()
            .await?;
        let _: Value = read_json(resp, Some(model)).await?;
        Ok(())
    }

    async fn get_json<T: DeserializeOwned>(&self, path: &str) -> Result<T, AppError> {
        let egress = self.egress();
        let (client, url) = egress.ollama(path)?;
        let resp = client.get(url).timeout(META_TIMEOUT).send().await?;
        read_json(resp, None).await
    }
}

/// Helpers over the plain `ModelCapabilities` contract type.
pub trait CapabilityExt {
    fn has_capability(&self, cap: &str) -> bool;
    fn supports_tools(&self) -> bool {
        self.has_capability("tools")
    }
    fn supports_vision(&self) -> bool {
        self.has_capability("vision")
    }
    fn supports_thinking(&self) -> bool {
        self.has_capability("thinking")
    }
    fn supports_completion(&self) -> bool {
        self.has_capability("completion")
    }
    /// The thinking toggle is shown iff some value other than `false` is accepted.
    /// `values: [false]` means "no thinking" (roadmap §1).
    fn thinking_toggle_visible(&self) -> bool;
}

impl CapabilityExt for ModelCapabilities {
    fn has_capability(&self, cap: &str) -> bool {
        self.capabilities
            .iter()
            .any(|c| c.eq_ignore_ascii_case(cap))
    }
    fn thinking_toggle_visible(&self) -> bool {
        self.thinking_values
            .iter()
            .any(|v| v != &Value::Bool(false))
    }
}

// ---------------------------------------------------------------- wire types

#[derive(Debug, Deserialize, Default)]
struct WireDetails {
    #[serde(default)]
    format: Option<String>,
    #[serde(default)]
    family: Option<String>,
    #[serde(default)]
    families: Option<Vec<String>>,
    #[serde(default)]
    parameter_size: Option<String>,
    #[serde(default)]
    quantization_level: Option<String>,
}

impl From<WireDetails> for ModelDetails {
    fn from(d: WireDetails) -> Self {
        ModelDetails {
            format: non_empty(d.format),
            family: non_empty(d.family),
            families: d.families.unwrap_or_default(),
            parameter_size: non_empty(d.parameter_size),
            quantization_level: non_empty(d.quantization_level),
        }
    }
}

#[derive(Debug, Deserialize)]
struct WireTags {
    #[serde(default)]
    models: Vec<WireTag>,
}

#[derive(Debug, Deserialize)]
struct WireTag {
    #[serde(default)]
    name: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    modified_at: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    digest: Option<String>,
    #[serde(default)]
    details: Option<WireDetails>,
    /// Ollama cloud model host (`remote_host`) and remote model name (AI-3).
    #[serde(default)]
    remote_host: Option<String>,
    #[serde(default)]
    remote_model: Option<String>,
}

/// One `/api/tags` entry with its content digest (used by digest-aware discovery caches).
#[derive(Debug, Clone, PartialEq)]
pub struct TaggedModel {
    pub summary: ModelSummary,
    pub digest: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WireThinking {
    #[serde(default)]
    values: Vec<Value>,
    #[serde(default)]
    default: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct WireShow {
    #[serde(default)]
    capabilities: Vec<String>,
    #[serde(default)]
    model_info: Option<Map<String, Value>>,
    #[serde(default)]
    details: Option<WireDetails>,
    #[serde(default)]
    thinking: Option<WireThinking>,
}

#[derive(Debug, Deserialize)]
struct WirePs {
    #[serde(default)]
    models: Vec<WirePsModel>,
}

#[derive(Debug, Deserialize)]
struct WirePsModel {
    #[serde(default)]
    name: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    size_vram: u64,
    #[serde(default)]
    context_length: Option<u64>,
    #[serde(default)]
    expires_at: Option<String>,
}

// ---------------------------------------------------------------- mapping (pure)

fn non_empty(s: Option<String>) -> Option<String> {
    s.filter(|v| !v.trim().is_empty())
}

fn pick_name(name: String, model: String) -> String {
    if name.is_empty() { model } else { name }
}

fn map_tag(t: WireTag) -> ModelSummary {
    let name = pick_name(t.name, t.model);
    let remote_host = non_empty(t.remote_host).or_else(|| {
        crate::services::model_roles::is_ollama_cloud_name(&name).then(|| "ollama.com".to_string())
    });
    ModelSummary {
        name,
        modified_at: t.modified_at,
        size_bytes: t.size,
        details: t.details.map(Into::into).unwrap_or_default(),
        remote_host,
        remote_model: non_empty(t.remote_model),
    }
}

fn map_show(name: &str, s: WireShow) -> ModelCapabilities {
    let capabilities: Vec<String> = s
        .capabilities
        .into_iter()
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let has_thinking = capabilities.iter().any(|c| c == "thinking");
    let (thinking_values, thinking_default) = match s.thinking {
        Some(t) => (t.values, t.default.filter(|v| !v.is_null())),
        // Older daemons advertise the capability without the values/default block:
        // plain boolean think is the only thing they accept.
        None if has_thinking => (vec![Value::Bool(false), Value::Bool(true)], None),
        None => (Vec::new(), None),
    };
    let details: ModelDetails = s.details.map(Into::into).unwrap_or_default();
    ModelCapabilities {
        name: name.to_string(),
        capabilities,
        thinking_values,
        thinking_default,
        max_context_length: s
            .model_info
            .as_ref()
            .and_then(context_length_from_model_info),
        fit_context: None,
        parameter_size: details.parameter_size,
        quantization_level: details.quantization_level,
    }
}

/// `model_info` holds `"<arch>.context_length"`. Prefer the key for
/// `general.architecture`; otherwise the largest top-level `*.context_length`.
pub fn context_length_from_model_info(info: &Map<String, Value>) -> Option<u64> {
    let as_u64 = |v: &Value| {
        v.as_u64()
            .or_else(|| v.as_f64().filter(|f| *f >= 1.0).map(|f| f as u64))
    };
    if let Some(arch) = info.get("general.architecture").and_then(Value::as_str)
        && let Some(n) = info.get(&format!("{arch}.context_length")).and_then(as_u64)
    {
        return Some(n);
    }
    info.iter()
        .filter(|(k, _)| k.ends_with(".context_length") && k.matches('.').count() == 1)
        .filter_map(|(_, v)| as_u64(v))
        .max()
}

/// Maps `/api/ps` size/size_vram into the factual residency fields.
///
/// - `fully_on_gpu` / `fits_vram`: true only when the daemon reported a non-zero model size
///   and at least that many bytes are in VRAM (`size_vram >= size`).
/// - `offload_bytes`: bytes backed by host RAM (`size - size_vram`, floored at 0). A loaded
///   CPU-only model (`size_vram == 0`, `size > 0`) therefore reports `offload_bytes == size`.
/// - Unknown residency (`size == 0`) never claims to be on GPU.
fn map_ps(p: WirePsModel) -> RunningModel {
    let fully_on_gpu = p.size > 0 && p.size_vram >= p.size;
    RunningModel {
        name: pick_name(p.name, p.model),
        size_bytes: p.size,
        size_vram_bytes: p.size_vram,
        context_length: p
            .context_length
            .map(|c| c.min(u32::MAX as u64) as u32)
            .unwrap_or(0),
        expires_at: p.expires_at.unwrap_or_default(),
        fully_on_gpu,
        offload_bytes: p.size.saturating_sub(p.size_vram),
        fits_vram: fully_on_gpu,
    }
}

/// Parse `"0.40.13"`, `"v0.41.0-rc2"` → `(0, 40, 13)`.
pub fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let core = v.trim().trim_start_matches('v');
    let core = core.split(['-', '+', ' ']).next()?;
    let mut parts = core.split('.').map(|p| p.parse::<u64>());
    let major = parts.next()?.ok()?;
    let minor = parts.next().unwrap_or(Ok(0)).ok()?;
    let patch = parts.next().unwrap_or(Ok(0)).ok()?;
    Some((major, minor, patch))
}

pub fn validate_model_name(model: &str) -> Result<&str, AppError> {
    let m = model.trim();
    if m.is_empty() {
        return Err(AppError::Config("model name is empty".into()));
    }
    if m.len() > 512 || m.chars().any(char::is_control) {
        return Err(AppError::Config("model name is invalid".into()));
    }
    Ok(m)
}

/// `slate-chat` (any tag): the model the chat UI selects by default.
pub fn is_default_chat(name: &str) -> bool {
    name == DEFAULT_CHAT_MODEL
        || name
            .strip_prefix(DEFAULT_CHAT_MODEL)
            .is_some_and(|t| t.starts_with(':'))
}

/// Map a non-2xx Ollama response (`{"error": "..."}`) to `AppError`.
pub fn map_error_status(status: StatusCode, body: &str, model: Option<&str>) -> AppError {
    let msg = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.get("error").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_else(|| {
            body.chars()
                .take(300)
                .collect::<String>()
                .trim()
                .to_string()
        });
    let msg = redact_credentials(&msg);
    let lower = msg.to_ascii_lowercase();
    if status == StatusCode::NOT_FOUND
        || (model.is_some()
            && lower.contains("not found")
            && (lower.contains("model") || lower.contains("pull")))
    {
        let m = model.map(|m| format!("{m}: ")).unwrap_or_default();
        return AppError::ModelNotFound(if msg.is_empty() {
            format!("{m}not found")
        } else {
            format!("{m}{msg}")
        });
    }
    let detail = if msg.is_empty() {
        status.to_string()
    } else {
        format!("{status}: {msg}")
    };
    match status {
        StatusCode::SERVICE_UNAVAILABLE | StatusCode::BAD_GATEWAY | StatusCode::GATEWAY_TIMEOUT => {
            AppError::OllamaUnavailable(detail)
        }
        _ => AppError::Http(format!("Ollama returned {detail}")),
    }
}

async fn read_json<T: DeserializeOwned>(
    resp: Response,
    model: Option<&str>,
) -> Result<T, AppError> {
    let status = resp.status();
    // SEC-9: bounded read instead of `resp.text()` collecting an unbounded reply.
    let bytes = read_body_limited(resp, MAX_REPLY_BYTES).await?;
    let body = String::from_utf8_lossy(&bytes);
    if !status.is_success() {
        return Err(map_error_status(status, &body, model));
    }
    serde_json::from_str(&body)
        .map_err(|e| AppError::Http(format!("unexpected Ollama response: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_parsing() {
        assert_eq!(parse_version("0.40.13"), Some((0, 40, 13)));
        assert_eq!(parse_version("v0.41.0-rc2"), Some((0, 41, 0)));
        assert_eq!(parse_version("0.5"), Some((0, 5, 0)));
        assert_eq!(parse_version("garbage"), None);
        assert!(parse_version("0.8.0").unwrap() < MIN_OLLAMA_VERSION);
        assert!(parse_version("0.34.3").unwrap() >= MIN_OLLAMA_VERSION);
    }

    #[test]
    fn context_length_prefers_architecture_key() {
        let info: Map<String, Value> = serde_json::from_value(json!({
            "general.architecture": "qwen35",
            "qwen35.context_length": 262144,
            "clip.vision.context_length": 999999,
            "other.context_length": 8192
        }))
        .unwrap();
        assert_eq!(context_length_from_model_info(&info), Some(262144));
        let info: Map<String, Value> = serde_json::from_value(
            json!({"gemma4.context_length": 131072, "clip.vision.context_length": 999999}),
        )
        .unwrap();
        assert_eq!(context_length_from_model_info(&info), Some(131072));
        assert_eq!(context_length_from_model_info(&Map::new()), None);
    }

    #[test]
    fn thinking_fallback_for_old_daemons() {
        let show: WireShow =
            serde_json::from_value(json!({"capabilities":["completion","thinking"]})).unwrap();
        let caps = map_show("m", show);
        assert_eq!(caps.thinking_values, vec![json!(false), json!(true)]);
        let show: WireShow =
            serde_json::from_value(json!({"capabilities":["completion"]})).unwrap();
        let caps = map_show("m", show);
        assert!(caps.thinking_values.is_empty());
        assert!(!caps.thinking_toggle_visible());
    }

    #[test]
    fn named_thinking_levels() {
        let show: WireShow = serde_json::from_value(json!({
            "capabilities":["completion","thinking","tools"],
            "thinking":{"values":["low","medium","high"],"default":"medium"}
        }))
        .unwrap();
        let caps = map_show("gpt-oss:20b", show);
        assert_eq!(
            caps.thinking_values,
            vec![json!("low"), json!("medium"), json!("high")]
        );
        assert_eq!(caps.thinking_default, Some(json!("medium")));
        assert!(caps.thinking_toggle_visible());
    }

    #[test]
    fn error_mapping() {
        let e = map_error_status(
            StatusCode::NOT_FOUND,
            r#"{"error":"model 'x' not found"}"#,
            Some("x"),
        );
        assert!(matches!(e, AppError::ModelNotFound(_)), "{e:?}");
        let e = map_error_status(
            StatusCode::INTERNAL_SERVER_ERROR,
            r#"{"error":"boom"}"#,
            None,
        );
        assert_eq!(
            e,
            AppError::Http("Ollama returned 500 Internal Server Error: boom".into())
        );
        let e = map_error_status(StatusCode::SERVICE_UNAVAILABLE, "", None);
        assert!(matches!(e, AppError::OllamaUnavailable(_)));
    }

    fn ps(name: &str, size: u64, size_vram: u64) -> WirePsModel {
        WirePsModel {
            name: name.into(),
            model: String::new(),
            size,
            size_vram,
            context_length: None,
            expires_at: None,
        }
    }

    #[test]
    fn ps_residency_maps_size_and_size_vram_factually() {
        let full = map_ps(ps("full", 100, 100));
        assert!(full.fully_on_gpu && full.fits_vram);
        assert_eq!(full.offload_bytes, 0);

        // size_vram above size (older daemons / rounding) is still fully on GPU, never negative RAM.
        let rounded = map_ps(ps("rounded", 100, 120));
        assert!(rounded.fully_on_gpu && rounded.fits_vram);
        assert_eq!(rounded.offload_bytes, 0);

        let partial = map_ps(ps("partial", 100, 60));
        assert!(!partial.fully_on_gpu && !partial.fits_vram);
        assert_eq!(partial.offload_bytes, 40);

        let cpu_only = map_ps(WirePsModel {
            name: "cpu".into(),
            model: String::new(),
            size: 10,
            size_vram: 0,
            context_length: None,
            expires_at: None,
        });
        assert!(!cpu_only.fully_on_gpu && !cpu_only.fits_vram);
        assert_eq!(cpu_only.offload_bytes, 10);
        assert_eq!(cpu_only.context_length, 0);

        let unknown = map_ps(ps("unknown", 0, 0));
        assert!(!unknown.fully_on_gpu && !unknown.fits_vram);
        assert_eq!(unknown.offload_bytes, 0);
    }
}
