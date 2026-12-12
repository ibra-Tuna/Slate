//! Ollama `/api/chat` payload builder (Task 1.2).
//!
//! - `options.num_ctx` is always explicit: `effectiveContext = min(ceiling, model max, fit)`
//!   (roadmap §1 "Context length"); keeping it stable between turns keeps prefix caching.
//! - Frozen prefix: `{role:"system", content: SYSTEM_PROMPT}` first, tools as the frozen
//!   `TOOLS_JSON` (agent runs only). Dynamic `@file`/workspace context is appended to the
//!   **latest user message** only.
//! - `think` is the exact value `/api/show` advertises (`thinking.values`), or omitted.
//! - Images: the webview sends attachment ids; Rust base64-encodes the files here.
//! - History: assistant `thinking` and `tool_calls` are sent back; tool results go back as
//!   `role:"tool"` with `tool_name`.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use base64::Engine;
use serde_json::{Map, Value, json};

use crate::error::AppError;
use crate::models::{ApiMessage, ChatRequest, DEFAULT_CONTEXT_LENGTH, ModelCapabilities};
use crate::services::agent::prompt::{SYSTEM_PROMPT, TOOLS};
use crate::services::ollama_meta::CapabilityExt;
use crate::services::persistence::validate_id;

/// Smallest `num_ctx` Karen sends (the system prompt alone needs a few hundred tokens).
pub const MIN_NUM_CTX: u32 = 2048;
/// Largest attachment Rust will inline into a request.
pub const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

/// Reads attachment bytes by id (Task 2.4 owns the store; `FsAttachments` reads the folder).
pub trait AttachmentSource: Send + Sync {
    fn read(&self, id: &str) -> Result<Vec<u8>, AppError>;
}

/// `$APPLOCALDATA/attachments/<id>.<ext>`.
#[derive(Debug, Clone)]
pub struct FsAttachments {
    dir: PathBuf,
}

impl FsAttachments {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }
}

impl AttachmentSource for FsAttachments {
    fn read(&self, id: &str) -> Result<Vec<u8>, AppError> {
        validate_id(id)?;
        let entries = std::fs::read_dir(&self.dir)?;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.file_stem().and_then(|s| s.to_str()) == Some(id) && path.is_file() {
                let len = entry.metadata()?.len();
                if len > MAX_IMAGE_BYTES {
                    return Err(AppError::Config(format!(
                        "attachment {id} is too large ({len} bytes)"
                    )));
                }
                return Ok(std::fs::read(path)?);
            }
        }
        Err(AppError::Io(format!("attachment {id} not found")))
    }
}

/// Everything besides the request that shapes the payload.
#[derive(Clone, Default)]
pub struct BuildOptions {
    /// Send the frozen built-in tool schemas (agent runs). Plain chat sends none.
    pub tools: bool,
    /// Rendered `@file` / workspace context for the latest user message.
    pub dynamic_context: Option<String>,
    /// Probed fit for this model (C-20); falls back to `caps.fit_context`.
    pub fit_context: Option<u32>,
    /// Where image attachment ids are read from. `None` + images = error.
    pub attachments: Option<Arc<dyn AttachmentSource>>,
}

impl std::fmt::Debug for BuildOptions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BuildOptions")
            .field("tools", &self.tools)
            .field("dynamic_context", &self.dynamic_context.as_ref().map(|_| "…"))
            .field("fit_context", &self.fit_context)
            .field("attachments", &self.attachments.is_some())
            .finish()
    }
}

/// `min(ceiling, model max, fit)`, with `0` ceiling meaning the default (32768) and a floor of
/// `MIN_NUM_CTX` unless the model itself is smaller.
pub fn effective_context(ceiling: u32, model_max: Option<u64>, fit: Option<u32>) -> u32 {
    let ceiling = if ceiling == 0 {
        DEFAULT_CONTEXT_LENGTH
    } else {
        ceiling
    };
    let max = model_max
        .filter(|m| *m > 0)
        .map(|m| u32::try_from(m).unwrap_or(u32::MAX));
    let mut n = ceiling;
    if let Some(m) = max {
        n = n.min(m);
    }
    if let Some(f) = fit.filter(|f| *f > 0) {
        n = n.min(f);
    }
    let floor = max.map_or(MIN_NUM_CTX, |m| m.min(MIN_NUM_CTX));
    n.max(floor)
}

/// Maps the requested thinking mode to the exact value the model supports; `None` = omit the
/// field (model default).
///
/// Requested: `null`/`"default"` → omit; `true`/`"on"` → `true`, or the model's default named
/// level when it only takes levels; `false`/`"off"` → `false` if supported, else omit; any
/// other string → that level if listed, else `true` if supported, else omit.
pub fn resolve_think(requested: Option<&Value>, caps: &ModelCapabilities) -> Option<Value> {
    let requested = requested?;
    let values: Vec<Value> = if caps.thinking_values.is_empty() {
        if caps.supports_thinking() {
            vec![Value::Bool(false), Value::Bool(true)]
        } else {
            return None;
        }
    } else {
        caps.thinking_values.clone()
    };
    let has = |v: &Value| values.contains(v);
    let named: Vec<&str> = values.iter().filter_map(Value::as_str).collect();

    enum Want<'a> {
        On,
        Off,
        Level(&'a str),
    }
    let want = match requested {
        Value::Null => return None,
        Value::Bool(true) => Want::On,
        Value::Bool(false) => Want::Off,
        Value::String(s) => match s.as_str() {
            "" | "default" => return None,
            "on" | "true" => Want::On,
            "off" | "false" => Want::Off,
            level => Want::Level(level),
        },
        _ => return None,
    };
    match want {
        Want::Off => has(&Value::Bool(false)).then_some(Value::Bool(false)),
        Want::On => {
            if has(&Value::Bool(true)) {
                Some(Value::Bool(true))
            } else if let Some(Value::String(d)) = &caps.thinking_default
                && named.contains(&d.as_str())
            {
                Some(Value::String(d.clone()))
            } else {
                named
                    .get(named.len() / 2)
                    .map(|s| Value::String((*s).to_string()))
            }
        }
        Want::Level(level) => {
            if named.contains(&level) {
                Some(Value::String(level.to_string()))
            } else if has(&Value::Bool(true)) {
                Some(Value::Bool(true))
            } else {
                None
            }
        }
    }
}

/// Builds the `/api/chat` body (`stream: true`).
pub fn build_payload(
    req: &ChatRequest,
    caps: &ModelCapabilities,
    opts: &BuildOptions,
) -> Result<Value, AppError> {
    if req.model.trim().is_empty() {
        return Err(AppError::Config("no model selected".into()));
    }
    let last_user = req.messages.iter().rposition(|m| m.role == "user");
    let mut messages = Vec::with_capacity(req.messages.len() + 1);
    messages.push(json!({ "role": "system", "content": SYSTEM_PROMPT }));
    for (i, m) in req.messages.iter().enumerate() {
        let extra = if Some(i) == last_user {
            opts.dynamic_context.as_deref()
        } else {
            None
        };
        messages.push(wire_message(m, extra, caps, opts)?);
    }

    let num_ctx = effective_context(
        req.context_length,
        caps.max_context_length,
        opts.fit_context.or(caps.fit_context),
    );
    let mut body = Map::new();
    body.insert("model".into(), Value::String(req.model.clone()));
    body.insert("messages".into(), Value::Array(messages));
    body.insert("stream".into(), Value::Bool(true));
    if let Some(think) = resolve_think(req.think.as_ref(), caps) {
        body.insert("think".into(), think);
    }
    if opts.tools {
        if !caps.supports_tools() {
            return Err(AppError::Config(format!(
                "{} does not support tools; pick a model with the tools capability for agent runs",
                req.model
            )));
        }
        body.insert("tools".into(), TOOLS.clone());
    }
    body.insert("options".into(), json!({ "num_ctx": num_ctx }));
    Ok(Value::Object(body))
}

/// Context block appended to the latest user message.
pub fn render_dynamic_context(context: &str) -> String {
    format!("\n\n<context>\n{}\n</context>", context.trim_end())
}

fn wire_message(
    m: &ApiMessage,
    dynamic_context: Option<&str>,
    caps: &ModelCapabilities,
    opts: &BuildOptions,
) -> Result<Value, AppError> {
    let mut out = Map::new();
    match m.role.as_str() {
        "user" | "assistant" | "tool" => {}
        "system" => {
            return Err(AppError::Config(
                "system messages are not accepted from the UI (the system prompt is fixed)".into(),
            ));
        }
        other => {
            return Err(AppError::Config(format!(
                "unknown message role `{}`",
                other.chars().take(20).collect::<String>()
            )));
        }
    }
    out.insert("role".into(), Value::String(m.role.clone()));
    let mut content = m.content.clone();
    if let Some(ctx) = dynamic_context.filter(|c| !c.trim().is_empty()) {
        content.push_str(&render_dynamic_context(ctx));
    }
    out.insert("content".into(), Value::String(content));

    if m.role == "assistant" {
        if let Some(thinking) = m.thinking.as_ref().filter(|t| !t.is_empty()) {
            out.insert("thinking".into(), Value::String(thinking.clone()));
        }
        if let Some(calls) = m.tool_calls.as_ref().filter(|c| !c.is_empty()) {
            let calls: Vec<Value> = calls
                .iter()
                .map(|c| {
                    json!({ "function": { "name": c.function.name, "arguments": normalize_arguments(&c.function.arguments) } })
                })
                .collect();
            out.insert("tool_calls".into(), Value::Array(calls));
        }
    }
    if m.role == "tool" {
        let name = m.tool_name.as_deref().unwrap_or_default();
        if name.is_empty() {
            return Err(AppError::Config("tool message without tool_name".into()));
        }
        out.insert("tool_name".into(), Value::String(name.to_string()));
    }
    if !m.images.is_empty() {
        if m.role != "user" {
            return Err(AppError::Config(
                "images are only accepted on user messages".into(),
            ));
        }
        if !caps.supports_vision() {
            return Err(AppError::Config(format!(
                "{} cannot read images; pick a model with the vision capability",
                caps.name
            )));
        }
        let source = opts
            .attachments
            .as_ref()
            .ok_or_else(|| AppError::Internal("no attachment store configured".into()))?;
        let engine = base64::engine::general_purpose::STANDARD;
        let images = m
            .images
            .iter()
            .map(|id| source.read(id).map(|bytes| Value::String(engine.encode(bytes))))
            .collect::<Result<Vec<_>, _>>()?;
        out.insert("images".into(), Value::Array(images));
    }
    Ok(Value::Object(out))
}

/// Tool-call arguments must be an object for Ollama; a JSON string holding an object is
/// unwrapped (some models emit that), anything else is sent as is.
fn normalize_arguments(args: &Value) -> Value {
    if let Value::String(s) = args
        && let Ok(v @ Value::Object(_)) = serde_json::from_str::<Value>(s)
    {
        return v;
    }
    args.clone()
}
