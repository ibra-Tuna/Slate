//! Ollama metadata client (Task 0.3): version, `/api/tags`, `/api/show`, `/api/ps`,
//! unload. All traffic goes through `HttpEgress`.
//!
//! Wire shapes verified against docs.ollama.com/openapi.yaml (2026-12):
//! - `GET  /api/version` → `{ version }`
//! - `GET  /api/tags`    → `{ models: [{ name, model, modified_at, size, digest, details{format,family,families,parameter_size,quantization_level} }] }`
//! - `POST /api/show {model}` → `{ capabilities[], model_info{"<arch>.context_length",...}, details, thinking?{values[], default} , ... }`
//! - `GET  /api/ps`      → `{ models: [{ name, model, size, size_vram, context_length, expires_at, digest, details }] }`
//! - `POST /api/generate {model, keep_alive:0}` unloads; `{model, prompt:"", stream:false}` loads.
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

/// Alias of the default chat model (one multimodal model for chat, tools and vision).
pub const DEFAULT_CHAT_MODEL: &str = "slate-unified";

/// Unloading may have to wait for an in-flight generation to release the runner.
const UNLOAD_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);
/// Loading a model can take a while on a cold disk/GPU.
const WARM_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(180);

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
        Ok(self.show_model_with_profile(model, None).await?.0)
    }

    /// `/api/show` plus the KV/model-size profile used to recompute `fit_context` when the
    /// GPU free-VRAM sample changes.
    pub async fn show_model_with_profile(
        &self,
        model: &str,
        free_vram: Option<u64>,
    ) -> Result<(ModelCapabilities, Option<FitProfile>), AppError> {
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
        Ok(map_show(model, show, free_vram))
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

    /// `POST /api/generate { model, prompt: "", keep_alive?, stream: false }` loads and warms a
    /// model without generating tokens. `keep_alive` follows Ollama's wire rules: numeric values
    /// (`0`, `-1`, seconds) are JSON numbers and durations (`30m`, `2h`) are strings.
    pub async fn warm_model(&self, model: &str, keep_alive: Option<&str>) -> Result<(), AppError> {
        let model = validate_model_name(model)?;
        let mut body = json!({ "model": model, "prompt": "", "stream": false });
        if let Some(value) = keep_alive.and_then(crate::services::request_builder::keep_alive_value)
        {
            body["keep_alive"] = value;
        }
        let egress = self.egress();
        let (client, url) = egress.ollama("api/generate")?;
        let resp = client
            .post(url)
            .timeout(WARM_TIMEOUT)
            .json(&body)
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

fn map_show(
    name: &str,
    s: WireShow,
    free_vram: Option<u64>,
) -> (ModelCapabilities, Option<FitProfile>) {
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
    let max_context_length = s
        .model_info
        .as_ref()
        .and_then(context_length_from_model_info);
    let profile = s
        .model_info
        .as_ref()
        .and_then(|info| fit_profile_from_info(info, s.details.as_ref()));
    let fit_context = profile
        .as_ref()
        .and_then(|p| fit_context_from_profile(p, free_vram, max_context_length));
    let details: ModelDetails = s.details.map(Into::into).unwrap_or_default();
    let caps = ModelCapabilities {
        name: name.to_string(),
        capabilities,
        thinking_values,
        thinking_default,
        max_context_length,
        fit_context,
        parameter_size: details.parameter_size,
        quantization_level: details.quantization_level,
    };
    (caps, profile)
}

/// Model-size + KV-cache cost per token derived from `/api/show` metadata. Stored beside the
/// cached capabilities so `fit_context` can be refreshed against a fresh GPU sample.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FitProfile {
    pub bytes_per_token: u64,
    pub model_bytes: u64,
}

pub const FIT_MIN_CONTEXT: u32 = 2048;
pub const FIT_HEADROOM: f64 = 0.20;
pub const FIT_OVERHEAD_BYTES: u64 = 256 * 1024 * 1024;

fn as_positive_f64(v: &Value) -> Option<f64> {
    v.as_u64()
        .map(|n| n as f64)
        .or_else(|| v.as_f64().filter(|f| f.is_finite() && *f > 0.0))
}

fn info_number(info: &Map<String, Value>, arch: &str, suffix: &str) -> Option<f64> {
    let key = format!("{arch}.{suffix}");
    let v = info.get(&key).or_else(|| info.get(suffix)).or_else(|| {
        info.iter()
            .find(|(k, _)| k.ends_with(&format!(".{suffix}")))
            .map(|(_, v)| v)
    })?;
    match v {
        Value::Array(values) => {
            let nums: Vec<f64> = values.iter().filter_map(as_positive_f64).collect();
            if nums.is_empty() {
                None
            } else {
                Some(nums.iter().sum::<f64>() / nums.len() as f64)
            }
        }
        other => as_positive_f64(other),
    }
}

fn parameter_count_from_size(label: &str) -> Option<f64> {
    let s = label.trim();
    let split = s.find(|c: char| !(c.is_ascii_digit() || c == '.'))?;
    let number: f64 = s[..split].parse().ok()?;
    let unit = s[split..].trim().to_ascii_uppercase();
    let scale = if unit.starts_with('T') {
        1e12
    } else if unit.starts_with('B') {
        1e9
    } else if unit.starts_with('M') {
        1e6
    } else if unit.starts_with('K') {
        1e3
    } else {
        return None;
    };
    (number > 0.0).then_some(number * scale)
}

fn bytes_per_parameter(quantization: Option<&str>) -> f64 {
    let q = quantization.unwrap_or("").trim().to_ascii_uppercase();
    if q.starts_with("IQ4") || q.starts_with("Q4") {
        0.58
    } else if q.starts_with("Q5") {
        0.72
    } else if q.starts_with("Q6") {
        0.85
    } else if q.starts_with("Q8") {
        1.10
    } else if q.starts_with("F16") || q.starts_with("BF16") {
        2.0
    } else if q.starts_with("F32") {
        4.0
    } else {
        0.75
    }
}

/// Derives KV bytes/token and approximate weight bytes from `/api/show` metadata. Returns
/// `None` when the metadata needed for a truthful fit estimate is incomplete.
fn fit_profile_from_info(
    info: &Map<String, Value>,
    details: Option<&WireDetails>,
) -> Option<FitProfile> {
    let arch = info
        .get("general.architecture")
        .and_then(Value::as_str)
        .unwrap_or("");
    let layers = info_number(info, arch, "block_count")
        .or_else(|| info_number(info, arch, "num_hidden_layers"))?;
    let head_count = info_number(info, arch, "attention.head_count")?;
    let kv_heads = info_number(info, arch, "attention.head_count_kv").unwrap_or(head_count);
    let embedding = info_number(info, arch, "embedding_length");
    let key_len = info_number(info, arch, "attention.key_length")
        .or_else(|| embedding.map(|e| e / head_count))?;
    let value_len = info_number(info, arch, "attention.value_length").unwrap_or(key_len);
    let bytes_per_token = layers * kv_heads * (key_len + value_len) * 2.0;
    if !bytes_per_token.is_finite() || bytes_per_token < 1.0 {
        return None;
    }
    let params = info_number(info, arch, "parameter_count").or_else(|| {
        details
            .and_then(|d| d.parameter_size.as_deref())
            .and_then(parameter_count_from_size)
    })?;
    let model_bytes = (params
        * bytes_per_parameter(details.and_then(|d| d.quantization_level.as_deref())))
    .ceil();
    if !model_bytes.is_finite() || model_bytes <= 0.0 {
        return None;
    }
    Some(FitProfile {
        bytes_per_token: bytes_per_token.ceil().min(u64::MAX as f64) as u64,
        model_bytes: model_bytes.min(u64::MAX as f64) as u64,
    })
}

/// Max context tokens that fit in `budget_vram` (available VRAM for this model, excluding other
/// apps; includes the model's own resident VRAM when it is already loaded) with safety headroom
/// reserved for weights, compute buffers and the rest of the desktop. Rounded down to 1 KiB and
/// never below [`FIT_MIN_CONTEXT`].
pub fn fit_context_from_profile(
    profile: &FitProfile,
    budget_vram: Option<u64>,
    max_context: Option<u64>,
) -> Option<u32> {
    let free = budget_vram?;
    let ceiling = max_context
        .filter(|m| *m >= FIT_MIN_CONTEXT as u64)
        .map(|m| m.min(u32::MAX as u64) as u32);
    let usable = (free as f64 * (1.0 - FIT_HEADROOM)
        - profile.model_bytes as f64
        - FIT_OVERHEAD_BYTES as f64)
        .max(0.0);
    let raw = (usable / profile.bytes_per_token.max(1) as f64).floor();
    let ceiling = ceiling.unwrap_or(u32::MAX);
    let tokens = raw.max(FIT_MIN_CONTEXT as f64).min(ceiling as f64);
    let rounded = ((tokens / 1024.0).floor() * 1024.0)
        .max(FIT_MIN_CONTEXT as f64)
        .min(ceiling as f64);
    Some(rounded as u32)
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

/// `slate-unified` (any tag) and, during the compatibility window, the legacy `slate-chat`
/// alias (any tag): the models the chat UI prefers by default.
pub fn is_default_chat(name: &str) -> bool {
    [DEFAULT_CHAT_MODEL, "slate-chat"]
        .iter()
        .any(|alias| name == *alias || name.strip_prefix(alias).is_some_and(|t| t.starts_with(':')))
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
    fn default_chat_alias_covers_unified_and_legacy_slate_chat() {
        assert!(is_default_chat("slate-unified"));
        assert!(is_default_chat("slate-unified:latest"));
        assert!(is_default_chat("slate-chat"));
        assert!(is_default_chat("slate-chat:latest"));
        assert!(!is_default_chat("slate-router:latest"));
        assert!(!is_default_chat("slate-chatty"));
    }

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
        let caps = map_show("m", show, None).0;
        assert_eq!(caps.thinking_values, vec![json!(false), json!(true)]);
        let show: WireShow =
            serde_json::from_value(json!({"capabilities":["completion"]})).unwrap();
        let caps = map_show("m", show, None).0;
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
        let caps = map_show("gpt-oss:20b", show, None).0;
        assert_eq!(
            caps.thinking_values,
            vec![json!("low"), json!("medium"), json!("high")]
        );
        assert_eq!(caps.thinking_default, Some(json!("medium")));
        assert!(caps.thinking_toggle_visible());
    }

    #[test]
    fn fit_is_stable_when_the_model_is_already_resident() {
        let profile = FitProfile {
            bytes_per_token: 32 * 8 * 256 * 2,
            model_bytes: 2_400_000_000,
        };
        let total: u64 = 6 * 1024 * 1024 * 1024;
        let max_ctx = Some(131_072);
        let unloaded = fit_context_from_profile(&profile, Some(total), max_ctx).unwrap();
        // While loaded, free VRAM excludes weights + KV for `unloaded`; the state budget adds
        // the model's resident VRAM back so auto-fit stays stable instead of collapsing.
        let kv = profile.bytes_per_token * unloaded as u64;
        let free_loaded = total.saturating_sub(profile.model_bytes + kv);
        let budget = free_loaded + profile.model_bytes + kv;
        let loaded = fit_context_from_profile(&profile, Some(budget), max_ctx).unwrap();
        assert_eq!(unloaded, loaded);
    }

    #[test]
    fn fit_context_caps_below_ceiling_from_metadata_and_free_vram() {
        let show: WireShow = serde_json::from_value(json!({
            "capabilities": ["completion"],
            "details": {"parameter_size": "4.0B", "quantization_level": "Q4_K_M"},
            "model_info": {
                "general.architecture": "qwen35",
                "qwen35.context_length": 262144,
                "qwen35.block_count": 32,
                "qwen35.attention.head_count": 32,
                "qwen35.attention.head_count_kv": 8,
                "qwen35.attention.key_length": 128,
                "qwen35.attention.value_length": 128
            }
        }))
        .unwrap();
        let (caps, profile) = map_show("slate-unified", show, Some(6 * 1024 * 1024 * 1024));
        let profile = profile.unwrap();
        assert_eq!(profile.bytes_per_token, 32 * 8 * 256 * 2);
        let fit = caps.fit_context.unwrap();
        assert!((FIT_MIN_CONTEXT..32768).contains(&fit), "{fit}");
        // Free VRAM unknown or missing metadata means no fabricated fit.
        let show2: WireShow = serde_json::from_value(json!({
            "details": {"parameter_size": "4.0B", "quantization_level": "Q4_K_M"},
            "model_info": {"general.architecture": "qwen35", "qwen35.block_count": 32}
        }))
        .unwrap();
        let (no_profile, prof) = map_show("m", show2, Some(6 * 1024 * 1024 * 1024));
        assert!(prof.is_none());
        assert_eq!(no_profile.fit_context, None);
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
