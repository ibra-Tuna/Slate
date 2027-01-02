//! The guarded multi-step agent loop (Tasks 3.1 / 3.2).
//!
//! Per step: build the request (frozen system prompt + tools prefix) -> stream one model turn
//! through the bridge -> forward `Stream` frames -> collect tool calls -> gate (policy +
//! approvals) and execute each -> append `role:"tool"` results -> repeat only if the model asked
//! for tools. Guards: step limit, repeated-call detection, one JSON repair per run, cancellation.
//! The run always ends with exactly one `AgentEvent::Finished`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use serde_json::Value;

use super::approvals::APPROVAL_TIMEOUT;
use super::env_context::env_context;
use super::policy::{PolicyInput, Verdict, classify};
use super::registry::{Target, category_of, resolve_target};
use super::repair::{detect_repeated_call, parses_clean, repair_tool_json};
use super::router::{self, DirectedDecision, DirectedStep, ModelTurnError, RouterOutput};
use super::tools::{ToolOutput, fs, shell, system, wrap_untrusted};
use crate::error::AppError;
use crate::models::{
    AgentEvent, AgentRunRequest, ApiMessage, ApiToolCall, ApiToolFunction, AppSettings,
    ApprovalDecision, ChatRequest, MessageStatus, OllamaStreamChunk, RouteInfo, RouteKind,
    TokenUsage, ToolCallStatus, ToolCallingMode, ToolCategory,
};
use crate::services::git::GitService;
use crate::services::model_roles::{self, is_cloud_model};
use crate::services::ollama_bridge::stream_chat_turn_with;
use crate::services::ollama_meta::CapabilityExt;
use crate::services::request_builder::{est_tokens, history_budget, message_tokens};
use crate::services::shell_policy::{assess_in as shell_assess_in, parse_invocation};
use crate::services::snapshots::{ChangeCtx, SnapshotStore};
use crate::services::workspace::{Intent, Sandbox, read_text_file};
use crate::state::{AppState, RunToken};

/// Receives each event; an `Err` means the webview is gone and the run stops.
pub type EventSink<'a> = &'a mut (dyn FnMut(AgentEvent) -> Result<(), AppError> + Send);

pub struct AgentDeps<'a> {
    pub state: &'a AppState,
    pub sandbox: Sandbox,
    pub snaps: Arc<SnapshotStore>,
    pub settings: AppSettings,
    pub run_id: String,
    pub cancel: RunToken,
    /// Used for the automatic "before agent run" checkpoint; `None` skips it.
    pub git: Option<Arc<GitService>>,
    /// `Some` when the tab has a project folder; `None` = home/system-assistant mode.
    pub workspace_root: Option<PathBuf>,
}

/// Built-in tools that need an open project folder.
fn workspace_tool(name: &str) -> bool {
    matches!(
        name,
        "read_file"
            | "list_directory"
            | "grep_search"
            | "write_file"
            | "edit_file"
            | "run_terminal_command"
    )
}

const MAX_MENTION_CHARS: usize = 20_000;
const MAX_MENTIONS: usize = 8;
/// Placeholder replacing old tool output when a run outgrows the model's context (AI-1).
const TRIMMED_TOOL_RESULT: &str = "[earlier output removed, read again if needed]";

/// Truncate one tool result so it uses at most a quarter of the history budget (AI-1).
fn truncate_tool_content(text: String, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text;
    }
    let mut out: String = text.chars().take(max_chars).collect();
    out.push_str("\n[output truncated to fit the model's context window]");
    out
}

fn current_turn_tokens(messages: &[ApiMessage], start: usize, dynamic: Option<&str>) -> usize {
    messages[start.min(messages.len())..]
        .iter()
        .map(message_tokens)
        .sum::<usize>()
        + dynamic.map_or(0, |d| est_tokens(d.len()))
}

/// Shortens the current turn before each model call: oldest tool results (never the latest
/// step) are replaced until it fits, and if it still cannot fit the run stops clearly (AI-1).
fn shrink_current_turn(
    messages: &mut [ApiMessage],
    start: usize,
    budget: usize,
    dynamic: Option<&str>,
) -> bool {
    let start = start.min(messages.len());
    loop {
        if current_turn_tokens(messages, start, dynamic) <= budget {
            return true;
        }
        // Tool results belonging to the latest step come after the last assistant tool call;
        // never trim those.
        let latest_step_from = messages[start..]
            .iter()
            .rposition(|m| m.role == "assistant" && m.tool_calls.is_some())
            .map(|i| start + i + 1)
            .unwrap_or(messages.len());
        let candidate = (start..latest_step_from)
            .find(|&i| messages[i].role == "tool" && messages[i].content != TRIMMED_TOOL_RESULT);
        match candidate {
            Some(i) => messages[i].content = TRIMMED_TOOL_RESULT.to_string(),
            None => return false,
        }
    }
}

fn norm(p: &str) -> String {
    p.trim().trim_start_matches("./").replace('\\', "/")
}

/// `@file` context for the latest user message (dynamic data never goes in the prefix).
fn mention_context(sb: &Sandbox, mentions: &[String]) -> Option<String> {
    let mut out = String::new();
    for m in mentions.iter().take(MAX_MENTIONS) {
        let Ok(res) = sb.resolve(m, Intent::Read) else {
            continue;
        };
        // Sensitive files (.env, keys, credential stores) are never sent just because they
        // were named in an @ mention; the user must attach/read them explicitly (FEAT-1, SEC-6).
        if res.sensitive {
            continue;
        }
        let Ok(r) = read_text_file(sb, &res, None, None) else {
            continue;
        };
        if r.binary {
            continue;
        }
        let body: String = r.content.chars().take(MAX_MENTION_CHARS).collect();
        out.push_str(&format!("File {}:\n{}\n\n", r.path, body));
    }
    (!out.is_empty()).then_some(out)
}

struct Run<'a, 's> {
    deps: &'a AgentDeps<'a>,
    sink: EventSink<'s>,
    gone: bool,
    last_usage: Option<TokenUsage>,
    /// The automatic checkpoint was created successfully for this run.
    checkpointed: bool,
    /// The user agreed to continue without a restore point after a checkpoint failure
    /// (CODE-22). The checkpoint is still retried before later file-changing tools.
    checkpoint_waived: bool,
}

impl Run<'_, '_> {
    fn emit(&mut self, ev: AgentEvent) {
        if (self.sink)(ev).is_err() {
            self.gone = true;
        }
    }

    fn finish(&mut self, status: MessageStatus) {
        let usage = self.last_usage.clone();
        self.emit(AgentEvent::Finished { status, usage });
    }

    /// Snapshots the workspace before the first file-changing tool runs (edits, shell commands,
    /// folder creation). A failure emits `CheckpointFailed` and waits for the user to allow
    /// continuing without a restore point (CODE-22); the checkpoint is retried before the next
    /// file-changing tool. Returns `false` when the user denied or the run was cancelled.
    async fn checkpoint_before_change(
        &mut self,
        req: &AgentRunRequest,
        call_id: &str,
        name: &str,
        category: ToolCategory,
    ) -> bool {
        let changes_files = matches!(category, ToolCategory::Edit | ToolCategory::Shell)
            || matches!(name, "run_shell" | "create_folder");
        if !changes_files || self.checkpointed {
            return true;
        }
        let deps = self.deps;
        let Some(git) = deps.git.as_ref() else {
            return true;
        };
        match git
            .create_checkpoint(deps.sandbox.root(), &req.tab_id, "before agent run")
            .await
        {
            Ok(rec) => {
                self.checkpointed = true;
                self.emit(AgentEvent::Checkpoint(rec));
                true
            }
            Err(e) => {
                let reason = e.message().to_string();
                tracing::warn!("automatic checkpoint failed: {reason}");
                // Retry before the next edit without asking again once the user agreed to
                // continue without a restore point.
                if self.checkpoint_waived {
                    return true;
                }
                self.emit(AgentEvent::CheckpointFailed {
                    call_id: call_id.to_string(),
                    reason,
                });
                let rx = deps.state.approvals.register(&deps.run_id, call_id);
                let decision = tokio::select! {
                    biased;
                    _ = deps.cancel.cancelled() => {
                        deps.state.approvals.forget(&deps.run_id, call_id);
                        return false;
                    }
                    d = tokio::time::timeout(APPROVAL_TIMEOUT, rx) => {
                        deps.state.approvals.forget(&deps.run_id, call_id);
                        match d { Ok(Ok(d)) => Some(d), _ => None }
                    }
                };
                match decision {
                    Some(ApprovalDecision::Deny) | None => false,
                    Some(_) => {
                        self.checkpoint_waived = true;
                        true
                    }
                }
            }
        }
    }

    fn stopped(&self) -> bool {
        self.gone || self.deps.cancel.is_cancelled()
    }

    fn tool_event(
        &mut self,
        call_id: &str,
        name: &str,
        args: &str,
        category: ToolCategory,
        target: &Target,
        status: ToolCallStatus,
    ) {
        self.emit(AgentEvent::ToolCall {
            call_id: call_id.into(),
            name: name.into(),
            arguments_json: args.into(),
            category,
            resolved_target: target.abs.clone(),
            status,
        });
    }

    fn tool_result(&mut self, call_id: &str, out: &ToolOutput) {
        self.emit(AgentEvent::ToolResult {
            call_id: call_id.into(),
            output: out.text.clone(),
            is_error: out.is_error,
            truncated: out.truncated,
        });
    }
}

/// How one call ended, for the loop.
enum CallEnd {
    /// Result for the model; `untrusted` = wrap it and raise the taint flag.
    Result {
        text: String,
        untrusted: bool,
    },
    Stopped,
}

pub async fn run_agent(deps: &AgentDeps<'_>, req: AgentRunRequest, sink: EventSink<'_>) {
    let mut run = Run {
        deps,
        sink,
        gone: false,
        last_usage: None,
        checkpointed: false,
        checkpoint_waived: false,
    };
    run.drive(req).await;
}

impl Run<'_, '_> {
    async fn drive(&mut self, req: AgentRunRequest) {
        let deps = self.deps;
        let max_steps = deps.settings.max_tool_steps.max(1);
        let mentions: HashSet<String> = req.mentions.iter().map(|m| norm(m)).collect();
        let mut dynamic = env_context(deps.workspace_root.as_deref());
        if req.plan_mode {
            dynamic.push_str(
                "\n\nPlan mode is ON: this tab is read-only. Do not edit files or run commands. \
                 Inspect the project as needed, then present a concrete plan and wait for the user.",
            );
        }
        if let Some(mentions) = mention_context(&deps.sandbox, &req.mentions) {
            dynamic.push_str("\n\n");
            dynamic.push_str(&mentions);
        }
        let dynamic = Some(dynamic);
        // SEC-2: tool output carried in from earlier turns gets its untrusted label back, and
        // ANY tool from a non-Edit category keeps the run tainted (unknown/missing counts too).
        let mut history = req.history.clone();
        // A compacted summary may contain text from tool outputs; keep the run tainted so
        // approval cards continue to flag untrusted context.
        let mut history_tainted = req
            .compaction
            .as_ref()
            .is_some_and(|c| !c.summary.trim().is_empty());
        for m in history.iter_mut().filter(|m| m.role == "tool") {
            let tool_name = m.tool_name.clone().unwrap_or_default();
            let category = (!tool_name.is_empty())
                .then(|| category_of(&tool_name))
                .flatten();
            if category != Some(ToolCategory::Edit) {
                history_tainted = true;
            }
            let label = if tool_name.is_empty() {
                "unknown"
            } else {
                tool_name.as_str()
            };
            m.content = wrap_untrusted(label, &m.content);
        }
        let mut messages = history;
        let turn_start = messages.len();
        messages.push(req.user_message.clone());
        let mut call_history: Vec<(String, String)> = Vec::new();
        let (mut steps, mut consecutive_json_failures, mut tainted) = (0u32, 0u32, history_tainted);
        // Last few prior turns and the environment block for the directed tool helper (AI-2).
        let recent_turns: Vec<(String, String)> = req
            .history
            .iter()
            .rev()
            .filter(|m| m.role == "user" || m.role == "assistant")
            .take(4)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .map(|m| (m.role.clone(), m.content.clone()))
            .collect();
        let env_block = env_context(deps.workspace_root.as_deref());

        // Role selection + deterministic local router pre-step. The router only chooses
        // flags/roles; every tool call still goes through policy, sandbox and approvals.
        let roles_settings = deps.settings.model_roles.clone().unwrap_or_default();
        let available = model_roles::available_models(deps.state).await;
        if self.stopped() {
            return self.finish(MessageStatus::Stopped);
        }
        let resolved = model_roles::resolve_roles(&roles_settings, Some(&req.model), &available);
        let has_images = !req.user_message.images.is_empty();
        let user_think = router::user_thinking_setting(req.think.as_ref(), &deps.settings);
        let heuristic = router::heuristic_route(&req.user_message.content, has_images);
        let router_candidate = resolved.router.clone().filter(|m| !is_cloud_model(m));
        let (mut decision, mut source, used_router): (RouterOutput, &'static str, Option<String>) =
            if let Some(router_model) = router_candidate {
                let router_ctx = deps.settings.context_length.clamp(2048, 4096);
                match router::run_router_turn(
                    deps.state,
                    &req.tab_id,
                    &req.conversation_id,
                    &router_model,
                    &req.user_message.content,
                    has_images,
                    router_ctx,
                    &deps.cancel,
                )
                .await
                {
                    Ok(out) => (out, "router", Some(router_model)),
                    Err(ModelTurnError::Cancelled) => {
                        return self.finish(MessageStatus::Stopped);
                    }
                    Err(ModelTurnError::Failed(err)) => {
                        tracing::warn!(
                            "router model `{router_model}` failed ({err}); using deterministic route"
                        );
                        (heuristic.clone(), "heuristic", None)
                    }
                }
            } else {
                (heuristic.clone(), "heuristic", None)
            };

        // Guardrails: a text-only request is never a Vision turn, and explicit OS/file actions
        // cannot have tools stripped by router uncertainty.
        if !has_images && decision.route == RouteKind::Vision {
            decision = heuristic.clone();
            source = "heuristic";
        }
        if router::is_action_intent(&req.user_message.content) && !decision.tools {
            decision.route = RouteKind::Tool;
            decision.tools = true;
            decision.executor = "chat".into();
            source = "heuristic+action-guard";
        }

        let mut executor = resolved
            .chat
            .clone()
            .filter(|m| !is_cloud_model(m))
            .unwrap_or_else(|| req.model.clone());
        if has_images
            && (decision.route == RouteKind::Vision || decision.executor == "vision")
            && let Some(vision) = resolved.vision.clone().filter(|m| !is_cloud_model(m))
        {
            executor = vision;
        } else if matches!(decision.route, RouteKind::Tool | RouteKind::CodeEdit)
            && decision.executor == "tool"
            && let Some(tool) = resolved.tool.clone().filter(|m| !is_cloud_model(m))
        {
            executor = tool;
        }

        let caps = match deps.state.model_capabilities(&executor).await {
            Ok(caps) => caps,
            Err(e) => {
                self.emit(AgentEvent::Stream(OllamaStreamChunk::Error(e.view())));
                return self.finish(MessageStatus::Error);
            }
        };
        // Size the agent turn from the effective context the request builder will actually send
        // (model max + VRAM auto-fit), not the raw setting ceiling.
        let fit = if deps.state.auto_fit_context() {
            caps.fit_context
        } else {
            None
        };
        let effective_cap = crate::services::request_builder::resolve_context_cap(
            deps.settings.context_length,
            caps.max_context_length,
            None,
            fit,
            deps.settings.context_safety.as_ref(),
        );
        let effective_ctx = effective_cap.effective;
        let summary_tokens = req
            .compaction
            .as_ref()
            .filter(|c| !c.summary.trim().is_empty())
            .map(|c| {
                crate::services::request_builder::estimate_text_tokens(&c.summary)
                    .min((effective_ctx as usize) / 16)
                    .max(32)
                    + 80
            })
            .unwrap_or(0);
        let per_tool_chars =
            (history_budget(effective_ctx, true).saturating_sub(summary_tokens) / 4).max(64) * 3;
        let native_tools = caps.supports_tools();
        // Keep the legacy native agent behaviour when no router model answered (no extra
        // hidden classification gating tools); a real router response decides `tools`.
        let route_tools = match source {
            "router" => decision.tools,
            _ if native_tools => true,
            _ => decision.tools,
        };
        let directed_caller = if route_tools && !native_tools {
            [resolved.tool.as_deref(), resolved.router.as_deref()]
                .into_iter()
                .flatten()
                .find(|m| !is_cloud_model(m) && *m != executor.as_str())
                .map(str::to_string)
        } else {
            None
        };
        let tool_mode = if !route_tools {
            ToolCallingMode::Disabled
        } else if native_tools {
            ToolCallingMode::Native
        } else if directed_caller.is_some() {
            ToolCallingMode::Directed
        } else {
            ToolCallingMode::Unsupported
        };
        let effective_think =
            router::effective_thinking(&user_think, decision.route, &decision.thinking);
        let think_value = Some(Value::String(effective_think.clone()));
        self.emit(AgentEvent::Route(RouteInfo {
            route: decision.route,
            source: source.to_string(),
            mode: resolved.mode,
            router_model: used_router,
            executor: executor.clone(),
            tool_model: directed_caller.clone(),
            tool_mode,
            tools: matches!(
                tool_mode,
                ToolCallingMode::Native | ToolCallingMode::Directed
            ),
            thinking: effective_think,
        }));

        // Directed tool-call fallback: the tool/router role emits constrained JSON calls that
        // run through the exact same handle_call policy/approval path as native calls.
        if tool_mode == ToolCallingMode::Directed
            && let Some(caller) = directed_caller.clone()
        {
            let mut previous: Vec<DirectedStep> = Vec::new();
            let caller_ctx = deps.settings.context_length.clamp(2048, 8192);
            while steps < max_steps {
                if self.stopped() {
                    return self.finish(MessageStatus::Stopped);
                }
                let decision = match router::run_directed_tool_turn(
                    deps.state,
                    &req.tab_id,
                    &req.conversation_id,
                    &caller,
                    &req.user_message.content,
                    &env_block,
                    &recent_turns,
                    &previous,
                    caller_ctx,
                    &deps.cancel,
                )
                .await
                {
                    Ok(d) => d,
                    Err(ModelTurnError::Cancelled) => {
                        return self.finish(MessageStatus::Stopped);
                    }
                    Err(ModelTurnError::Failed(err)) => {
                        tracing::warn!("directed tool caller `{caller}` failed: {err}");
                        break;
                    }
                };
                let (name, args) = match decision {
                    DirectedDecision::None => break,
                    DirectedDecision::Call { name, arguments } => (name, arguments),
                };
                if self.stopped() {
                    return self.finish(MessageStatus::Stopped);
                }
                steps += 1;
                call_history.push((name.clone(), args.to_string()));
                if detect_repeated_call(&call_history) {
                    self.emit(AgentEvent::ToolLoopDetected { name });
                    return self.finish(MessageStatus::Stopped);
                }
                let call_id = uuid::Uuid::new_v4().to_string();
                let end = self
                    .handle_call(&req, &mentions, tainted, &call_id, &name, &args)
                    .await;
                let (content, untrusted) = match end {
                    CallEnd::Stopped => return self.finish(MessageStatus::Stopped),
                    CallEnd::Result { text, untrusted } => (text, untrusted),
                };
                if untrusted {
                    tainted = true;
                }
                previous.push(DirectedStep {
                    name: name.clone(),
                    arguments: args.clone(),
                    result: content.clone(),
                });
                messages.push(ApiMessage {
                    role: "tool".into(),
                    content: truncate_tool_content(content, per_tool_chars),
                    thinking: None,
                    images: vec![],
                    tool_calls: None,
                    tool_name: Some(name),
                });
            }
        }

        loop {
            if self.stopped() {
                return self.finish(MessageStatus::Stopped);
            }
            let use_tools = matches!(
                tool_mode,
                ToolCallingMode::Native | ToolCallingMode::Unsupported
            );
            // Keep the current turn within the model's history budget; older tool outputs are
            // shortened first and the user's task is never dropped (AI-1).
            let budget = history_budget(effective_ctx, use_tools).saturating_sub(summary_tokens);
            if !shrink_current_turn(&mut messages, turn_start, budget, dynamic.as_deref()) {
                let e = AppError::Config(
                    "The conversation is too large for this model's context window. Compact the chat, increase Context size or start a new thread.".into(),
                );
                self.emit(AgentEvent::Stream(OllamaStreamChunk::Error(e.view())));
                return self.finish(MessageStatus::Error);
            }
            let chat = ChatRequest {
                tab_id: req.tab_id.clone(),
                conversation_id: req.conversation_id.clone(),
                model: executor.clone(),
                messages: messages.clone(),
                context_length: deps.settings.context_length,
                think: think_value.clone(),
                cloud: None,
                compaction: req.compaction.clone(),
            };
            let (mut text, mut thinking) = (String::new(), String::new());
            let mut calls: Vec<(String, String, String)> = Vec::new();
            let mut stream_error = false;
            let mut usage: Option<TokenUsage> = None;
            let result = {
                let sink = &mut *self.sink;
                let gone = &mut self.gone;
                stream_chat_turn_with(
                    deps.state,
                    &chat,
                    use_tools,
                    dynamic.clone(),
                    &deps.cancel,
                    &mut |chunk| {
                        match &chunk {
                            OllamaStreamChunk::TextDelta(t) => text.push_str(t),
                            OllamaStreamChunk::ThinkingDelta(t) => thinking.push_str(t),
                            OllamaStreamChunk::ToolCallRequest {
                                call_id,
                                name,
                                arguments_json,
                            } => {
                                calls.push((call_id.clone(), name.clone(), arguments_json.clone()));
                                return Ok(());
                            }
                            OllamaStreamChunk::Done(u) => usage = Some(u.clone()),
                            OllamaStreamChunk::Error(_) => stream_error = true,
                            OllamaStreamChunk::HistoryTrimmed { .. } => {}
                        }
                        let r = sink(AgentEvent::Stream(chunk));
                        if r.is_err() {
                            *gone = true;
                        }
                        r
                    },
                )
                .await
            };
            // The meter shows the latest call, never a sum (Review Focus #3).
            if usage.is_some() {
                self.last_usage = usage;
            }
            match result {
                Err(AppError::StreamAborted(_)) => return self.finish(MessageStatus::Stopped),
                Err(e) => {
                    if !self.gone {
                        self.emit(AgentEvent::Stream(OllamaStreamChunk::Error(e.view())));
                        return self.finish(MessageStatus::Error);
                    }
                    return;
                }
                Ok(()) => {}
            }
            if stream_error {
                return self.finish(MessageStatus::Error);
            }
            if self.stopped() {
                return self.finish(MessageStatus::Stopped);
            }
            // Only native tool calling executes model-emitted tool_calls. Directed calls were
            // already executed above; router-disabled/plain routes ignore stray calls.
            if tool_mode != ToolCallingMode::Native {
                calls.clear();
            }
            if calls.is_empty() {
                return self.finish(MessageStatus::Complete);
            }
            // Parse (and repair) every call's arguments before acting. Repair is attempted for
            // every call; unresolvable JSON is returned to the model as a tool result and only
            // three failures in a row end the run (AI-4). The step limit counts each call (AI-5).
            let mut ordered: Vec<(String, String, Result<Value, String>)> =
                Vec::with_capacity(calls.len());
            for (call_id, name, raw) in &calls {
                let parsed = if parses_clean(raw) {
                    serde_json::from_str::<Value>(raw).map_err(|e| e.to_string())
                } else if raw.trim().is_empty() {
                    Ok(Value::Object(Default::default()))
                } else {
                    repair_tool_json(raw).map_err(|e| e.message().to_string())
                };
                ordered.push((call_id.clone(), name.clone(), parsed));
            }
            messages.push(ApiMessage {
                role: "assistant".into(),
                content: text,
                thinking: (!thinking.is_empty()).then_some(thinking),
                images: vec![],
                tool_calls: Some(
                    ordered
                        .iter()
                        .map(|(_, name, parsed)| ApiToolCall {
                            function: ApiToolFunction {
                                name: name.clone(),
                                arguments: parsed
                                    .clone()
                                    .unwrap_or_else(|_| Value::Object(Default::default())),
                            },
                        })
                        .collect(),
                ),
                tool_name: None,
            });

            for (call_id, name, parsed) in ordered {
                if self.stopped() {
                    return self.finish(MessageStatus::Stopped);
                }
                if steps >= max_steps {
                    self.emit(AgentEvent::StepLimitExceeded { steps: max_steps });
                    return self.finish(MessageStatus::Stopped);
                }
                steps += 1;
                let args = match parsed {
                    Ok(args) => {
                        consecutive_json_failures = 0;
                        args
                    }
                    Err(why) => {
                        consecutive_json_failures += 1;
                        let category = category_of(&name).unwrap_or(ToolCategory::Read);
                        self.tool_event(
                            &call_id,
                            &name,
                            "",
                            category,
                            &Target::default(),
                            ToolCallStatus::Error,
                        );
                        let out =
                            ToolOutput::error("The arguments were not valid JSON, try again.");
                        self.tool_result(&call_id, &out);
                        messages.push(ApiMessage {
                            role: "tool".into(),
                            content: out.text.clone(),
                            thinking: None,
                            images: vec![],
                            tool_calls: None,
                            tool_name: Some(name),
                        });
                        if consecutive_json_failures >= 3 {
                            let e = AppError::JsonRepairFailed(format!(
                                "three malformed tool calls in a row ({why})"
                            ));
                            self.emit(AgentEvent::Stream(OllamaStreamChunk::Error(e.view())));
                            self.finish(MessageStatus::Error);
                            return;
                        }
                        continue;
                    }
                };
                call_history.push((name.clone(), args.to_string()));
                if detect_repeated_call(&call_history) {
                    self.emit(AgentEvent::ToolLoopDetected { name });
                    return self.finish(MessageStatus::Stopped);
                }
                let end = self
                    .handle_call(&req, &mentions, tainted, &call_id, &name, &args)
                    .await;
                let (content, untrusted) = match end {
                    CallEnd::Stopped => return self.finish(MessageStatus::Stopped),
                    CallEnd::Result { text, untrusted } => (text, untrusted),
                };
                if untrusted {
                    tainted = true;
                }
                messages.push(ApiMessage {
                    role: "tool".into(),
                    content: truncate_tool_content(content, per_tool_chars),
                    thinking: None,
                    images: vec![],
                    tool_calls: None,
                    tool_name: Some(name),
                });
            }
        }
    }

    async fn handle_call(
        &mut self,
        req: &AgentRunRequest,
        mentions: &HashSet<String>,
        tainted: bool,
        call_id: &str,
        name: &str,
        args: &Value,
    ) -> CallEnd {
        let deps = self.deps;
        let args_json = args.to_string();
        let err_result = |run: &mut Self, category, target: &Target, msg: String| {
            run.tool_event(
                call_id,
                name,
                &args_json,
                category,
                target,
                ToolCallStatus::Error,
            );
            let out = ToolOutput::error(msg);
            run.tool_result(call_id, &out);
            CallEnd::Result {
                text: out.text,
                untrusted: false,
            }
        };
        let Some(category) = category_of(name) else {
            return err_result(
                self,
                ToolCategory::Read,
                &Target::default(),
                format!("unknown tool `{name}`"),
            );
        };
        if workspace_tool(name) && deps.workspace_root.is_none() {
            return err_result(
                self,
                category,
                &Target::default(),
                "No project folder is open, so project file/shell tools are unavailable. Open a folder to use them; OS actions (create_folder, open_app, open_path, run_shell) work without a folder.".to_string(),
            );
        }
        let shell_inv = if name == "run_terminal_command" {
            match parse_invocation(args) {
                Ok(i) => Some(i),
                Err(e) => return err_result(self, category, &Target::default(), e),
            }
        } else {
            None
        };
        let target = match resolve_target(&deps.sandbox, deps.workspace_root.as_deref(), name, args)
        {
            Ok(t) => t,
            Err(e) => {
                return err_result(
                    self,
                    category,
                    &Target::default(),
                    format!("{}: {}", e.kind(), e.message()),
                );
            }
        };
        if req.plan_mode && category != ToolCategory::Read {
            return err_result(
                self,
                category,
                &target,
                "Plan mode is read-only: no files were changed and no command was run. Present a plan and wait for the user to switch to Build mode.".to_string(),
            );
        }
        // Persistent "always" memory applies only to safe open actions and create_folder inside
        // the open workspace; never to run_shell or mutations outside the workspace. System
        // actions also key on the exact action+target/argv so one approval never covers another
        // app/command/path.
        let action_key = action_key_for(name, &target);
        let persistent = can_always_allow(name, &target, deps.workspace_root.as_deref());
        let always_allowed =
            persistent && deps.state.approvals.is_always_allowed(name, &action_key);
        let session_allowed = if category == ToolCategory::System {
            deps.state
                .approvals
                .is_session_allowed_target(&req.tab_id, name, category, &action_key)
        } else {
            deps.state
                .approvals
                .is_session_allowed(&req.tab_id, name, category)
        };
        let class = if always_allowed {
            super::policy::Classification {
                verdict: Verdict::Auto,
                tainted: false,
            }
        } else if let Some(inv) = &shell_inv {
            let root = deps.sandbox.root();
            let cwd = args
                .get("cwd")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|c| !c.is_empty())
                .map(|c| {
                    if c == "." || c == "./" {
                        root.to_path_buf()
                    } else {
                        let p = PathBuf::from(c);
                        if p.is_absolute() { p } else { root.join(p) }
                    }
                });
            shell_assess_in(&deps.settings, inv, tainted, Some(root), cwd.as_deref()).classification
        } else {
            classify(&PolicyInput {
                category,
                settings: &deps.settings,
                sensitive: target.sensitive,
                tainted,
                target_mentioned: target.rel.as_deref().is_some_and(|r| mentions.contains(r)),
                session_allowed,
            })
        };
        if class.verdict == Verdict::Ask {
            let replaces_existing = name == "write_file"
                && target
                    .abs
                    .as_deref()
                    .is_some_and(|p| std::path::Path::new(p).exists());
            self.tool_event(
                call_id,
                name,
                &args_json,
                category,
                &target,
                ToolCallStatus::PendingApproval,
            );
            let rx = deps.state.approvals.register(&deps.run_id, call_id);
            self.emit(AgentEvent::ApprovalRequired {
                call_id: call_id.into(),
                name: name.into(),
                category,
                arguments_json: args_json.clone(),
                resolved_target: target.abs.clone(),
                argv: shell_inv
                    .as_ref()
                    .map(|i| i.exec_argv.clone())
                    .or_else(|| target.argv.clone()),
                tainted: class.tainted,
                replaces_existing: Some(replaces_existing),
                can_always: Some(persistent),
            });
            let decision = tokio::select! {
                biased;
                _ = deps.cancel.cancelled() => {
                    deps.state.approvals.forget(&deps.run_id, call_id);
                    return CallEnd::Stopped;
                }
                d = tokio::time::timeout(APPROVAL_TIMEOUT, rx) => {
                    deps.state.approvals.forget(&deps.run_id, call_id);
                    match d { Ok(Ok(d)) => Some(d), _ => None }
                }
            };
            match decision {
                Some(ApprovalDecision::AllowOnce) => {}
                Some(ApprovalDecision::AllowSession) => {
                    if category == ToolCategory::Shell {
                        // Project command cards do not offer Session; treat a stray value as once (CODE-49).
                    } else if category == ToolCategory::System {
                        deps.state.approvals.allow_session_target(
                            &req.tab_id,
                            name,
                            category,
                            &action_key,
                        );
                    } else {
                        deps.state
                            .approvals
                            .allow_session(&req.tab_id, name, category);
                    }
                }
                Some(ApprovalDecision::AllowAlways) => {
                    if persistent {
                        deps.state.approvals.allow_always(name, &action_key);
                    } else if category == ToolCategory::System {
                        // Shell and outside-workspace mutations never get persistent consent.
                        deps.state.approvals.allow_session_target(
                            &req.tab_id,
                            name,
                            category,
                            &action_key,
                        );
                    } else {
                        deps.state
                            .approvals
                            .allow_session(&req.tab_id, name, category);
                    }
                }
                Some(ApprovalDecision::Deny) | None => {
                    let why = if decision.is_none() {
                        "The approval request timed out, so the call was not run."
                    } else {
                        "The user denied this call. Do not retry it; suggest an alternative or ask."
                    };
                    self.tool_event(
                        call_id,
                        name,
                        &args_json,
                        category,
                        &target,
                        ToolCallStatus::Denied,
                    );
                    let out = ToolOutput::error(why);
                    self.tool_result(call_id, &out);
                    return CallEnd::Result {
                        text: out.text,
                        untrusted: false,
                    };
                }
            }
        }
        // CODE-22: every file-changing tool (edit, shell, folder creation) takes the automatic
        // checkpoint first; a failure asks the user before continuing.
        if !self
            .checkpoint_before_change(req, call_id, name, category)
            .await
        {
            return CallEnd::Stopped;
        }
        self.tool_event(
            call_id,
            name,
            &args_json,
            category,
            &target,
            ToolCallStatus::Running,
        );
        let mut out = execute(deps, req, call_id, name, args).await;
        // Native tools and file contents may contain NULs; never persist them into a conversation.
        out.text.retain(|c| c != '\0');
        if let Some(change) = out.change.clone() {
            self.emit(AgentEvent::FileChanged(change));
        }
        let status = if out.is_error {
            ToolCallStatus::Error
        } else {
            ToolCallStatus::Completed
        };
        self.tool_event(call_id, name, &args_json, category, &target, status);
        self.tool_result(call_id, &out);
        CallEnd::Result {
            text: wrap_untrusted(name, &out.text),
            untrusted: matches!(
                category,
                ToolCategory::Read | ToolCategory::Shell | ToolCategory::System
            ),
        }
    }
}

fn path_in_workspace(abs: &str, workspace_root: &std::path::Path) -> bool {
    if !cfg!(windows) {
        return !workspace_root.as_os_str().is_empty()
            && Path::new(abs).starts_with(workspace_root);
    }
    let norm = |p: &str| {
        p.replace('\\', "/")
            .trim_end_matches('/')
            .to_ascii_lowercase()
    };
    let abs = norm(abs);
    let ws = norm(&workspace_root.to_string_lossy());
    !ws.is_empty() && (abs == ws || abs.starts_with(&format!("{ws}/")))
}

fn action_key_for(name: &str, target: &Target) -> String {
    let norm_path = |p: &str| {
        if cfg!(windows) {
            p.replace('\\', "/").to_ascii_lowercase()
        } else {
            p.to_string()
        }
    };
    match name {
        "open_app" => match &target.argv {
            Some(argv) => serde_json::to_string(argv).unwrap_or_default(),
            None => norm_path(target.abs.as_deref().unwrap_or("")),
        },
        "run_shell" => format!(
            "{}\u{1e}{}",
            norm_path(target.abs.as_deref().unwrap_or("")),
            serde_json::to_string(target.argv.as_deref().unwrap_or(&[])).unwrap_or_default()
        ),
        _ => norm_path(target.abs.as_deref().unwrap_or("")),
    }
}

fn home_root() -> Option<PathBuf> {
    let var = if cfg!(windows) {
        std::env::var_os("USERPROFILE")
    } else {
        std::env::var_os("HOME")
    };
    var.filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// True when `abs` is inside the open workspace or the user's home folder: programs there can
/// be changed by the user or the agent, so "Always" must not persist for them (SEC-21).
fn is_user_writable_program(abs: &str, workspace_root: Option<&Path>) -> bool {
    if workspace_root.is_some_and(|ws| path_in_workspace(abs, ws)) {
        return true;
    }
    home_root().is_some_and(|home| path_in_workspace(abs, &home))
}

/// Safe open actions and `create_folder` inside the open workspace may remember "Always"; shell
/// and mutations outside the workspace are session-only. `open_app` with launch arguments is
/// session-only so arbitrary argument combinations cannot persist. Programs inside the
/// workspace or home folder are never remembered (SEC-21).
fn can_always_allow(name: &str, target: &Target, workspace_root: Option<&std::path::Path>) -> bool {
    match name {
        "open_app" => {
            if target.argv.as_ref().is_none_or(|argv| argv.len() != 1) {
                return false;
            }
            let exe = target.abs.as_deref().or_else(|| {
                target
                    .argv
                    .as_ref()
                    .and_then(|a| a.first().map(String::as_str))
            });
            exe.is_some_and(|exe| !is_user_writable_program(exe, workspace_root))
        }
        "open_path" => target
            .abs
            .as_deref()
            .is_some_and(|abs| !system::is_risky_path(std::path::Path::new(abs))),
        "create_folder" => target
            .abs
            .as_deref()
            .zip(workspace_root)
            .is_some_and(|(abs, ws)| path_in_workspace(abs, ws)),
        _ => false,
    }
}

async fn execute(
    deps: &AgentDeps<'_>,
    req: &AgentRunRequest,
    call_id: &str,
    name: &str,
    args: &Value,
) -> ToolOutput {
    if name == "run_terminal_command" {
        return shell::run(&deps.sandbox, args, &deps.cancel).await;
    }
    if name == "run_shell" {
        return system::run_shell(args, deps.workspace_root.as_deref(), &deps.cancel).await;
    }
    if matches!(name, "create_folder" | "open_path" | "open_app") {
        let (name, args, ws) = (name.to_string(), args.clone(), deps.workspace_root.clone());
        let joined = tokio::task::spawn_blocking(move || match name.as_str() {
            "create_folder" => system::create_folder(&args, ws.as_deref()),
            "open_path" => system::open_path(&args, ws.as_deref()),
            "open_app" => system::open_app(&args, ws.as_deref()),
            _ => unreachable!(),
        })
        .await;
        return joined.unwrap_or_else(|e| ToolOutput::error(format!("system action crashed: {e}")));
    }
    let sb = deps.sandbox.clone();
    let snaps = deps.snaps.clone();
    let ctx = ChangeCtx {
        tab_id: req.tab_id.clone(),
        conversation_id: req.conversation_id.clone(),
        tool_call_id: Some(call_id.to_string()),
    };
    let (name, args) = (name.to_string(), args.clone());
    // Wire agent cancellation into blocking tools so aborting a long grep/write stops promptly.
    let cancel_flag = Arc::new(AtomicBool::new(deps.cancel.is_cancelled()));
    let watcher = {
        let flag = cancel_flag.clone();
        let token = deps.cancel.clone();
        tokio::spawn(async move {
            token.cancelled().await;
            flag.store(true, std::sync::atomic::Ordering::SeqCst);
        })
    };
    let flag = cancel_flag.clone();
    let joined = tokio::task::spawn_blocking(move || match name.as_str() {
        "read_file" => fs::read_file(&sb, &args),
        "list_directory" => fs::list_dir(&sb, &args),
        "grep_search" => fs::grep(&sb, &args, &flag),
        "write_file" => fs::write_file(&sb, &snaps, &ctx, &args),
        "edit_file" => fs::edit_file(&sb, &snaps, &ctx, &args),
        other => ToolOutput::error(format!("unknown tool `{other}`")),
    })
    .await;
    watcher.abort();
    if deps.cancel.is_cancelled() {
        return ToolOutput::error("The run was cancelled before this tool finished.");
    }
    joined.unwrap_or_else(|e| ToolOutput::error(format!("tool crashed: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn workspace_membership_respects_case_and_path_boundaries() {
        let root = Path::new("/home/user/Project");
        assert!(path_in_workspace("/home/user/Project/file", root));
        assert!(!path_in_workspace("/home/user/project/file", root));
        assert!(!path_in_workspace("/home/user/Project-other/file", root));
    }

    #[test]
    fn persistent_open_app_key_uses_canonical_argv_json_and_no_args_rule() {
        let base = Target {
            abs: Some(r"C:\Windows\notepad.exe".into()),
            argv: Some(vec![r"C:\Windows\notepad.exe".into()]),
            ..Target::default()
        };
        let with_args = Target {
            abs: Some(r"C:\Windows\notepad.exe".into()),
            argv: Some(vec![
                r"C:\Windows\notepad.exe".into(),
                "-Command".into(),
                "calc".into(),
            ]),
            ..Target::default()
        };
        let crafted = Target {
            abs: Some(r"C:\Windows\notepad.exe".into()),
            argv: Some(vec![r"C:\Windows\notepad.exe".into(), "a\u{1f}b".into()]),
            ..Target::default()
        };
        let split = Target {
            abs: Some(r"C:\Windows\notepad.exe".into()),
            argv: Some(vec![
                r"C:\Windows\notepad.exe".into(),
                "a".into(),
                "b".into(),
            ]),
            ..Target::default()
        };
        let upper = Target {
            abs: Some(r"C:\Windows\notepad.exe".into()),
            argv: Some(vec![r"C:\Windows\notepad.exe".into(), "-COMMAND".into()]),
            ..Target::default()
        };
        assert_eq!(
            action_key_for("open_app", &base),
            r#"["C:\\Windows\\notepad.exe"]"#
        );
        assert_ne!(
            action_key_for("open_app", &base),
            action_key_for("open_app", &with_args)
        );
        assert_ne!(
            action_key_for("open_app", &crafted),
            action_key_for("open_app", &split)
        );
        assert_ne!(
            action_key_for("open_app", &upper),
            action_key_for("open_app", &with_args)
        );
        // Persistent "Always" only for no-argument app launches and safe opens.
        assert!(can_always_allow("open_app", &base, None));
        assert!(!can_always_allow("open_app", &with_args, None));
        let safe_path = Target {
            abs: Some(r"C:\Users\Test\Documents\note.pdf".into()),
            ..Target::default()
        };
        assert!(can_always_allow("open_path", &safe_path, None));
        assert!(!can_always_allow("run_shell", &base, None));
        let exe = Target {
            abs: Some(r"C:\Users\Test\Downloads\setup.exe".into()),
            ..Target::default()
        };
        assert!(!can_always_allow("open_path", &exe, None));
        let doc_a = Target {
            abs: Some(r"C:\Users\Test\Documents\a.pdf".into()),
            argv: None,
            ..Target::default()
        };
        let doc_b = Target {
            abs: Some(r"C:\Users\Test\Documents\b.pdf".into()),
            argv: None,
            ..Target::default()
        };
        assert_ne!(
            action_key_for("open_app", &doc_a),
            action_key_for("open_app", &doc_b)
        );
        assert!(!can_always_allow("open_app", &doc_a, None));
        assert!(!can_always_allow("open_path", &base, None)); // executable: not persistent-always
        let (root, outside_path, inside_path) = if cfg!(windows) {
            (
                r"C:\Users\Test\Project",
                r"C:\Users\Test\Documents\new",
                r"C:\Users\Test\Project\new",
            )
        } else {
            (
                "/home/test/Project",
                "/home/test/Documents/new",
                "/home/test/Project/new",
            )
        };
        let outside = Target {
            abs: Some(outside_path.into()),
            ..Target::default()
        };
        assert!(!can_always_allow(
            "create_folder",
            &outside,
            Some(Path::new(root))
        ));
        let inside = Target {
            abs: Some(inside_path.into()),
            ..Target::default()
        };
        assert!(can_always_allow(
            "create_folder",
            &inside,
            Some(Path::new(root))
        ));
    }
}
