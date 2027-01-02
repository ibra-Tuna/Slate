//! Ollama NDJSON stream bridge (Task 1.3).
//!
//! - [`LineSplitter`] splits the raw byte stream into lines without per-chunk lossy UTF-8.
//! - [`parse_line`] is a pure state machine: one NDJSON line in, `OllamaStreamChunk`s out. It
//!   handles both thinking transports: the `message.thinking` field and inline
//!   `<think>...</think>` tags in `message.content` (tags may be split across lines).
//! - Tool calls are accumulated and emitted once, when the `done` line arrives, each with a
//!   Rust-generated `callId`.
//! - [`stream_chat_turn`] drives one `/api/chat` request: builds the payload, streams, honours
//!   the cancellation token, and maps failures to typed errors.

use futures_util::StreamExt;
use reqwest::StatusCode;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use crate::models::{ChatRequest, CloudTarget, ContextSafety, OllamaStreamChunk, TokenUsage};
use crate::services::ollama_meta::map_error_status;
use crate::services::provider::{
    self, CloudStreamState, MAX_ERROR_BODY_BYTES, MAX_STREAM_LINE_BYTES, SseDecoder,
    read_body_limited,
};
use crate::services::request_builder::{
    AttachmentSource, BuildOptions, build_payload_with_trim, context_cap_warning, history_budget,
    prepare_history_for_request, resolve_context_cap,
};
use crate::state::AppState;

const THINK_OPEN: &str = "<think>";
const THINK_CLOSE: &str = "</think>";

/// Splits a byte stream into `\n`-terminated lines. Bytes are decoded only once a whole line
/// is available, so multi-byte UTF-8 sequences split across network chunks survive.
#[derive(Debug)]
pub struct LineSplitter {
    buf: Vec<u8>,
    max_line: usize,
}

impl Default for LineSplitter {
    fn default() -> Self {
        Self {
            buf: Vec::new(),
            max_line: MAX_STREAM_LINE_BYTES,
        }
    }
}

impl LineSplitter {
    pub fn with_limit(max_line: usize) -> Self {
        Self {
            buf: Vec::new(),
            max_line,
        }
    }

    pub fn push(&mut self, bytes: &[u8]) -> Result<Vec<String>, AppError> {
        let mut lines = Vec::new();
        for &b in bytes {
            if b == b'\n' {
                lines.push(decode(&self.buf));
                self.buf.clear();
            } else {
                if self.buf.len() >= self.max_line {
                    self.buf.clear();
                    return Err(AppError::Http(format!(
                        "the model server sent a line larger than {} MB",
                        self.max_line / (1024 * 1024)
                    )));
                }
                self.buf.push(b);
            }
        }
        lines.retain(|l| !l.trim().is_empty());
        Ok(lines)
    }

    /// The unterminated tail, if it is not blank.
    pub fn finish(&mut self) -> Option<String> {
        let line = decode(&self.buf);
        self.buf.clear();
        (!line.trim().is_empty()).then_some(line)
    }
}

fn decode(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes.strip_suffix(b"\r").unwrap_or(bytes)).into_owned()
}

/// State carried across lines of one response.
#[derive(Debug, Default)]
pub struct ParserState {
    in_think: bool,
    /// Tail of the content that may be the start of a `<think>` / `</think>` tag.
    pending: String,
    tool_calls: Vec<PendingToolCall>,
    done: bool,
    /// Visible answer text has started: later ` thinking` text is literal answer content.
    answer_started: bool,
    /// The model sends thinking in `message.thinking`: inline tags in content are ignored.
    separate_thinking: bool,
}

#[derive(Debug)]
struct PendingToolCall {
    index: Option<u64>,
    name: String,
    arguments: Value,
}

impl ParserState {
    /// Whether a `done` (or `error`) line has been seen.
    pub fn is_finished(&self) -> bool {
        self.done
    }
}

/// Longest suffix of `s` that is a proper prefix of `tag`.
fn partial_tag_len(s: &str, tag: &str) -> usize {
    (1..tag.len())
        .rev()
        .find(|&k| s.as_bytes().ends_with(&tag.as_bytes()[..k]))
        .unwrap_or(0)
}

fn emit(out: &mut Vec<OllamaStreamChunk>, thinking: bool, text: &str) {
    if text.is_empty() {
        return;
    }
    let text = text.to_string();
    out.push(if thinking {
        OllamaStreamChunk::ThinkingDelta(text)
    } else {
        OllamaStreamChunk::TextDelta(text)
    });
}

/// Routes `content` into text / thinking, holding back a possible partial tag. ` thinking` is
/// only recognised at the very start of the answer (before any visible answer text) and only
/// when the model does not send `message.thinking` separately (CODE-30).
fn push_content(st: &mut ParserState, content: &str, out: &mut Vec<OllamaStreamChunk>) {
    if st.separate_thinking {
        if !content.is_empty() {
            st.answer_started = true;
            emit(out, false, content);
        }
        return;
    }
    let mut buf = std::mem::take(&mut st.pending);
    buf.push_str(content);
    let mut rest = buf.as_str();
    loop {
        if st.in_think {
            if let Some(i) = rest.find(THINK_CLOSE) {
                emit(out, true, &rest[..i]);
                st.in_think = false;
                rest = &rest[i + THINK_CLOSE.len()..];
                continue;
            }
            let hold = partial_tag_len(rest, THINK_CLOSE);
            let (now, later) = rest.split_at(rest.len() - hold);
            emit(out, true, now);
            st.pending = later.to_string();
            return;
        }
        if st.answer_started {
            emit(out, false, rest);
            st.pending.clear();
            return;
        }
        // Before the first visible answer text: only a leading  thinking tag opens thinking.
        let trimmed = rest.trim_start();
        if let Some(after) = trimmed.strip_prefix(THINK_OPEN) {
            st.in_think = true;
            rest = after;
            continue;
        }
        if trimmed.is_empty() {
            // Whitespace only so far: wait to see whether a tag follows.
            st.pending = rest.to_string();
            return;
        }
        if trimmed.len() < THINK_OPEN.len() && THINK_OPEN.starts_with(trimmed) {
            // Could be the start of a  thinking tag split across chunks.
            st.pending = rest.to_string();
            return;
        }
        // Ordinary answer text: emit everything and never interpret a later  thinking as a tag.
        emit(out, false, rest);
        st.answer_started = true;
        st.pending.clear();
        return;
    }
}

fn flush_pending(st: &mut ParserState, out: &mut Vec<OllamaStreamChunk>) {
    let pending = std::mem::take(&mut st.pending);
    emit(out, st.in_think, &pending);
}

fn error_chunk(message: &str) -> OllamaStreamChunk {
    let lower = message.to_ascii_lowercase();
    let err = if lower.contains("not found") {
        AppError::ModelNotFound(message.to_string())
    } else {
        AppError::Http(format!("Ollama: {message}"))
    };
    OllamaStreamChunk::Error(err.view())
}

fn u64_field(v: &Value, key: &str) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0)
}

/// Parses one NDJSON line. Unparsable lines yield an `Error` chunk and finish the stream.
pub fn parse_line(line: &str, st: &mut ParserState) -> Vec<OllamaStreamChunk> {
    let mut out = Vec::new();
    let v: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(e) => {
            st.done = true;
            out.push(OllamaStreamChunk::Error(
                AppError::Http(format!("malformed Ollama stream line: {e}")).view(),
            ));
            return out;
        }
    };
    if let Some(msg) = v.get("error").and_then(Value::as_str) {
        flush_pending(st, &mut out);
        st.done = true;
        out.push(error_chunk(msg));
        return out;
    }
    if let Some(message) = v.get("message") {
        if let Some(t) = message.get("thinking").and_then(Value::as_str) {
            if !t.is_empty() {
                // The daemon delivered thinking in its own field; inline tags in content are
                // plain answer text (CODE-30).
                st.separate_thinking = true;
            }
            emit(&mut out, true, t);
        }
        if let Some(c) = message.get("content").and_then(Value::as_str) {
            push_content(st, c, &mut out);
        }
        if let Some(calls) = message.get("tool_calls").and_then(Value::as_array) {
            for call in calls {
                let f = call.get("function").unwrap_or(call);
                let name = f
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let arguments = f.get("arguments").cloned().unwrap_or(Value::Null);
                let index = f.get("index").and_then(Value::as_u64);
                let new = PendingToolCall {
                    index,
                    name,
                    arguments,
                };
                match st
                    .tool_calls
                    .iter_mut()
                    .find(|c| index.is_some() && c.index == index)
                {
                    Some(existing) => *existing = new,
                    None => st.tool_calls.push(new),
                }
            }
        }
    }
    if v.get("done").and_then(Value::as_bool) == Some(true) {
        flush_pending(st, &mut out);
        for call in st.tool_calls.drain(..) {
            let arguments_json = match &call.arguments {
                Value::Null => "{}".to_string(),
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            out.push(OllamaStreamChunk::ToolCallRequest {
                call_id: uuid::Uuid::new_v4().to_string(),
                name: call.name,
                arguments_json,
            });
        }
        st.done = true;
        out.push(OllamaStreamChunk::Done(TokenUsage {
            prompt_eval_count: u64_field(&v, "prompt_eval_count") as u32,
            prompt_eval_cached_count: v
                .get("prompt_eval_cached_count")
                .and_then(Value::as_u64)
                .map(|n| n as u32),
            eval_count: u64_field(&v, "eval_count") as u32,
            total_duration_ns: u64_field(&v, "total_duration"),
            eval_duration_ns: u64_field(&v, "eval_duration"),
        }));
    }
    out
}

/// Receives each chunk; an `Err` means the consumer is gone and the stream should stop.
pub type ChunkSink<'a> = &'a mut (dyn FnMut(OllamaStreamChunk) -> Result<(), AppError> + Send);

enum TurnError {
    Aborted,
    /// The consumer failed; nothing more can be delivered.
    Sink(AppError),
    /// A failure to report to the consumer as an `Error` chunk.
    App(AppError),
}

impl From<AppError> for TurnError {
    fn from(e: AppError) -> Self {
        TurnError::App(e)
    }
}

/// Runs one chat turn, handing each chunk to `sink`.
///
/// Returns `Err(StreamAborted)` when `cancel` fires and the sink's error if it fails (the
/// webview went away). Every other failure (daemon down, model missing, HTTP errors, a stream
/// that ends early) is delivered as an `Error` chunk and returns `Ok(())`.
pub async fn stream_chat_turn(
    state: &AppState,
    request: &ChatRequest,
    cancel: &CancellationToken,
    sink: ChunkSink<'_>,
) -> Result<(), AppError> {
    stream_chat_turn_with(state, request, false, None, cancel, sink).await
}

/// Extra tuning for internal deterministic turns (router / directed tool caller). Never used
/// for the user-visible chat or agent executor turns.
#[derive(Clone, Debug, Default)]
pub struct TurnTuning {
    pub system_prompt: Option<&'static str>,
    pub temperature: Option<f32>,
    pub format: Option<Value>,
}

impl TurnTuning {
    pub fn is_default(&self) -> bool {
        self.system_prompt.is_none() && self.temperature.is_none() && self.format.is_none()
    }
}

/// Like [`stream_chat_turn`] for agent runs: `tools` sends the frozen built-in tool schemas and
/// `dynamic_context` is appended to the latest user message only.
pub async fn stream_chat_turn_with(
    state: &AppState,
    request: &ChatRequest,
    tools: bool,
    dynamic_context: Option<String>,
    cancel: &CancellationToken,
    sink: ChunkSink<'_>,
) -> Result<(), AppError> {
    stream_chat_turn_with_tuning(
        state,
        request,
        tools,
        dynamic_context,
        TurnTuning::default(),
        cancel,
        sink,
    )
    .await
}

/// Agent loop entry point with optional internal-turn tuning (fixed override prompt,
/// temperature and structured-output schema). Local only: the cloud path rejects tuning.
pub async fn stream_chat_turn_with_tuning(
    state: &AppState,
    request: &ChatRequest,
    tools: bool,
    dynamic_context: Option<String>,
    tuning: TurnTuning,
    cancel: &CancellationToken,
    sink: ChunkSink<'_>,
) -> Result<(), AppError> {
    match run_turn(
        state,
        request,
        tools,
        dynamic_context,
        tuning,
        cancel,
        &mut *sink,
    )
    .await
    {
        Ok(()) => Ok(()),
        Err(TurnError::Aborted) => Err(AppError::StreamAborted("stream cancelled".into())),
        Err(TurnError::Sink(e)) => Err(e),
        Err(TurnError::App(e)) => sink(OllamaStreamChunk::Error(e.view())),
    }
}

/// Awaits `fut` unless `cancel` fires first.
async fn or_cancelled<T>(
    cancel: &CancellationToken,
    fut: impl std::future::Future<Output = T>,
) -> Result<T, TurnError> {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(TurnError::Aborted),
        v = fut => Ok(v),
    }
}

async fn run_turn(
    state: &AppState,
    request: &ChatRequest,
    tools: bool,
    dynamic_context: Option<String>,
    tuning: TurnTuning,
    cancel: &CancellationToken,
    sink: ChunkSink<'_>,
) -> Result<(), TurnError> {
    if cancel.is_cancelled() {
        return Err(TurnError::Aborted);
    }
    // A cloud target bypasses Ollama entirely (Task 5.3): same chunks, different transport.
    if let Some(target) = request.cloud.as_ref() {
        if !tuning.is_default() {
            return Err(AppError::Config(
                "internal router/tool turns require a local model".into(),
            )
            .into());
        }
        return run_cloud_turn(state, request, target, tools, cancel, sink).await;
    }
    // One local LLM generation at a time across tabs, agent runs, router calls and compaction.
    // Cancellation while queued releases immediately; the permit is dropped when the turn ends.
    let gate = state.llm_gate();
    let _llm_permit = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err(TurnError::Aborted),
        permit = gate.acquire_owned() => permit
            .map_err(|_| AppError::Internal("local inference queue is closed".into()))?,
    };
    if cancel.is_cancelled() {
        return Err(TurnError::Aborted);
    }
    // Local Ollama turns (plain chat and agent runs) get priority over cached voice engines
    // when no voice session is live, unless the user chose the Keep loaded memory profile.
    // Cloud turns returned above and remote endpoints do not compete for local GPU VRAM.
    if state.ollama.ollama_is_loopback() && state.voice_evict_when_idle() {
        state.voice.evict_idle_engines();
    }
    // GPU-only execution policy: allow full GPU / GPU+RAM offload (warn), block CPU-only
    // and would-be-CPU-only local loads before any model work starts.
    let _placement = crate::services::placement::preflight(state, request).await?;
    let caps = or_cancelled(cancel, state.model_capabilities(&request.model)).await??;
    let opts = BuildOptions {
        tools,
        dynamic_context,
        attachments: state
            .attachments()
            .map(|a| a as std::sync::Arc<dyn AttachmentSource>),
        keep_alive: Some(state.keep_alive()).filter(|k| !k.is_empty()),
        auto_fit: Some(state.auto_fit_context()),
        system_prompt: tuning.system_prompt,
        temperature: tuning.temperature,
        format: tuning.format,
        ..BuildOptions::default()
    };
    let (payload, dropped) = build_payload_with_trim(request, &caps, &opts)?;

    let egress = state.ollama.egress();
    let (client, url) = egress.ollama("api/chat")?;
    // No total timeout: a long generation must never be cut off (connect timeout still applies).
    let resp = or_cancelled(cancel, client.post(url).json(&payload).send())
        .await?
        .map_err(AppError::from)?;
    let status = resp.status();
    if status != StatusCode::OK {
        let bytes = or_cancelled(cancel, read_body_limited(resp, MAX_ERROR_BODY_BYTES))
            .await?
            .map_err(TurnError::from)?;
        let body = String::from_utf8_lossy(&bytes);
        return Err(map_error_status(status, &body, Some(&request.model)).into());
    }
    if dropped > 0 {
        sink(OllamaStreamChunk::HistoryTrimmed {
            dropped_turns: dropped,
        })
        .map_err(TurnError::Sink)?;
    }

    let mut stream = resp.bytes_stream();
    let mut splitter = LineSplitter::default();
    let mut st = ParserState::default();
    loop {
        let Some(next) = or_cancelled(cancel, stream.next()).await? else {
            break;
        };
        let bytes = next.map_err(AppError::from)?;
        for line in splitter.push(&bytes)? {
            for chunk in parse_line(&line, &mut st) {
                sink(chunk).map_err(TurnError::Sink)?;
            }
            if st.is_finished() {
                return Ok(());
            }
        }
    }
    if let Some(line) = splitter.finish() {
        for chunk in parse_line(&line, &mut st) {
            sink(chunk).map_err(TurnError::Sink)?;
        }
    }
    if st.is_finished() {
        Ok(())
    } else {
        Err(AppError::Http("Ollama closed the stream before the reply finished".into()).into())
    }
}

/// One cloud turn (Task 5.3): the key comes from the OS keychain, the endpoint is allowed for
/// this turn only, and SSE frames map onto the same chunk union the local bridge emits.
async fn run_cloud_turn(
    state: &AppState,
    request: &ChatRequest,
    target: &CloudTarget,
    tools: bool,
    cancel: &CancellationToken,
    sink: ChunkSink<'_>,
) -> Result<(), TurnError> {
    if tools {
        return Err(AppError::Config(
            "cloud models do not support tools yet; use a local model for agent runs".into(),
        )
        .into());
    }
    let provider = provider::for_kind(target.kind);
    let secrets = state.secrets.clone();
    let provider_id = target.provider_id.clone();
    let base_url = target.base_url.clone();
    // Cloud requests never send num_ctx, so apply the same cap to the history we forward:
    // requested ceiling, provider max and the reply/history budget.
    let safety = ContextSafety::default();
    // CODE-26: for cloud models use the provider's documented model limit when the request
    // carries the default ceiling (the user did not lower it).
    let requested_ctx = if request.context_length == crate::models::DEFAULT_CONTEXT_LENGTH {
        target
            .provider_max_context
            .filter(|m| *m > request.context_length)
            .unwrap_or(request.context_length)
    } else {
        request.context_length
    };
    let cap = resolve_context_cap(
        requested_ctx,
        None,
        target.provider_max_context,
        None,
        Some(&safety),
    );
    if let Some(warning) = context_cap_warning(&cap) {
        tracing::warn!("{warning}");
    }
    let budget = history_budget(cap.effective, false);
    let (cloud_messages, dropped) = prepare_history_for_request(
        &request.messages,
        request.compaction.as_ref().map(|c| c.summary.as_str()),
        budget,
        None,
    );
    let stored = or_cancelled(
        cancel,
        tokio::task::spawn_blocking(move || secrets.get_for_host(&provider_id, &base_url)),
    )
    .await?
    .map_err(|e| AppError::Internal(format!("secret lookup failed: {e}")))?;
    let key = match stored {
        Ok(key) => key,
        Err(_)
            if url::Url::parse(&target.base_url)
                .map(|u| crate::services::http_egress::is_loopback(&u))
                .unwrap_or(false) =>
        {
            // A local server may have no key; a remote key bound to a different host was
            // refused by get_for_host before any request is built (SEC-18).
            String::new()
        }
        Err(e) => return Err(e.into()),
    };
    let built = provider.build(target, &cloud_messages, &key)?;

    let mut egress = (*state.ollama.egress()).clone();
    egress.allow_provider(&target.base_url)?;
    let url = egress.provider_url(&target.base_url, built.path)?;
    let client = egress.client_for(&url)?;
    let mut http = client.post(url).json(&built.body);
    for (name, value) in &built.headers {
        http = http.header(*name, value.as_str());
    }
    let resp = {
        // AI-6: a silent provider must not leave the chat waiting forever; this bounds silence
        // before headers, not total generation time.
        let send = tokio::time::timeout(
            std::time::Duration::from_secs(120),
            or_cancelled(cancel, http.send()),
        )
        .await
        .map_err(|_| AppError::Http("The provider stopped answering. Try again.".into()))?;
        send?.map_err(AppError::from)?
    };
    let status = resp.status();
    if !status.is_success() {
        let bytes = or_cancelled(cancel, read_body_limited(resp, MAX_ERROR_BODY_BYTES))
            .await?
            .map_err(TurnError::from)?;
        let body = String::from_utf8_lossy(&bytes);
        return Err(cloud_http_error(status, &body).into());
    }
    if dropped > 0 {
        sink(OllamaStreamChunk::HistoryTrimmed {
            dropped_turns: dropped,
        })
        .map_err(TurnError::Sink)?;
    }

    let mut stream = resp.bytes_stream();
    let mut decoder = SseDecoder::default();
    let mut st = CloudStreamState::default();
    loop {
        // AI-6: timeout applies per chunk (silence limit), so a slow but live stream can finish.
        let next = tokio::time::timeout(
            std::time::Duration::from_secs(120),
            or_cancelled(cancel, stream.next()),
        )
        .await
        .map_err(|_| AppError::Http("The provider stopped answering. Try again.".into()))?;
        let Some(next) = next? else {
            break;
        };
        let bytes = next.map_err(AppError::from)?;
        for data in decoder.push(&bytes)? {
            for chunk in provider.parse(&data, &mut st) {
                sink(chunk).map_err(TurnError::Sink)?;
            }
            if st.is_finished() {
                return Ok(());
            }
        }
    }
    for data in decoder.finish() {
        for chunk in provider.parse(&data, &mut st) {
            sink(chunk).map_err(TurnError::Sink)?;
        }
    }
    if st.is_finished() {
        return Ok(());
    }
    if st.has_stop_reason() {
        // The provider gave a stop reason but closed without [DONE]/message_stop.
        if let Some(chunk) = st.finish() {
            sink(chunk).map_err(TurnError::Sink)?;
        }
    } else {
        // Clean EOF with neither a stop reason nor a closing marker: treat as an error (CODE-12).
        sink(OllamaStreamChunk::Error(
            AppError::Http("The provider closed the stream before the answer finished".into())
                .view(),
        ))
        .map_err(TurnError::Sink)?;
    }
    Ok(())
}

/// Maps a provider HTTP error to the typed error the transcript shows. The body is truncated
/// and never contains the request headers, so the key cannot leak here.
fn cloud_http_error(status: StatusCode, body: &str) -> AppError {
    let detail = crate::error::redact_credentials(
        &serde_json::from_str::<Value>(body)
            .ok()
            .and_then(|v| v.get("error").map(provider::error_message))
            .unwrap_or_else(|| body.trim().chars().take(300).collect()),
    );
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
        401 => AppError::Secret(
            "the provider rejected the API key; check it in Settings > Cloud".into(),
        ),
        403 => AppError::Secret(suffix("the provider refused this request (403)")),
        404 => AppError::ModelNotFound(if detail.is_empty() {
            "the provider has no such model".into()
        } else {
            detail
        }),
        429 if quota => AppError::Http(suffix("the account has no credit or quota left")),
        429 => AppError::Http(suffix(
            "the provider is rate limiting requests; try again shortly",
        )),
        code => AppError::Http(if detail.is_empty() {
            format!("the provider returned HTTP {code}")
        } else {
            format!("HTTP {code}: {detail}")
        }),
    }
}
