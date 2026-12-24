//! Cloud inference adapters (Task 5.3, Decision D-8).
//!
//! One frozen trait, [`InferenceProvider`], turns a [`CloudTarget`] plus chat history into an
//! outbound request and maps the provider's SSE frames back onto the **same**
//! [`OllamaStreamChunk`] union the local bridge emits. `stream_chat` and every consumer of the
//! channel stay unchanged; only the transport differs.
//!
//! The API key is a parameter, never a field of a type that is logged: [`ProviderRequest`] has
//! a redacting `Debug` so a stray `{:?}` cannot leak it.
//!
//! Scope (v1): plain text and thinking. Tool calls, images and `role: "tool"` history are
//! rejected with `Config` instead of being silently dropped (the composer blocks them too).

use serde_json::{Map, Value, json};

use crate::error::AppError;
use crate::models::{ApiMessage, CloudTarget, OllamaStreamChunk, ProviderKind, TokenUsage};
use crate::services::agent::prompt::SYSTEM_PROMPT;

/// Completion ceiling sent to providers that require one (Anthropic `max_tokens`).
pub const MAX_OUTPUT_TOKENS: u32 = 4096;

/// One outbound provider request. `headers` carries the key, so `Debug` prints names only.
pub struct ProviderRequest {
    /// Path relative to the provider base URL, e.g. `"chat/completions"`.
    pub path: &'static str,
    pub headers: Vec<(&'static str, String)>,
    pub body: Value,
}

impl std::fmt::Debug for ProviderRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProviderRequest")
            .field("path", &self.path)
            .field(
                "headers",
                &self
                    .headers
                    .iter()
                    .map(|(name, _)| *name)
                    .collect::<Vec<_>>(),
            )
            .field("body", &self.body)
            .finish()
    }
}

/// State carried across the frames of one cloud response.
#[derive(Debug, Default)]
pub struct CloudStreamState {
    done: bool,
    prompt_tokens: u32,
    completion_tokens: u32,
}

impl CloudStreamState {
    /// Whether a `done` frame (or an error) has been emitted.
    pub fn is_finished(&self) -> bool {
        self.done
    }

    /// Emits exactly one `Done` frame per stream, with the usage seen so far.
    pub fn finish(&mut self) -> Option<OllamaStreamChunk> {
        if self.done {
            return None;
        }
        self.done = true;
        Some(OllamaStreamChunk::Done(TokenUsage {
            prompt_eval_count: self.prompt_tokens,
            prompt_eval_cached_count: None,
            eval_count: self.completion_tokens,
            total_duration_ns: 0,
            eval_duration_ns: 0,
        }))
    }

    fn error(&mut self, message: impl Into<String>) -> Vec<OllamaStreamChunk> {
        let chunk = OllamaStreamChunk::Error(AppError::Http(message.into()).view());
        self.done = true;
        vec![chunk]
    }
}

/// A provider wire format. Implementations are stateless; all state lives in
/// [`CloudStreamState`].
pub trait InferenceProvider: Send + Sync {
    /// Build the outbound request for one turn.
    fn build(
        &self,
        target: &CloudTarget,
        messages: &[ApiMessage],
        api_key: &str,
    ) -> Result<ProviderRequest, AppError>;

    /// Map one SSE `data:` payload (without the `data:` prefix) to chunks.
    fn parse(&self, data: &str, st: &mut CloudStreamState) -> Vec<OllamaStreamChunk>;
}

/// The adapter for `kind`.
pub fn for_kind(kind: ProviderKind) -> &'static dyn InferenceProvider {
    match kind {
        ProviderKind::Openai => &OpenAiProvider,
        ProviderKind::Anthropic => &AnthropicProvider,
    }
}

/// `Authorization: Bearer` and the OpenAI-compatible `/chat/completions` shape.
struct OpenAiProvider;

/// `x-api-key` and the Anthropic `/messages` shape.
struct AnthropicProvider;

/// Chat history as `(role, content)`, system prompt excluded. Consecutive same-role messages
/// are merged (Anthropic requires alternating turns) and empty messages dropped.
fn chat_messages(messages: &[ApiMessage]) -> Result<Vec<(String, String)>, AppError> {
    let mut out: Vec<(String, String)> = Vec::new();
    for m in messages {
        match m.role.as_str() {
            "user" | "assistant" => {}
            "tool" => {
                return Err(AppError::Config(
                    "cloud models do not support tool results yet; use a local model for agent runs"
                        .into(),
                ));
            }
            other => {
                return Err(AppError::Config(format!(
                    "unsupported message role `{}` for a cloud model",
                    other.chars().take(20).collect::<String>()
                )));
            }
        }
        if !m.images.is_empty() {
            return Err(AppError::Config(
                "cloud models do not accept image attachments yet".into(),
            ));
        }
        if m.tool_calls.as_ref().is_some_and(|c| !c.is_empty()) {
            return Err(AppError::Config(
                "cloud models do not support tool calls yet".into(),
            ));
        }
        let content = m.content.trim_end();
        if content.trim().is_empty() {
            continue;
        }
        let mut merged = false;
        if let Some(last) = out.last_mut()
            && last.0 == m.role
        {
            last.1.push_str("\n\n");
            last.1.push_str(content);
            merged = true;
        }
        if merged {
            continue;
        }
        out.push((m.role.clone(), content.to_string()));
    }
    if out.is_empty() {
        return Err(AppError::Config("no messages to send".into()));
    }
    Ok(out)
}

fn target_model(target: &CloudTarget) -> Result<&str, AppError> {
    let model = target.model.trim();
    if model.is_empty() {
        return Err(AppError::Config("no cloud model selected".into()));
    }
    Ok(model)
}

impl InferenceProvider for OpenAiProvider {
    fn build(
        &self,
        target: &CloudTarget,
        messages: &[ApiMessage],
        api_key: &str,
    ) -> Result<ProviderRequest, AppError> {
        let mut out = vec![json!({ "role": "system", "content": SYSTEM_PROMPT })];
        out.extend(
            chat_messages(messages)?
                .into_iter()
                .map(|(role, content)| json!({ "role": role, "content": content })),
        );
        let mut body = Map::new();
        body.insert("model".into(), json!(target_model(target)?));
        body.insert("messages".into(), Value::Array(out));
        body.insert("stream".into(), Value::Bool(true));
        body.insert("stream_options".into(), json!({ "include_usage": true }));
        Ok(ProviderRequest {
            path: "chat/completions",
            headers: vec![
                ("content-type", "application/json".into()),
                ("authorization", format!("Bearer {api_key}")),
            ],
            body: Value::Object(body),
        })
    }

    fn parse(&self, data: &str, st: &mut CloudStreamState) -> Vec<OllamaStreamChunk> {
        if st.done {
            return Vec::new();
        }
        let data = data.trim();
        if data == "[DONE]" {
            return st.finish().into_iter().collect();
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return Vec::new();
        };
        if let Some(err) = v.get("error") {
            return st.error(error_message(err));
        }
        if let Some(usage) = v.get("usage") {
            st.prompt_tokens = u32_field(usage, "prompt_tokens").unwrap_or(st.prompt_tokens);
            st.completion_tokens =
                u32_field(usage, "completion_tokens").unwrap_or(st.completion_tokens);
        }
        let delta = v
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|c| c.first())
            .and_then(|c| c.get("delta"));
        let Some(delta) = delta else {
            return Vec::new();
        };
        let mut out = Vec::new();
        if let Some(reasoning) = delta
            .get("reasoning_content")
            .or_else(|| delta.get("reasoning"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            out.push(OllamaStreamChunk::ThinkingDelta(reasoning.to_string()));
        }
        if let Some(text) = delta
            .get("content")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            out.push(OllamaStreamChunk::TextDelta(text.to_string()));
        }
        out
    }
}

impl InferenceProvider for AnthropicProvider {
    fn build(
        &self,
        target: &CloudTarget,
        messages: &[ApiMessage],
        api_key: &str,
    ) -> Result<ProviderRequest, AppError> {
        let out: Vec<Value> = chat_messages(messages)?
            .into_iter()
            .map(|(role, content)| json!({ "role": role, "content": content }))
            .collect();
        let mut body = Map::new();
        body.insert("model".into(), json!(target_model(target)?));
        // Reserve at most a quarter of the known provider window for the reply.
        let max_tokens = target
            .provider_max_context
            .filter(|m| *m > 0)
            .map(|m| (m / 4).clamp(1, MAX_OUTPUT_TOKENS))
            .unwrap_or(MAX_OUTPUT_TOKENS);
        body.insert("max_tokens".into(), json!(max_tokens));
        body.insert("system".into(), json!(SYSTEM_PROMPT));
        body.insert("messages".into(), Value::Array(out));
        body.insert("stream".into(), Value::Bool(true));
        Ok(ProviderRequest {
            path: "messages",
            headers: vec![
                ("content-type", "application/json".into()),
                ("x-api-key", api_key.to_string()),
                ("anthropic-version", "2023-06-01".into()),
            ],
            body: Value::Object(body),
        })
    }

    fn parse(&self, data: &str, st: &mut CloudStreamState) -> Vec<OllamaStreamChunk> {
        if st.done {
            return Vec::new();
        }
        let Ok(v) = serde_json::from_str::<Value>(data.trim()) else {
            return Vec::new();
        };
        match v.get("type").and_then(Value::as_str).unwrap_or_default() {
            "message_start" => {
                let usage = v.get("message").and_then(|m| m.get("usage"));
                st.prompt_tokens = usage
                    .and_then(|u| u32_field(u, "input_tokens"))
                    .unwrap_or(st.prompt_tokens);
                Vec::new()
            }
            "content_block_delta" => {
                let Some(delta) = v.get("delta") else {
                    return Vec::new();
                };
                match delta.get("type").and_then(Value::as_str) {
                    Some("text_delta") => delta
                        .get("text")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .map(|s| vec![OllamaStreamChunk::TextDelta(s.to_string())])
                        .unwrap_or_default(),
                    Some("thinking_delta") => delta
                        .get("thinking")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .map(|s| vec![OllamaStreamChunk::ThinkingDelta(s.to_string())])
                        .unwrap_or_default(),
                    _ => Vec::new(),
                }
            }
            "message_delta" => {
                if let Some(u) = v.get("usage") {
                    st.completion_tokens =
                        u32_field(u, "output_tokens").unwrap_or(st.completion_tokens);
                }
                Vec::new()
            }
            "message_stop" => st.finish().into_iter().collect(),
            "error" => st.error(
                v.get("error")
                    .map(error_message)
                    .unwrap_or_else(|| "the provider reported an error".into()),
            ),
            _ => Vec::new(),
        }
    }
}

/// `"text"` (some proxies), `{ "message": "..." }` (OpenAI) or `{ "message": "..." }` inside
/// Anthropic's error object. Always truncated: provider bodies are untrusted.
pub fn error_message(v: &Value) -> String {
    v.as_str()
        .or_else(|| v.get("message").and_then(Value::as_str))
        .or_else(|| v.get("error").and_then(Value::as_str))
        .map(|s| s.chars().take(300).collect())
        .unwrap_or_else(|| "the provider rejected the request".into())
}

fn u32_field(v: &Value, key: &str) -> Option<u32> {
    v.get(key)
        .and_then(Value::as_u64)
        .map(|n| u32::try_from(n).unwrap_or(u32::MAX))
}

/// Incremental SSE frame decoder: bytes in, complete `data:` payloads out.
///
/// Handles `\n` and `\r\n` line endings, `event:`/`id:` lines (ignored) and multi-line `data:`
/// (joined with `\n`, per the SSE spec). Multi-byte UTF-8 split across network chunks survives
/// because bytes are decoded only once a whole line is buffered.
#[derive(Debug, Default)]
pub struct SseDecoder {
    line: Vec<u8>,
    data: Vec<String>,
}

impl SseDecoder {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        let mut out = Vec::new();
        for &b in bytes {
            if b == b'\n' {
                let line =
                    String::from_utf8_lossy(self.line.strip_suffix(b"\r").unwrap_or(&self.line))
                        .into_owned();
                self.line.clear();
                self.handle(&line, &mut out);
            } else {
                self.line.push(b);
            }
        }
        out
    }

    /// Flushes an unterminated frame at end of stream.
    pub fn finish(&mut self) -> Vec<String> {
        let mut out = Vec::new();
        let line = String::from_utf8_lossy(&self.line).into_owned();
        self.line.clear();
        if !line.is_empty() {
            self.handle(&line, &mut out);
        }
        self.flush(&mut out);
        out
    }

    fn handle(&mut self, line: &str, out: &mut Vec<String>) {
        if line.trim().is_empty() {
            self.flush(out);
        } else if let Some(rest) = line.strip_prefix("data:") {
            self.data.push(rest.trim_start().to_string());
        }
    }

    fn flush(&mut self, out: &mut Vec<String>) {
        if !self.data.is_empty() {
            out.push(self.data.join("\n"));
            self.data.clear();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::ollama_bridge::{ParserState, parse_line};

    fn target(kind: ProviderKind) -> CloudTarget {
        CloudTarget {
            provider_id: "cp-test".into(),
            kind,
            base_url: "https://api.example.com/v1".into(),
            model: "test-model".into(),
            provider_max_context: None,
        }
    }

    fn user(content: &str) -> ApiMessage {
        ApiMessage {
            role: "user".into(),
            content: content.into(),
            thinking: None,
            images: vec![],
            tool_calls: None,
            tool_name: None,
        }
    }

    fn assistant(content: &str) -> ApiMessage {
        ApiMessage {
            role: "assistant".into(),
            content: content.into(),
            ..user(content)
        }
    }

    fn sse(frames: &[&str]) -> Vec<String> {
        let mut dec = SseDecoder::default();
        let text = frames
            .iter()
            .map(|f| format!("data: {f}\n\n"))
            .collect::<String>();
        let mut out = dec.push(text.as_bytes());
        out.extend(dec.finish());
        out
    }

    #[test]
    fn openai_stream_matches_the_ollama_chunk_sequence() {
        let frames = sse(&[
            r#"{"choices":[{"delta":{"content":"Hel"}}]}"#,
            r#"{"choices":[{"delta":{"content":"lo"}}]}"#,
            r#"{"usage":{"prompt_tokens":12,"completion_tokens":3},"choices":[{"delta":{}}]}"#,
            "[DONE]",
        ]);
        let mut cloud = CloudStreamState::default();
        let mut got = Vec::new();
        for f in &frames {
            got.extend(OpenAiProvider.parse(f, &mut cloud));
        }
        assert!(cloud.is_finished());

        // The same text and usage through the native Ollama parser.
        let mut st = ParserState::default();
        let mut native = Vec::new();
        for line in [
            r#"{"message":{"content":"Hel"}}"#,
            r#"{"message":{"content":"lo"}}"#,
            r#"{"done":true,"prompt_eval_count":12,"eval_count":3}"#,
        ] {
            native.extend(parse_line(line, &mut st));
        }
        assert_eq!(got, native);
        assert!(matches!(got.last(), Some(OllamaStreamChunk::Done(_))));
    }

    #[test]
    fn openai_maps_reasoning_and_provider_errors() {
        let mut cloud = CloudStreamState::default();
        let out = OpenAiProvider.parse(
            r#"{"choices":[{"delta":{"reasoning":"think"}}]}"#,
            &mut cloud,
        );
        assert_eq!(out, vec![OllamaStreamChunk::ThinkingDelta("think".into())]);

        let out = OpenAiProvider.parse(r#"{"error":{"message":"bad key"}}"#, &mut cloud);
        assert!(matches!(&out[0], OllamaStreamChunk::Error(v) if v.message.contains("bad key")));
        assert!(cloud.is_finished());
        assert!(OpenAiProvider.parse("[DONE]", &mut cloud).is_empty());
    }

    #[test]
    fn anthropic_stream_emits_thinking_text_and_one_done() {
        let frames = sse(&[
            r#"{"type":"message_start","message":{"usage":{"input_tokens":9}}}"#,
            r#"{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}"#,
            r#"{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}"#,
            r#"{"type":"message_delta","usage":{"output_tokens":2}}"#,
            r#"{"type":"message_stop"}"#,
        ]);
        let mut st = CloudStreamState::default();
        let mut got = Vec::new();
        for f in &frames {
            got.extend(AnthropicProvider.parse(f, &mut st));
        }
        assert_eq!(
            got,
            vec![
                OllamaStreamChunk::ThinkingDelta("hm".into()),
                OllamaStreamChunk::TextDelta("Hi".into()),
                OllamaStreamChunk::Done(TokenUsage {
                    prompt_eval_count: 9,
                    prompt_eval_cached_count: None,
                    eval_count: 2,
                    total_duration_ns: 0,
                    eval_duration_ns: 0,
                }),
            ]
        );
    }

    #[test]
    fn sse_decoder_survives_split_frames_and_crlf() {
        let mut dec = SseDecoder::default();
        assert!(dec.push(b"data: {\"a\"").is_empty());
        let out = dec.push(b":1}\r\n\r\ndata: [DONE]\r\n\r\n");
        assert_eq!(out, vec![r#"{"a":1}"#.to_string(), "[DONE]".to_string()]);
        assert!(dec.finish().is_empty());
    }

    #[test]
    fn bodies_carry_the_system_prompt_and_merge_same_role_turns() {
        let messages = vec![user("one"), assistant("two"), user("three")];
        let req = for_kind(ProviderKind::Openai)
            .build(&target(ProviderKind::Openai), &messages, "sk-secret")
            .unwrap();
        assert_eq!(req.path, "chat/completions");
        let wire = &req.body["messages"];
        assert_eq!(wire[0]["role"], "system");
        assert_eq!(wire[0]["content"], SYSTEM_PROMPT);
        assert_eq!(wire[1]["content"], "one");
        assert_eq!(wire[3]["content"], "three");
        assert_eq!(req.headers[1].1, "Bearer sk-secret");
        assert!(
            !format!("{req:?}").contains("sk-secret"),
            "Debug must redact"
        );

        let merged = chat_messages(&[user("a"), user("b")]).unwrap();
        assert_eq!(merged, vec![("user".to_string(), "a\n\nb".to_string())]);
        assert!(chat_messages(&[user("  ")]).is_err());
    }

    #[test]
    fn cloud_turns_reject_tools_images_and_empty_models() {
        let provider = for_kind(ProviderKind::Anthropic);
        let mut tool = user("x");
        tool.tool_name = Some("read_file".into());
        tool.role = "tool".into();
        assert!(
            provider
                .build(&target(ProviderKind::Anthropic), &[tool], "k")
                .is_err()
        );

        let mut image = user("x");
        image.images = vec!["att".into()];
        assert!(
            provider
                .build(&target(ProviderKind::Anthropic), &[image], "k")
                .is_err()
        );

        let mut t = target(ProviderKind::Anthropic);
        t.model = "  ".into();
        assert!(provider.build(&t, &[user("x")], "k").is_err());
    }

    #[test]
    fn anthropic_body_uses_system_and_max_tokens() {
        let req = AnthropicProvider
            .build(&target(ProviderKind::Anthropic), &[user("hi")], "key")
            .unwrap();
        assert_eq!(req.path, "messages");
        assert_eq!(req.body["system"], SYSTEM_PROMPT);
        assert_eq!(req.body["max_tokens"], MAX_OUTPUT_TOKENS);
        assert_eq!(req.body["stream"], true);
        assert_eq!(req.headers[1], ("x-api-key", "key".to_string()));

        let mut small = target(ProviderKind::Anthropic);
        small.provider_max_context = Some(1024);
        let req = AnthropicProvider
            .build(&small, &[user("hi")], "key")
            .unwrap();
        assert_eq!(
            req.body["max_tokens"], 256,
            "reply reserve respects provider max"
        );
    }
}
