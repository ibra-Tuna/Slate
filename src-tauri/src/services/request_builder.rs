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

/// Smallest `num_ctx` Slate sends (the system prompt alone needs a few hundred tokens).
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
    /// `keep_alive` for the request (`"5m"`, `"0"`, `"-1"`). `None` leaves Ollama's default.
    pub keep_alive: Option<String>,
}

impl std::fmt::Debug for BuildOptions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BuildOptions")
            .field("tools", &self.tools)
            .field(
                "dynamic_context",
                &self.dynamic_context.as_ref().map(|_| "…"),
            )
            .field("fit_context", &self.fit_context)
            .field("attachments", &self.attachments.is_some())
            .field("keep_alive", &self.keep_alive)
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
    let num_ctx = effective_context(
        req.context_length,
        caps.max_context_length,
        opts.fit_context.or(caps.fit_context),
    );
    let start = history_start(
        &req.messages,
        history_budget(num_ctx, opts.tools),
        opts.dynamic_context.as_deref(),
    );
    let kept = &req.messages[start..];
    let last_user = kept.iter().rposition(|m| m.role == "user");
    let mut messages = Vec::with_capacity(kept.len() + 1);
    messages.push(json!({ "role": "system", "content": SYSTEM_PROMPT }));
    for (i, m) in kept.iter().enumerate() {
        let extra = if Some(i) == last_user {
            opts.dynamic_context.as_deref()
        } else {
            None
        };
        messages.push(wire_message(m, extra, caps, opts)?);
    }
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
    if let Some(k) = opts.keep_alive.as_deref() {
        // Ollama reads a bare number as seconds and a string as a duration.
        let v = k
            .parse::<i64>()
            .map_or_else(|_| Value::String(k.to_string()), Value::from);
        body.insert("keep_alive".into(), v);
    }
    Ok(Value::Object(body))
}

/// Rough token cost: ~3 bytes per token is deliberately pessimistic for code and non-English.
fn est_tokens(bytes: usize) -> usize {
    bytes / 3 + 4
}

/// Tokens that history may use: `num_ctx` minus the frozen prefix (system prompt + tools) and a
/// quarter of the window kept for the reply.
fn history_budget(num_ctx: u32, tools: bool) -> usize {
    let prefix = est_tokens(SYSTEM_PROMPT.len())
        + if tools {
            est_tokens(TOOLS.to_string().len())
        } else {
            0
        };
    (num_ctx as usize)
        .saturating_sub(prefix)
        .saturating_sub(num_ctx as usize / 4)
}

const IMAGE_TOKENS: usize = 1000;

fn message_tokens(m: &ApiMessage) -> usize {
    let calls: usize = m.tool_calls.as_ref().map_or(0, |c| {
        c.iter()
            .map(|c| c.function.name.len() + c.function.arguments.to_string().len())
            .sum()
    });
    est_tokens(
        m.content.len()
            + m.thinking.as_ref().map_or(0, String::len)
            + m.tool_name.as_ref().map_or(0, String::len)
            + calls,
    ) + m.images.len() * IMAGE_TOKENS
}

/// Index of the first message to send: drops the oldest whole turns (a turn starts at a user
/// message) until the rest fits `budget`. The latest turn is always kept, and the system
/// prefix is not part of `messages`, so it is never dropped.
pub fn history_start(messages: &[ApiMessage], budget: usize, dynamic: Option<&str>) -> usize {
    let mut starts: Vec<usize> = vec![0];
    starts.extend(
        messages
            .iter()
            .enumerate()
            .skip(1)
            .filter(|(_, m)| m.role == "user")
            .map(|(i, _)| i),
    );
    let mut total: usize = messages.iter().map(message_tokens).sum::<usize>()
        + dynamic.map_or(0, |d| est_tokens(d.len()));
    let mut start = 0;
    for w in starts.windows(2) {
        if total <= budget {
            break;
        }
        total -= messages[w[0]..w[1]]
            .iter()
            .map(message_tokens)
            .sum::<usize>();
        start = w[1];
    }
    start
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
            .map(|id| {
                source
                    .read(id)
                    .map(|bytes| Value::String(engine.encode(bytes)))
            })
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ApiToolCall, ApiToolFunction};

    struct MemAttachments;
    impl AttachmentSource for MemAttachments {
        fn read(&self, id: &str) -> Result<Vec<u8>, AppError> {
            Ok(id.as_bytes().to_vec())
        }
    }

    fn caps(capabilities: &[&str], values: Vec<Value>, max: Option<u64>) -> ModelCapabilities {
        ModelCapabilities {
            name: "m".into(),
            capabilities: capabilities.iter().map(|s| s.to_string()).collect(),
            thinking_values: values,
            thinking_default: None,
            max_context_length: max,
            fit_context: None,
            parameter_size: None,
            quantization_level: None,
        }
    }

    fn msg(role: &str, content: &str) -> ApiMessage {
        ApiMessage {
            role: role.into(),
            content: content.into(),
            thinking: None,
            images: vec![],
            tool_calls: None,
            tool_name: None,
        }
    }

    fn request(messages: Vec<ApiMessage>, ctx: u32, think: Option<Value>) -> ChatRequest {
        ChatRequest {
            tab_id: "t".into(),
            conversation_id: "c".into(),
            model: "m".into(),
            messages,
            context_length: ctx,
            think,
            cloud: None,
        }
    }

    #[test]
    fn effective_context_is_min_of_setting_max_and_fit() {
        assert_eq!(effective_context(32768, Some(8192), None), 8192);
        assert_eq!(effective_context(131072, Some(131072), Some(16384)), 16384);
        assert_eq!(effective_context(32768, Some(131072), None), 32768);
        assert_eq!(effective_context(0, None, None), DEFAULT_CONTEXT_LENGTH);
        // tiny fit never drops below the floor
        assert_eq!(
            effective_context(32768, Some(131072), Some(100)),
            MIN_NUM_CTX
        );
        // a model smaller than the floor wins
        assert_eq!(effective_context(32768, Some(1024), None), 1024);
    }

    #[test]
    fn think_maps_to_exact_supported_value() {
        let c = caps(&["thinking"], vec![json!(false), json!(true)], None);
        assert_eq!(resolve_think(Some(&json!("on")), &c), Some(json!(true)));
        assert_eq!(resolve_think(Some(&json!("off")), &c), Some(json!(false)));
        assert_eq!(resolve_think(Some(&json!("default")), &c), None);
        assert_eq!(resolve_think(None, &c), None);
        assert_eq!(resolve_think(Some(&Value::Null), &c), None);

        let c = caps(&["thinking"], vec![json!("low"), json!("high")], None);
        assert_eq!(resolve_think(Some(&json!("high")), &c), Some(json!("high")));
        assert_eq!(resolve_think(Some(&json!("on")), &c), Some(json!("high")));
        assert_eq!(resolve_think(Some(&json!("off")), &c), None);

        let c = caps(&["thinking"], vec![json!(false)], None);
        assert_eq!(resolve_think(Some(&json!("on")), &c), None);

        let c = caps(&["completion"], vec![], None);
        assert_eq!(resolve_think(Some(&json!("on")), &c), None);
    }

    #[test]
    fn payload_prefix_is_byte_identical_and_context_is_last_user_only() {
        let c = caps(&["tools"], vec![], Some(131072));
        let history = vec![
            msg("user", "first"),
            msg("assistant", "ok"),
            msg("user", "second"),
        ];
        let mut prefixes = Vec::new();
        for i in 0..10 {
            let opts = BuildOptions {
                tools: true,
                dynamic_context: Some(format!("@file{i}: contents {i}")),
                ..Default::default()
            };
            let body = build_payload(&request(history.clone(), 32768, None), &c, &opts).unwrap();
            let msgs = body["messages"].as_array().unwrap();
            assert_eq!(msgs[0]["content"], SYSTEM_PROMPT);
            assert_eq!(msgs[1]["content"], "first");
            assert_eq!(msgs[2]["content"], "ok");
            assert!(
                msgs[3]["content"]
                    .as_str()
                    .unwrap()
                    .contains(&format!("@file{i}"))
            );
            assert!(!msgs[0]["content"].as_str().unwrap().contains("@file"));
            prefixes.push(
                serde_json::to_string(&json!([body["tools"], msgs[0], msgs[1], msgs[2]])).unwrap(),
            );
            assert_eq!(body["options"]["num_ctx"], 32768);
            assert_eq!(body["stream"], true);
        }
        assert!(prefixes.windows(2).all(|w| w[0] == w[1]));
    }

    #[test]
    fn plain_chat_sends_no_tools_and_tools_need_capability() {
        let c = caps(&["completion"], vec![], None);
        let req = request(vec![msg("user", "hi")], 4096, None);
        let body = build_payload(&req, &c, &BuildOptions::default()).unwrap();
        assert!(body.get("tools").is_none());
        let opts = BuildOptions {
            tools: true,
            ..Default::default()
        };
        assert!(matches!(
            build_payload(&req, &c, &opts),
            Err(AppError::Config(_))
        ));
    }

    #[test]
    fn rejects_ui_system_messages_and_empty_model() {
        let c = caps(&[], vec![], None);
        let req = request(vec![msg("system", "x")], 4096, None);
        assert!(build_payload(&req, &c, &BuildOptions::default()).is_err());
        let mut req = request(vec![msg("user", "x")], 4096, None);
        req.model = " ".into();
        assert!(build_payload(&req, &c, &BuildOptions::default()).is_err());
    }

    #[test]
    fn images_are_base64_encoded_by_rust() {
        let c = caps(&["vision"], vec![], None);
        let mut m = msg("user", "look");
        m.images = vec!["abc".into()];
        let opts = BuildOptions {
            attachments: Some(Arc::new(MemAttachments)),
            ..Default::default()
        };
        let req = request(vec![m.clone()], 4096, None);
        let wire = serde_json::to_string(&req).unwrap();
        assert!(!wire.contains("YWJj"), "frontend request carries ids only");
        let body = build_payload(&req, &c, &opts).unwrap();
        assert_eq!(body["messages"][1]["images"], json!(["YWJj"]));

        // no vision, no store, wrong role
        let novision = caps(&["completion"], vec![], None);
        assert!(build_payload(&req, &novision, &opts).is_err());
        assert!(build_payload(&req, &c, &BuildOptions::default()).is_err());
        let mut a = m;
        a.role = "assistant".into();
        assert!(build_payload(&request(vec![a], 4096, None), &c, &opts).is_err());
    }

    #[test]
    fn history_keeps_thinking_tool_calls_and_tool_results() {
        let c = caps(&["tools"], vec![], None);
        let mut a = msg("assistant", "");
        a.thinking = Some("hmm".into());
        a.tool_calls = Some(vec![ApiToolCall {
            function: ApiToolFunction {
                name: "read_file".into(),
                arguments: json!("{\"path\":\"a.ts\"}"),
            },
        }]);
        let mut t = msg("tool", "contents");
        t.tool_name = Some("read_file".into());
        let body = build_payload(
            &request(vec![msg("user", "q"), a, t], 4096, None),
            &c,
            &BuildOptions::default(),
        )
        .unwrap();
        let m = body["messages"].as_array().unwrap();
        assert_eq!(m[2]["thinking"], "hmm");
        assert_eq!(
            m[2]["tool_calls"][0]["function"]["arguments"]["path"],
            "a.ts"
        );
        assert_eq!(m[3]["role"], "tool");
        assert_eq!(m[3]["tool_name"], "read_file");

        let bad = request(vec![msg("tool", "x")], 4096, None);
        assert!(build_payload(&bad, &c, &BuildOptions::default()).is_err());
    }

    #[test]
    fn fs_attachments_reads_by_id_and_rejects_traversal() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("abc123.png"), b"png").unwrap();
        let fs = FsAttachments::new(dir.path());
        assert_eq!(fs.read("abc123").unwrap(), b"png");
        assert!(fs.read("missing").is_err());
        assert!(fs.read("../etc").is_err());
    }
}
