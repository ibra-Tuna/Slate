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
use crate::models::{ChatRequest, OllamaStreamChunk, TokenUsage};
use crate::services::ollama_meta::map_error_status;
use crate::services::request_builder::{AttachmentSource, BuildOptions, build_payload};
use crate::state::AppState;

const THINK_OPEN: &str = "<think>";
const THINK_CLOSE: &str = "</think>";

/// Splits a byte stream into `\n`-terminated lines. Bytes are decoded only once a whole line
/// is available, so multi-byte UTF-8 sequences split across network chunks survive.
#[derive(Debug, Default)]
pub struct LineSplitter {
    buf: Vec<u8>,
}

impl LineSplitter {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        let mut lines = Vec::new();
        for &b in bytes {
            if b == b'\n' {
                lines.push(decode(&self.buf));
                self.buf.clear();
            } else {
                self.buf.push(b);
            }
        }
        lines.retain(|l| !l.trim().is_empty());
        lines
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

/// Routes `content` into text / thinking, holding back a possible partial tag.
fn push_content(st: &mut ParserState, content: &str, out: &mut Vec<OllamaStreamChunk>) {
    let mut buf = std::mem::take(&mut st.pending);
    buf.push_str(content);
    let mut rest = buf.as_str();
    loop {
        let tag = if st.in_think { THINK_CLOSE } else { THINK_OPEN };
        if let Some(i) = rest.find(tag) {
            emit(out, st.in_think, &rest[..i]);
            st.in_think = !st.in_think;
            rest = &rest[i + tag.len()..];
            continue;
        }
        let hold = partial_tag_len(rest, tag);
        let (now, later) = rest.split_at(rest.len() - hold);
        emit(out, st.in_think, now);
        st.pending = later.to_string();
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
    match run_turn(state, request, tools, dynamic_context, cancel, &mut *sink).await {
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
    cancel: &CancellationToken,
    sink: ChunkSink<'_>,
) -> Result<(), TurnError> {
    if cancel.is_cancelled() {
        return Err(TurnError::Aborted);
    }
    let caps = or_cancelled(cancel, state.model_capabilities(&request.model)).await??;
    let opts = BuildOptions {
        tools,
        dynamic_context,
        attachments: state
            .attachments()
            .map(|a| a as std::sync::Arc<dyn AttachmentSource>),
        keep_alive: Some(state.keep_alive()).filter(|k| !k.is_empty()),
        ..BuildOptions::default()
    };
    let payload = build_payload(request, &caps, &opts)?;

    let egress = state.ollama.egress();
    let (client, url) = egress.ollama("api/chat")?;
    // No total timeout: a long generation must never be cut off (connect timeout still applies).
    let resp = or_cancelled(cancel, client.post(url).json(&payload).send())
        .await?
        .map_err(AppError::from)?;
    let status = resp.status();
    if status != StatusCode::OK {
        let body = or_cancelled(cancel, resp.text())
            .await?
            .map_err(AppError::from)?;
        return Err(map_error_status(status, &body, Some(&request.model)).into());
    }

    let mut stream = resp.bytes_stream();
    let mut splitter = LineSplitter::default();
    let mut st = ParserState::default();
    loop {
        let Some(next) = or_cancelled(cancel, stream.next()).await? else {
            break;
        };
        let bytes = next.map_err(AppError::from)?;
        for line in splitter.push(&bytes) {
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
