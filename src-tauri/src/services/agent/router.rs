//! Deterministic local router pass and directed tool-call JSON helpers.
//!
//! The router is a small local model (default `slate-router` when installed) prompted with a
//! fixed system prompt and Ollama's structured-output schema (`format`), temperature `0`.
//! Its output only selects the route/executor/tool/thinking flags; it can never grant a tool
//! permission. When no router model is available (or the call is blocked/fails), a deterministic
//! keyword classifier produces the same decision shape so runs stay predictable and offline.
//!
//! Directed tool calling is the fallback for executors that do not advertise Ollama's native
//! `tools` capability: the tool/router role emits a schema-constrained `{action,name,arguments}`
//! object that the agent loop validates and executes through the same policy/approval path.

use std::sync::LazyLock;

use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use crate::models::{ApiMessage, AppSettings, ChatRequest, OllamaStreamChunk, RouteKind};
use crate::services::agent::prompt::TOOLS_JSON;
use crate::services::agent::registry::category_of;
use crate::services::agent::repair::repair_tool_json;
use crate::services::agent::tools::wrap_untrusted;
use crate::services::model_roles::is_cloud_model;
use crate::services::ollama_bridge::{TurnTuning, stream_chat_turn_with_tuning};
use crate::state::AppState;

/// Fixed system prompt for the router model (no dynamic data: cache-friendly).
pub const ROUTER_SYSTEM_PROMPT: &str = "\
You are Slate's local router. Classify the user's request into one route and reply with only \
a JSON object matching the schema. Never call tools, never grant permissions, never answer the \
request. Routes: chat (conversation/question), tool (look up files or run commands), vision \
(image understanding), code_edit (change source files). Set tools=true for tool and code_edit. \
Set thinking=off for chat/vision and default or on for tool/code_edit. executor is chat, except \
vision asks for the vision role.";

/// Fixed system prompt for the directed tool-caller model.
pub const DIRECTED_TOOL_SYSTEM_PROMPT: &str = "\
You are Slate's tool caller. Given the user's task and previous tool results, decide whether \
to call one available tool now. Reply with only a JSON object matching the schema: action is \
none or call; name must be one of the available tool names; arguments must be a JSON object \
with the tool arguments. Do not explain. Call at most one tool per reply. You cannot grant \
permissions: the user approves or denies mutating actions. Never invent file contents or \
command output.";

fn router_schema() -> Value {
    static SCHEMA: LazyLock<Value> = LazyLock::new(|| {
        json!({
            "type": "object",
            "properties": {
                "route": { "type": "string", "enum": ["chat", "tool", "vision", "code_edit"] },
                "tools": { "type": "boolean" },
                "thinking": { "type": "string", "enum": ["off", "default", "on"] },
                "executor": { "type": "string", "enum": ["chat", "tool", "vision"] }
            },
            "required": ["route", "tools", "thinking", "executor"],
            "additionalProperties": false
        })
    });
    SCHEMA.clone()
}

fn directed_tool_schema() -> Value {
    let names = crate::services::agent::prompt::builtin_tool_names();
    json!({
        "type": "object",
        "properties": {
            "action": { "type": "string", "enum": ["none", "call"] },
            "name": { "type": "string", "enum": names },
            "arguments": { "type": "object" }
        },
        "required": ["action"],
        "additionalProperties": false
    })
}

/// Parsed router decision (internal before it becomes `RouteInfo`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RouterOutput {
    pub route: RouteKind,
    pub tools: bool,
    pub thinking: String,
    /// Role hint: `chat`, `tool`, or `vision`.
    pub executor: String,
}

fn truncate_chars(s: &str, max: usize) -> String {
    let count = s.chars().count();
    if count <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max).collect();
    out.push('…');
    out
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| haystack.contains(n))
}

/// Deterministic keyword classifier used when no router model is available or its call fails.
/// Deterministic action-intent guard. When true, the router may not strip tools or downgrade the
/// route to plain chat: the model must be able to act (create folder/open app/run shell/etc.).
pub fn is_action_intent(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    contains_any(
        &lower,
        &[
            "open ",
            "launch ",
            "start ",
            "list ",
            "read ",
            "show me",
            "create ",
            "make ",
            "mkdir",
            "new folder",
            "new directory",
            "run ",
            "execute ",
            "install ",
            "uninstall ",
            "rename ",
            "move ",
            "copy ",
            "delete ",
            "remove ",
            "explorer",
            "notepad",
            "calculator",
            "settings",
            "cmd",
            "powershell",
            "terminal",
            "folder",
            "directory",
        ],
    )
}

pub fn heuristic_route(message: &str, has_images: bool) -> RouterOutput {
    if has_images {
        return RouterOutput {
            route: RouteKind::Vision,
            tools: false,
            thinking: "off".into(),
            executor: "vision".into(),
        };
    }
    let lower = message.to_ascii_lowercase();
    let code_edit = contains_any(
        &lower,
        &[
            "edit",
            "refactor",
            "rename",
            "rewrite",
            "modify",
            "implement",
            "patch",
            "fix ",
            "fixes",
            "write ",
            "change ",
            "update ",
            "replace ",
            "add ",
            "remove ",
            "delete ",
            "create ",
            "apply ",
        ],
    );
    let tool = contains_any(
        &lower,
        &[
            "read ",
            "open ",
            "list",
            "search",
            "grep",
            "find ",
            "run ",
            "execute",
            "terminal",
            "command",
            "test",
            "build",
            "inspect",
            "show me",
            "cat ",
            "git ",
            "directory",
            "shell",
            "npm ",
            "cargo ",
            "file",
        ],
    );
    if code_edit {
        RouterOutput {
            route: RouteKind::CodeEdit,
            tools: true,
            thinking: "default".into(),
            executor: "chat".into(),
        }
    } else if tool {
        RouterOutput {
            route: RouteKind::Tool,
            tools: true,
            thinking: "default".into(),
            executor: "chat".into(),
        }
    } else {
        RouterOutput {
            route: RouteKind::Chat,
            tools: false,
            thinking: "off".into(),
            executor: "chat".into(),
        }
    }
}

fn canonical_route(raw: &str) -> Option<RouteKind> {
    let s = raw.trim().to_ascii_lowercase().replace(['-', ' '], "_");
    match s.as_str() {
        "chat" | "answer" | "general" | "conversation" | "respond" => Some(RouteKind::Chat),
        "tool" | "tools" | "tool_call" | "agent" | "function" | "lookup" => Some(RouteKind::Tool),
        "vision" | "image" | "images" | "multimodal" => Some(RouteKind::Vision),
        "code_edit" | "codeedit" | "edit" | "code" | "code_change" | "write" | "coder" => {
            Some(RouteKind::CodeEdit)
        }
        "" => None,
        _ => None,
    }
}

fn canonical_thinking(v: Option<&Value>, default: &str) -> String {
    match v {
        Some(Value::Bool(true)) => "on".into(),
        Some(Value::Bool(false)) => "off".into(),
        Some(Value::String(s)) => match s.trim().to_ascii_lowercase().as_str() {
            "" | "default" | "model" | "auto" => "default".into(),
            "off" | "false" | "none" | "no" => "off".into(),
            "on" | "true" | "yes" => "on".into(),
            other => other.to_string(),
        },
        _ => default.to_string(),
    }
}

/// Parse a router model reply, tolerating fences/prose via the shared JSON repair pass.
pub fn parse_router_output(raw: &str) -> Result<RouterOutput, AppError> {
    let obj = repair_tool_json(raw)?;
    let route_raw = obj
        .get("route")
        .or_else(|| obj.get("kind"))
        .or_else(|| obj.get("intent"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let route = canonical_route(route_raw)
        .ok_or_else(|| AppError::JsonRepairFailed(format!("unknown route `{route_raw}`")))?;
    let tools = obj
        .get("tools")
        .or_else(|| obj.get("use_tools"))
        .and_then(Value::as_bool)
        .unwrap_or(matches!(route, RouteKind::Tool | RouteKind::CodeEdit));
    let default_think = if matches!(route, RouteKind::Tool | RouteKind::CodeEdit) {
        "default"
    } else {
        "off"
    };
    let thinking = canonical_thinking(
        obj.get("thinking").or_else(|| obj.get("think")),
        default_think,
    );
    let executor = obj
        .get("executor")
        .or_else(|| obj.get("executor_role"))
        .and_then(Value::as_str)
        .map(|s| s.trim().to_ascii_lowercase())
        .map(|s| match s.as_str() {
            "vision" | "vision_role" => "vision",
            "tool" | "tool_role" => "tool",
            _ => "chat",
        })
        .unwrap_or("chat")
        .to_string();
    Ok(RouterOutput {
        route,
        tools,
        thinking,
        executor,
    })
}

/// The user's configured thinking mode from the request/settings (`off` when unset).
pub fn user_thinking_setting(req_think: Option<&Value>, settings: &AppSettings) -> String {
    if let Some(v) = req_think {
        match v {
            Value::String(s) if !s.trim().is_empty() => return s.trim().to_string(),
            Value::Bool(true) => return "on".to_string(),
            Value::Bool(false) => return "off".to_string(),
            _ => {}
        }
    }
    settings
        .thinking_setting
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("off")
        .to_string()
}

/// Merge the user's explicit thinking setting with the route's choice. Explicit user values
/// (`off`, `on`, or a named level) always win; when the user picked "Model default" the router
/// chooses a fast `off` for chat/vision and the route's flag (`off`/`default`/`on`) for
/// tool/code_edit work.
pub fn effective_thinking(user_setting: &str, route: RouteKind, router_thinking: &str) -> String {
    let user = user_setting.trim();
    let user = if user.is_empty() { "off" } else { user };
    if !user.eq_ignore_ascii_case("default") {
        return user.to_string();
    }
    match route {
        RouteKind::Chat | RouteKind::Vision => "off".into(),
        RouteKind::Tool | RouteKind::CodeEdit => {
            if router_thinking.eq_ignore_ascii_case("off") {
                "off".into()
            } else if router_thinking.eq_ignore_ascii_case("on") {
                "on".into()
            } else {
                "default".into()
            }
        }
    }
}

/// One internal constrained model reply (router or directed tool caller).
#[derive(Debug, Clone, Default)]
pub struct ConstrainedReply {
    pub text: String,
    /// First native tool call, if a model emitted one despite no tool schemas.
    pub tool_call: Option<(String, String)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ModelTurnError {
    Cancelled,
    Failed(String),
}

/// Run one internal deterministic turn (fixed override prompt, temp 0, schema format, no tools)
/// through the shared bridge, so GPU placement preflight, context cap and cancellation apply.
#[allow(clippy::too_many_arguments)]
pub async fn run_constrained_turn(
    state: &AppState,
    tab_id: &str,
    conversation_id: &str,
    model: &str,
    system_prompt: &'static str,
    format: Value,
    user_prompt: String,
    context_length: u32,
    cancel: &CancellationToken,
) -> Result<ConstrainedReply, ModelTurnError> {
    if is_cloud_model(model) {
        return Err(ModelTurnError::Failed(
            "internal router/tool turns require a local model".into(),
        ));
    }
    let request = ChatRequest {
        tab_id: tab_id.to_string(),
        conversation_id: conversation_id.to_string(),
        model: model.to_string(),
        messages: vec![ApiMessage {
            role: "user".into(),
            content: user_prompt,
            thinking: None,
            images: vec![],
            tool_calls: None,
            tool_name: None,
        }],
        context_length,
        think: Some(Value::String("off".into())),
        cloud: None,
        compaction: None,
    };
    let tuning = TurnTuning {
        system_prompt: Some(system_prompt),
        temperature: Some(0.0),
        format: Some(format),
    };
    let mut reply = ConstrainedReply::default();
    let mut error: Option<String> = None;
    let result =
        stream_chat_turn_with_tuning(state, &request, false, None, tuning, cancel, &mut |chunk| {
            match chunk {
                OllamaStreamChunk::TextDelta(t) => reply.text.push_str(&t),
                OllamaStreamChunk::ToolCallRequest {
                    name,
                    arguments_json,
                    ..
                } => {
                    if reply.tool_call.is_none() {
                        reply.tool_call = Some((name, arguments_json));
                    }
                }
                OllamaStreamChunk::Error(view) => {
                    error = Some(format!("{}: {}", view.kind, view.message));
                }
                _ => {}
            }
            Ok(())
        })
        .await;
    match result {
        Err(AppError::StreamAborted(_)) => Err(ModelTurnError::Cancelled),
        Err(e) => Err(ModelTurnError::Failed(format!(
            "{}: {}",
            e.kind(),
            e.message()
        ))),
        Ok(()) => {
            if let Some(e) = error {
                return Err(ModelTurnError::Failed(e));
            }
            Ok(reply)
        }
    }
}

/// Run the local router model for one run. `context_length` is capped by the caller (small
/// prompt, tiny model).
#[allow(clippy::too_many_arguments)]
pub async fn run_router_turn(
    state: &AppState,
    tab_id: &str,
    conversation_id: &str,
    router_model: &str,
    user_message: &str,
    has_images: bool,
    context_length: u32,
    cancel: &CancellationToken,
) -> Result<RouterOutput, ModelTurnError> {
    let prompt = format!(
        "OS: {}\nShell: {}\nWorkspace agent run: true\nImages attached: {has_images}\nUser request:\n{}",
        crate::services::agent::env_context::os_description(),
        crate::services::agent::env_context::shell_description(),
        truncate_chars(user_message.trim(), 4000)
    );
    let reply = run_constrained_turn(
        state,
        tab_id,
        conversation_id,
        router_model,
        ROUTER_SYSTEM_PROMPT,
        router_schema(),
        prompt,
        context_length,
        cancel,
    )
    .await?;
    parse_router_output(&reply.text).map_err(|e| ModelTurnError::Failed(e.message().to_string()))
}

#[derive(Debug, Clone, PartialEq)]
pub enum DirectedDecision {
    None,
    Call { name: String, arguments: Value },
}

fn validate_tool_name(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::JsonRepairFailed("missing tool name".into()));
    }
    if category_of(name).is_none() {
        return Err(AppError::JsonRepairFailed(format!("unknown tool `{name}`")));
    }
    Ok(name.to_string())
}

fn parse_arguments(value: Option<&Value>) -> Result<Value, AppError> {
    match value {
        None | Some(Value::Null) => Ok(Value::Object(Default::default())),
        Some(Value::Object(_)) => Ok(value.cloned().unwrap_or(Value::Null)),
        Some(Value::String(s)) if s.trim().is_empty() => Ok(Value::Object(Default::default())),
        Some(Value::String(s)) => repair_tool_json(s),
        Some(_) => Err(AppError::JsonRepairFailed(
            "tool arguments must be a JSON object".into(),
        )),
    }
}

/// Parse a directed tool-caller reply into a validated built-in tool call or `None`.
pub fn parse_directed_tool_call(raw: &str) -> Result<DirectedDecision, AppError> {
    let obj = repair_tool_json(raw)?;
    let action = obj
        .get("action")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_ascii_lowercase());
    if let Some(action) = action.as_deref() {
        if matches!(action, "none" | "no" | "no_call" | "nothing" | "stop") {
            return Ok(DirectedDecision::None);
        }
        if !matches!(action, "call" | "tool" | "use" | "invoke") {
            return Err(AppError::JsonRepairFailed(format!(
                "unknown directed tool action `{action}`"
            )));
        }
    }
    // Accept a nested { function: { name, arguments } } wrapper too.
    let source = obj
        .get("function")
        .filter(|v| v.is_object())
        .unwrap_or(&obj);
    let name = source
        .get("name")
        .or_else(|| source.get("tool"))
        .and_then(Value::as_str)
        .or_else(|| obj.get("name").and_then(Value::as_str))
        .or_else(|| obj.get("tool").and_then(Value::as_str));
    let Some(name) = name else {
        // Missing action and missing name is not a valid decision.
        return Err(AppError::JsonRepairFailed(
            "directed tool call needs an action and tool name".into(),
        ));
    };
    let name = validate_tool_name(name)?;
    let arguments = parse_arguments(
        source
            .get("arguments")
            .or_else(|| source.get("args"))
            .or_else(|| source.get("parameters")),
    )?;
    Ok(DirectedDecision::Call { name, arguments })
}

/// One previous directed tool call (AI-2): name, arguments and raw result. Kept so the helper
/// model can see which files it already touched and with what arguments.
#[derive(Debug, Clone, PartialEq)]
pub struct DirectedStep {
    pub name: String,
    pub arguments: Value,
    pub result: String,
}

/// Prompt for the directed tool helper (AI-2). Includes the `<env>` block, recent turns and
/// prior tool calls with arguments; each result is shortened *before* being wrapped as untrusted
/// so the closing marker is never cut off, and older results are dropped to stay within the
/// helper's own context memory.
pub fn directed_prompt(
    task: &str,
    env: &str,
    recent: &[(String, String)],
    previous: &[DirectedStep],
    context_length: u32,
) -> String {
    let ctx = context_length.clamp(2048, 8192) as usize;
    // ~3 bytes per token (request_builder::est_tokens) with room kept for the reply.
    let total_chars = ctx.saturating_sub(384) * 3;
    let mut out = String::new();
    out.push_str("Available tools:\n");
    out.push_str(TOOLS_JSON);
    let env = env.trim();
    if !env.is_empty() {
        out.push_str("\n\n");
        out.push_str(&truncate_chars(env, 1400));
    }
    if !recent.is_empty() {
        out.push_str("\n\nRecent conversation:\n");
        for (role, content) in recent {
            out.push_str(&format!(
                "{role}: {}\n",
                truncate_chars(content.trim(), 300)
            ));
        }
    }
    out.push_str("\n\nUser task:\n");
    let task_cap = (ctx * 3 / 4).clamp(600, 3000);
    out.push_str(&truncate_chars(task.trim(), task_cap));
    let tail =
        "\nChoose the next tool call, or action \"none\" when enough information is available.";
    let mut avail = total_chars.saturating_sub(out.len() + tail.len() + 64);
    let per_result_cap = (ctx * 3).clamp(1200, 12_000);
    let mut entries: Vec<String> = Vec::new();
    for step in previous.iter().rev() {
        let args = truncate_chars(&step.arguments.to_string(), 400);
        let overhead = 48 + step.name.len() + args.len();
        if avail <= overhead + 120 && !entries.is_empty() {
            break;
        }
        let room = avail.saturating_sub(overhead).min(per_result_cap).max(120);
        // Shorten before wrapping: the untrusted closing marker is always complete.
        let raw = truncate_chars(step.result.trim(), room);
        let entry = format!(
            "- {} arguments: {}\n{}\n",
            step.name,
            args,
            wrap_untrusted(&step.name, &raw)
        );
        if entry.len() > avail && !entries.is_empty() {
            break;
        }
        avail = avail.saturating_sub(entry.len());
        entries.push(entry);
    }
    if !entries.is_empty() {
        out.push_str("\n\nPrevious tool calls (oldest kept first):\n");
        for entry in entries.iter().rev() {
            out.push_str(entry);
        }
    }
    out.push_str(tail);
    out
}

/// Ask the directed tool-caller (tool/router role) for the next tool decision.
#[allow(clippy::too_many_arguments)]
pub async fn run_directed_tool_turn(
    state: &AppState,
    tab_id: &str,
    conversation_id: &str,
    caller_model: &str,
    task: &str,
    env: &str,
    recent: &[(String, String)],
    previous: &[DirectedStep],
    context_length: u32,
    cancel: &CancellationToken,
) -> Result<DirectedDecision, ModelTurnError> {
    let prompt = directed_prompt(task, env, recent, previous, context_length);
    let reply = run_constrained_turn(
        state,
        tab_id,
        conversation_id,
        caller_model,
        DIRECTED_TOOL_SYSTEM_PROMPT,
        directed_tool_schema(),
        prompt,
        context_length,
        cancel,
    )
    .await?;
    match parse_directed_tool_call(&reply.text) {
        Ok(d) => Ok(d),
        Err(parse_err) => {
            // Resilience: a model that emitted a native tool call instead of JSON still goes
            // through the same validation and policy path.
            if let Some((name, raw_args)) = reply.tool_call {
                let name = validate_tool_name(&name)
                    .map_err(|e| ModelTurnError::Failed(e.message().to_string()))?;
                let arguments = repair_tool_json(&raw_args)
                    .map_err(|e| ModelTurnError::Failed(e.message().to_string()))?;
                return Ok(DirectedDecision::Call { name, arguments });
            }
            Err(ModelTurnError::Failed(parse_err.message().to_string()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heuristic_routes_cover_chat_tool_code_edit_and_vision() {
        let chat = heuristic_route("hello there, how are you?", false);
        assert_eq!(chat.route, RouteKind::Chat);
        assert!(!chat.tools);
        assert_eq!(chat.thinking, "off");

        let tool = heuristic_route("read src/main.ts and list the directory", false);
        assert_eq!(tool.route, RouteKind::Tool);
        assert!(tool.tools);

        let edit = heuristic_route("refactor and rename the counter state in App.tsx", false);
        assert_eq!(edit.route, RouteKind::CodeEdit);
        assert!(edit.tools);
        assert_eq!(edit.thinking, "default");

        let vision = heuristic_route("fix this screenshot", true);
        assert_eq!(vision.route, RouteKind::Vision);
        assert!(!vision.tools);
        assert_eq!(vision.executor, "vision");
    }

    #[test]
    fn action_intent_and_text_only_listing_are_guarded() {
        for phrase in [
            "open notepad",
            "create a folder called notes in Documents",
            "list the files in this workspace",
            "run a PowerShell command to check the date",
        ] {
            assert!(is_action_intent(phrase), "should guard: {phrase}");
        }
        assert!(!is_action_intent("what os am i on?"));
        let listing = heuristic_route("List the files in the workspace", false);
        assert_ne!(listing.route, RouteKind::Vision);
        assert!(listing.tools);
        let vision = heuristic_route("describe this screenshot", true);
        assert_eq!(vision.route, RouteKind::Vision);
        assert_eq!(vision.executor, "vision");
    }

    #[test]
    fn router_output_parses_valid_fenced_and_prose_json() {
        let valid = r#"{"route":"code_edit","tools":true,"thinking":"default","executor":"chat"}"#;
        assert_eq!(
            parse_router_output(valid).unwrap(),
            RouterOutput {
                route: RouteKind::CodeEdit,
                tools: true,
                thinking: "default".into(),
                executor: "chat".into(),
            }
        );
        let fenced = "```json\n{\"route\":\"vision\",\"tools\":false,\"thinking\":\"off\",\"executor\":\"vision\"}\n```";
        assert_eq!(
            parse_router_output(fenced).unwrap().route,
            RouteKind::Vision
        );
        let prose = "Decision: {\"route\":\"tool\",\"tools\":true,\"thinking\":\"on\",\"executor\":\"tool\"} done";
        let p = parse_router_output(prose).unwrap();
        assert_eq!(p.route, RouteKind::Tool);
        assert_eq!(p.executor, "tool");
        // Aliases and bool thinking are tolerated.
        let alias = r#"{"route":"chat","thinking":false}"#;
        let a = parse_router_output(alias).unwrap();
        assert_eq!(a.route, RouteKind::Chat);
        assert!(!a.tools);
        assert_eq!(a.thinking, "off");
        assert!(parse_router_output(r#"{"route":"nonsense","tools":true}"#).is_err());
        assert!(parse_router_output("not json").is_err());
    }

    #[test]
    fn thinking_merge_respects_off_and_route_choices() {
        // Explicit user settings always win.
        assert_eq!(effective_thinking("off", RouteKind::CodeEdit, "on"), "off");
        assert_eq!(effective_thinking("on", RouteKind::Chat, "off"), "on");
        assert_eq!(
            effective_thinking("high", RouteKind::CodeEdit, "default"),
            "high"
        );
        // Model-default lets the router select the route flag.
        assert_eq!(effective_thinking("default", RouteKind::Chat, "on"), "off");
        assert_eq!(
            effective_thinking("default", RouteKind::Vision, "on"),
            "off"
        );
        assert_eq!(
            effective_thinking("default", RouteKind::Tool, "default"),
            "default"
        );
        assert_eq!(
            effective_thinking("default", RouteKind::CodeEdit, "on"),
            "on"
        );
        assert_eq!(effective_thinking("default", RouteKind::Tool, "off"), "off");
        assert_eq!(effective_thinking("", RouteKind::Chat, "default"), "off");
    }

    #[test]
    fn user_thinking_uses_request_then_settings_default_off() {
        let settings = AppSettings::default();
        assert_eq!(user_thinking_setting(None, &settings), "off");
        assert_eq!(
            user_thinking_setting(Some(&Value::String("on".into())), &settings),
            "on"
        );
        assert_eq!(
            user_thinking_setting(Some(&Value::Bool(false)), &settings),
            "off"
        );
        let on = AppSettings {
            thinking_setting: Some("default".into()),
            ..AppSettings::default()
        };
        assert_eq!(user_thinking_setting(None, &on), "default");
        assert_eq!(user_thinking_setting(Some(&Value::Null), &on), "default");
    }

    #[test]
    fn directed_tool_call_parses_none_call_wrappers_and_repairs() {
        assert_eq!(
            parse_directed_tool_call(r#"{"action":"none"}"#).unwrap(),
            DirectedDecision::None
        );
        assert_eq!(
            parse_directed_tool_call(
                "```json\n{\"action\":\"call\",\"name\":\"read_file\",\"arguments\":{\"path\":\"a.ts\",}}\n```"
            )
            .unwrap(),
            DirectedDecision::Call {
                name: "read_file".into(),
                arguments: json!({"path":"a.ts"}),
            }
        );
        // String-wrapped arguments and a function wrapper.
        let wrapped = r#"{"action":"call","function":{"name":"grep_search","arguments":"{\"query\":\"fn x\"}"}}"#;
        assert_eq!(
            parse_directed_tool_call(wrapped).unwrap(),
            DirectedDecision::Call {
                name: "grep_search".into(),
                arguments: json!({"query":"fn x"}),
            }
        );
        // Native-style object without action is accepted when it names a built-in tool.
        assert_eq!(
            parse_directed_tool_call(r#"{"name":"list_directory","arguments":{}}"#).unwrap(),
            DirectedDecision::Call {
                name: "list_directory".into(),
                arguments: json!({}),
            }
        );
        assert!(
            parse_directed_tool_call(
                r#"{"action":"call","name":"delete_everything","arguments":{}}"#
            )
            .is_err()
        );
        assert!(parse_directed_tool_call(r#"{"action":"explode"}"#).is_err());
        assert!(parse_directed_tool_call(r#"{"arguments":{}}"#).is_err());
    }
}
