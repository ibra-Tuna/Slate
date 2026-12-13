//! Shared IPC contract (roadmap §3.2). Every type here is exported to
//! `src/shared/bindings.ts` by `tests/bindings.rs` (never hand-edit that file).
//!
//! Conventions:
//! - All structs use `#[serde(rename_all = "camelCase")]`.
//! - String-literal unions from §3.2 are Rust enums with camelCase variants.
//! - Tagged unions (`MessageBlock`, `OllamaStreamChunk`, `AgentEvent`) are adjacently or
//!   internally tagged with `type` so the TS side gets a discriminated union.
//! - Every u64 crossing IPC (`sizeBytes`, `sizeVramBytes`, `*DurationNs`, `maxContextLength`,
//!   `completed`/`total`, `durationMs`) is < 2^53 and exported as `number`
//!   (`dangerously_cast_bigints_to_number`, pinned by `tests/bindings.rs`).
//! - Every persisted root type carries `schemaVersion`.
//! - No `#[serde(default)]` on contract types: it would make the exported TS fields optional.
//!   Reading older or partial files goes through [`from_json_with_defaults`] (Task 1.1 adds
//!   versioned migrations on top).

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

/// Current schema versions of persisted root types (`services/migrations.rs` upgrades older
/// files; newer files open read-only).
/// Settings v2 (Task 1.1): `themeMode`/`accentColor` replaced by `appearance`.
pub const SETTINGS_SCHEMA_VERSION: u32 = 2;
pub const CONVERSATION_SCHEMA_VERSION: u32 = 1;
pub const WORKSPACE_SCHEMA_VERSION: u32 = 1;

pub const DEFAULT_OLLAMA_BASE_URL: &str = "http://localhost:11434";
pub const DEFAULT_CONTEXT_LENGTH: u32 = 32768;
/// Default Ollama `keep_alive` (how long a model stays loaded after the last request).
pub const DEFAULT_KEEP_ALIVE: &str = "5m";
pub const DEFAULT_MAX_TOOL_STEPS: u32 = 25;

/// Deserializes `value` on top of `T::default()`: missing (or extra) object keys at any depth
/// fall back to the default. Used to load settings written by older builds.
pub fn from_json_with_defaults<T>(value: serde_json::Value) -> Result<T, serde_json::Error>
where
    T: Default + Serialize + serde::de::DeserializeOwned,
{
    let mut base = serde_json::to_value(T::default())?;
    merge_json(&mut base, value);
    serde_json::from_value(base)
}

fn merge_json(base: &mut serde_json::Value, patch: serde_json::Value) {
    match (base, patch) {
        (serde_json::Value::Object(b), serde_json::Value::Object(p)) => {
            for (k, v) in p {
                match b.get_mut(&k) {
                    Some(slot) => merge_json(slot, v),
                    None => {
                        b.insert(k, v);
                    }
                }
            }
        }
        (slot, v) => *slot = v,
    }
}

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub schema_version: u32,
    /// Default `http://localhost:11434`.
    pub ollama_base_url: String,
    /// A non-loopback base URL needs this (HttpEgress).
    pub allow_remote_ollama: bool,
    pub default_model: Option<String>,
    /// Ceiling; effective = min(this, model max, fitContext). Default 32768.
    pub context_length: u32,
    /// `"default"|"off"|"on"|` or an exact `/api/show` named value.
    pub thinking_setting: Option<String>,
    /// How long Ollama keeps a model loaded after a reply: `"5m"`, `"30m"`, `"-1"` (forever) or
    /// `"0"` (unload at once). Sent as `keep_alive` on every chat request.
    pub keep_alive: String,
    /// Model backup root, validated against MANIFEST.json (Task 0.8 resolves the default).
    pub model_root: String,
    pub auto_approve_reads: bool,
    pub auto_approve_edits: bool,
    pub auto_approve_shell: bool,
    /// Exact argv prefixes, e.g. `"npm test"`, `"cargo test"`, `"git status"`.
    pub shell_allowlist: Vec<String>,
    pub allow_outside_workspace: bool,
    pub max_tool_steps: u32,
    pub shortcuts: HashMap<String, String>,
    /// Skill path -> content hash (C-30).
    pub enabled_skills: HashMap<String, String>,
    pub appearance: Appearance,
    pub ui: UiPrefs,
    pub voice: VoicePrefs,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            schema_version: SETTINGS_SCHEMA_VERSION,
            ollama_base_url: DEFAULT_OLLAMA_BASE_URL.into(),
            allow_remote_ollama: false,
            default_model: None,
            context_length: DEFAULT_CONTEXT_LENGTH,
            thinking_setting: None,
            keep_alive: DEFAULT_KEEP_ALIVE.into(),
            model_root: String::new(),
            auto_approve_reads: true,
            auto_approve_edits: false,
            auto_approve_shell: false,
            shell_allowlist: Vec::new(),
            allow_outside_workspace: false,
            max_tool_steps: DEFAULT_MAX_TOOL_STEPS,
            shortcuts: HashMap::new(),
            enabled_skills: HashMap::new(),
            appearance: Appearance::default(),
            ui: UiPrefs::default(),
            voice: VoicePrefs::default(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Appearance {
    /// ThemeId: dark|light|oled|nocturne|moss|dusk|espresso|nord|oceanic|sand|mist|lavender.
    pub theme: String,
    /// Pair = last dark + last light theme.
    pub follow_system: bool,
    /// compact|comfortable|spacious.
    pub density: String,
    /// 13|14|15|16.
    pub font_size: u8,
    /// system|reduce|full.
    pub reduce_motion: String,
    /// "JetBrains Mono" | "Google Sans Code".
    pub mono_font: String,
    /// right|left.
    pub user_align: String,
}

impl Default for Appearance {
    fn default() -> Self {
        Self {
            theme: "dark".into(),
            follow_system: false,
            density: "comfortable".into(),
            font_size: 14,
            reduce_motion: "system".into(),
            mono_font: "JetBrains Mono".into(),
            user_align: "right".into(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UiPrefs {
    pub drawer_open: bool,
    pub drawer_width: u16,
    /// threads|history|files.
    pub left_pane: String,
    pub inspector_open: bool,
    pub inspector_width: u16,
    pub terminal_open: bool,
    pub terminal_height: u16,
    /// enter|ctrlEnter.
    pub send_key: String,
    pub confirm_destructive: bool,
    pub show_hints: bool,
    pub language: String,
    /// restoreLast|newSession.
    pub startup: String,
}

impl Default for UiPrefs {
    fn default() -> Self {
        Self {
            drawer_open: true,
            drawer_width: 280,
            left_pane: "threads".into(),
            inspector_open: false,
            inspector_width: 420,
            terminal_open: false,
            terminal_height: 260,
            send_key: "enter".into(),
            confirm_destructive: true,
            show_hints: true,
            language: "en".into(),
            startup: "restoreLast".into(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VoicePrefs {
    pub input_device_id: Option<String>,
    pub output_device_id: Option<String>,
    pub mic_gain: f32,
    /// orb|wave|pillars.
    pub style: String,
    pub start_minimized: bool,
}

impl Default for VoicePrefs {
    fn default() -> Self {
        Self {
            input_device_id: None,
            output_device_id: None,
            mic_gain: 1.0,
            style: "orb".into(),
            start_minimized: false,
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Tabs, conversations, messages
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RightDrawerTab {
    #[default]
    Changes,
    Preview,
    Run,
    Session,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTabState {
    pub id: String,
    pub title: String,
    pub workspace_root: String,
    pub is_worktree: bool,
    pub worktree_branch: Option<String>,
    pub active_conversation_id: Option<String>,
    pub open_file_path: Option<String>,
    pub right_drawer_tab: RightDrawerTab,
    pub bottom_terminal_open: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum MessageRole {
    User,
    Assistant,
    Tool,
}

/// Message / run outcome: `complete | stopped | error`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum MessageStatus {
    #[default]
    Complete,
    Stopped,
    Error,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum MessageSource {
    #[default]
    Typed,
    Voice,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub role: MessageRole,
    /// RFC3339 via chrono.
    pub timestamp: String,
    /// The model that produced it (SET-3), never the current setting.
    pub model: Option<String>,
    pub blocks: Vec<MessageBlock>,
    pub token_usage: Option<TokenUsage>,
    pub attachment_ids: Vec<String>,
    pub status: MessageStatus,
    pub error: Option<AppErrorView>,
    /// Sibling assistant replies for Regenerate.
    pub variants: Vec<String>,
    pub active_variant: u32,
    pub source: MessageSource,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub schema_version: u32,
    pub id: String,
    pub tab_id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    pub pinned: bool,
    pub messages: Vec<ChatMessage>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummary {
    pub id: String,
    pub tab_id: String,
    pub title: String,
    pub updated_at: String,
    pub pinned: bool,
    pub preview: String,
    pub status: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ToolCallStatus {
    PendingApproval,
    Running,
    Completed,
    Denied,
    Error,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ToolCategory {
    Read,
    Edit,
    Shell,
    Mcp,
}

/// One block of a message. Internally tagged: `{ "type": "text", "id": ..., "content": ... }`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum MessageBlock {
    #[serde(rename_all = "camelCase")]
    Thinking {
        id: String,
        content: String,
        duration_ms: Option<u64>,
        is_complete: bool,
    },
    #[serde(rename_all = "camelCase")]
    Text { id: String, content: String },
    #[serde(rename_all = "camelCase")]
    ToolCall {
        id: String,
        call_id: String,
        name: String,
        arguments_json: String,
        status: ToolCallStatus,
        category: ToolCategory,
        resolved_target: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ToolResult {
        id: String,
        call_id: String,
        output: String,
        is_error: bool,
        truncated: bool,
    },
    #[serde(rename_all = "camelCase")]
    FileDiff {
        id: String,
        change_id: String,
        file_path: String,
        pre_edit_hash: String,
        hunks: Vec<DiffHunk>,
    },
    #[serde(rename_all = "camelCase")]
    ImageAttachment {
        id: String,
        attachment_id: String,
        file_name: String,
        mime_type: String,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub old_start: u32,
    pub old_lines: u32,
    pub new_start: u32,
    pub new_lines: u32,
    pub lines: Vec<DiffLine>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DiffLineKind {
    Context,
    Add,
    Remove,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: DiffLineKind,
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsage {
    pub prompt_eval_count: u32,
    /// Optional: older daemons omit it.
    pub prompt_eval_cached_count: Option<u32>,
    pub eval_count: u32,
    pub total_duration_ns: u64,
    pub eval_duration_ns: u64,
}

/// TTS output frame to the frontend (24 kHz PCM16LE mono, <= 32 KB per payload).
/// Never persisted. Microphone input uses a raw IPC body instead (§4.1 `audio_chunk`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AudioChunk {
    pub seq: u32,
    pub pcm_base64: String,
    pub sample_rate: u32,
    /// Always 1.
    pub channels: u8,
    pub is_last: bool,
}

// ---------------------------------------------------------------------------------------------
// Streaming, requests, agent
// ---------------------------------------------------------------------------------------------

/// One frame of `Channel<OllamaStreamChunk>`. Adjacently tagged: `{ "type": "textDelta", "data": "..." }`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum OllamaStreamChunk {
    ThinkingDelta(String),
    TextDelta(String),
    /// `callId` is generated by Rust (Ollama sends none).
    #[serde(rename_all = "camelCase")]
    ToolCallRequest {
        call_id: String,
        name: String,
        arguments_json: String,
    },
    Done(TokenUsage),
    Error(AppErrorView),
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ApiToolFunction {
    pub name: String,
    pub arguments: serde_json::Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ApiToolCall {
    pub function: ApiToolFunction,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ApiMessage {
    /// system|user|assistant|tool.
    pub role: String,
    pub content: String,
    /// Assistant thinking sent back in history.
    pub thinking: Option<String>,
    /// Attachment ids; Rust base64-encodes at request time.
    pub images: Vec<String>,
    pub tool_calls: Option<Vec<ApiToolCall>>,
    /// For role `tool`.
    pub tool_name: Option<String>,
}

/// Wire shape of a cloud provider (Task 5.3).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ProviderKind {
    /// OpenAI-compatible `POST /chat/completions` (OpenAI, OpenRouter, Groq, xAI, ...).
    Openai,
    /// Anthropic `POST /messages`.
    Anthropic,
}

/// The cloud endpoint behind a `cloud:<providerId>:<model>` model id.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CloudTarget {
    /// Keychain id; Rust reads the key itself, so it never crosses IPC.
    pub provider_id: String,
    /// Adapter wire shape.
    pub kind: ProviderKind,
    /// Absolute http(s) base URL; `HttpEgress` allows it for this turn only.
    pub base_url: String,
    /// Provider model id, without the `cloud:` prefix.
    pub model: String,
}

/// Plain chat (no tools). Agent runs use `AgentRunRequest`. The system prompt and tool
/// schemas are Rust constants (`services/agent/prompt.rs`), never sent from the frontend.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    pub tab_id: String,
    pub conversation_id: String,
    pub model: String,
    pub messages: Vec<ApiMessage>,
    /// Ceiling; Rust computes effectiveContext.
    pub context_length: u32,
    pub think: Option<serde_json::Value>,
    /// Set for `cloud:` models; Rust proxies the request instead of Ollama.
    pub cloud: Option<CloudTarget>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunRequest {
    pub tab_id: String,
    pub conversation_id: String,
    pub model: String,
    pub user_message: ApiMessage,
    /// Prior turns (oldest first, thinking omitted, tool calls/results with `tool_name`, images by
    /// attachment id). Rust drops the oldest whole turns when they exceed the `num_ctx` budget.
    pub history: Vec<ApiMessage>,
    pub mentions: Vec<String>,
    pub think: Option<serde_json::Value>,
}

/// One frame of `Channel<AgentEvent>`. Adjacently tagged like `OllamaStreamChunk`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum AgentEvent {
    Stream(OllamaStreamChunk),
    #[serde(rename_all = "camelCase")]
    ToolCall {
        call_id: String,
        name: String,
        arguments_json: String,
        category: ToolCategory,
        resolved_target: Option<String>,
        status: ToolCallStatus,
    },
    #[serde(rename_all = "camelCase")]
    ApprovalRequired {
        call_id: String,
        name: String,
        category: ToolCategory,
        arguments_json: String,
        resolved_target: Option<String>,
        argv: Option<Vec<String>>,
        tainted: bool,
    },
    #[serde(rename_all = "camelCase")]
    ToolResult {
        call_id: String,
        output: String,
        is_error: bool,
        truncated: bool,
    },
    FileChanged(FileChangeRecord),
    Checkpoint(CheckpointRecord),
    #[serde(rename_all = "camelCase")]
    StepLimitExceeded {
        steps: u32,
    },
    #[serde(rename_all = "camelCase")]
    ToolLoopDetected {
        name: String,
    },
    #[serde(rename_all = "camelCase")]
    Finished {
        status: MessageStatus,
        usage: Option<TokenUsage>,
    },
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ApprovalDecision {
    AllowOnce,
    AllowSession,
    Deny,
}

/// One frame of `Channel<VoiceEvent>` (§4.3; Task 4.7 implements the producer).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum VoiceEvent {
    State(String),
    /// Full current partial; replace, never append.
    TranscriptionDelta(String),
    TranscriptFinal(String),
    SpeechAudioChunk(AudioChunk),
    /// ~30 Hz, 24 normalized values.
    AudioLevel(Vec<f32>),
    Error(AppErrorView),
}

// ---------------------------------------------------------------------------------------------
// Models / GPU
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModelCapabilities {
    pub name: String,
    /// completion|thinking|vision|tools.
    pub capabilities: Vec<String>,
    /// Bool or named strings.
    pub thinking_values: Vec<serde_json::Value>,
    pub thinking_default: Option<serde_json::Value>,
    pub max_context_length: Option<u64>,
    /// Probed + persisted per model (C-20).
    pub fit_context: Option<u32>,
    pub parameter_size: Option<String>,
    pub quantization_level: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RunningModel {
    pub name: String,
    pub size_bytes: u64,
    pub size_vram_bytes: u64,
    /// 0 when the daemon does not report it.
    pub context_length: u32,
    /// RFC3339 from Ollama `expires_at`.
    pub expires_at: String,
    /// `size_vram == size`.
    pub fully_on_gpu: bool,
}

/// Mirrors Ollama's `/api/tags` `details` object (unspecified in §3.2).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModelDetails {
    pub format: Option<String>,
    pub family: Option<String>,
    pub families: Vec<String>,
    pub parameter_size: Option<String>,
    pub quantization_level: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModelSummary {
    pub name: String,
    pub modified_at: String,
    pub size_bytes: u64,
    pub details: ModelDetails,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PullProgress {
    pub model: String,
    pub status: String,
    pub completed: Option<u64>,
    pub total: Option<u64>,
    pub digest: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModelImportReport {
    pub name: String,
    pub source_path: String,
    pub sha256_ok: bool,
    pub capabilities: Vec<String>,
    pub size_vram_ok: bool,
    pub notes: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum ManifestState {
    Ok,
    Mismatch,
    Missing,
    Unlisted,
}

/// One row of `verify_model_manifest`. `path` is relative to the model root (`/`-separated).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ManifestFileStatus {
    pub path: String,
    pub expected: Option<String>,
    pub actual: Option<String>,
    pub state: ManifestState,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SpillEvent {
    pub tier: u8,
    pub model: String,
    pub at: String,
    pub detail: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GpuStatus {
    pub budget_mib: u32,
    pub used_mib: u32,
    pub tenants: Vec<String>,
    pub last_spill: Option<SpillEvent>,
    pub ep: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// Files, changes, git, attachments, skills, MCP, secrets
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub children: Option<Vec<FileNode>>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileRead {
    pub path: String,
    pub content: String,
    pub start_line: u32,
    pub total_lines: u32,
    pub truncated: bool,
    /// Binary file (NUL in the first 8 KiB): `content` is empty.
    pub binary: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GrepHit {
    pub path: String,
    pub line: u32,
    pub column: u32,
    pub text: String,
    /// Context lines before the match (`contextLines` option), oldest first.
    pub before: Vec<String>,
    /// Context lines after the match.
    pub after: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileChangeRecord {
    pub id: String,
    pub tab_id: String,
    pub conversation_id: String,
    pub file_path: String,
    pub snapshot_path: String,
    pub pre_edit_hash: String,
    pub timestamp: String,
    pub hunks: Vec<DiffHunk>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointRecord {
    pub id: String,
    pub tab_id: String,
    pub commit_sha: String,
    pub tree_sha: String,
    pub ref_name: String,
    pub created_at: String,
    pub label: String,
    pub is_pre_restore: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentMeta {
    pub id: String,
    pub file_name: String,
    pub mime_type: String,
    pub relative_path: String,
    pub size_bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub name: String,
    pub description: String,
    pub path: String,
    pub enabled: bool,
    pub content_hash: String,
    pub frontmatter: HashMap<String, String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: HashMap<String, String>,
    pub enabled: bool,
    pub tools_hash: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub id: String,
    pub running: bool,
    pub tool_count: u32,
    pub needs_reapproval: bool,
    pub last_error: Option<String>,
}

/// `hint` holds the last 4 characters only.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SecretStatus {
    pub stored: bool,
    pub hint: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub schema_version: u32,
    pub tabs: Vec<ProjectTabState>,
    pub settings: AppSettings,
    pub drafts: HashMap<String, String>,
    pub conversations: Vec<ConversationSummary>,
    pub notices: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub changed_files: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DevServerInfo {
    pub url: String,
    pub pid: u32,
}

/// `authUrl` = `baseUrl + "/__slate/auth?t=<one-time token>"`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSession {
    pub id: String,
    pub base_url: String,
    pub auth_url: String,
}

/// Server-registered file/attachment id.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PreviewItem {
    pub id: String,
    pub url: String,
    pub mime_type: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsBundle {
    pub path: String,
}

/// Payload of the `APP_NOTICE` event (§4.2): migration, corrupt-file recovery, read-only mode.
/// Notices raised before the first `load_workspace` arrive in `WorkspaceSnapshot.notices`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppNotice {
    /// info|warn|error.
    pub level: String,
    pub message: String,
}

/// Serializable view of an `AppError` for embedding in data (`ChatMessage.error`, stream frames).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppErrorView {
    pub kind: String,
    pub message: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn settings_defaults_match_contract() {
        let s = AppSettings::default();
        assert_eq!(s.ollama_base_url, "http://localhost:11434");
        assert_eq!(s.context_length, 32768);
        assert_eq!(s.max_tool_steps, 25);
        assert!(!s.allow_remote_ollama && !s.allow_outside_workspace);
        assert_eq!(s.appearance.density, "comfortable");
        assert_eq!(s.appearance.font_size, 14);
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["schemaVersion"], json!(SETTINGS_SCHEMA_VERSION));
        assert!(v.get("themeMode").is_none() && v.get("accentColor").is_none());
    }

    #[test]
    fn settings_tolerate_missing_fields() {
        let s: AppSettings = from_json_with_defaults(
            json!({ "contextLength": 8192, "appearance": { "theme": "nord" } }),
        )
        .unwrap();
        assert_eq!(s.context_length, 8192);
        assert_eq!(s.ollama_base_url, DEFAULT_OLLAMA_BASE_URL);
        assert_eq!(s.appearance.theme, "nord");
        assert_eq!(s.appearance.font_size, 14);
        // Strict parsing (the IPC path) still rejects incomplete settings.
        assert!(serde_json::from_value::<AppSettings>(json!({ "contextLength": 8192 })).is_err());
    }

    #[test]
    fn tagged_unions_have_stable_wire_shape() {
        assert_eq!(
            serde_json::to_value(OllamaStreamChunk::TextDelta("hi".into())).unwrap(),
            json!({ "type": "textDelta", "data": "hi" })
        );
        assert_eq!(
            serde_json::to_value(MessageBlock::Text {
                id: "b1".into(),
                content: "x".into()
            })
            .unwrap(),
            json!({ "type": "text", "id": "b1", "content": "x" })
        );
        assert_eq!(
            serde_json::to_value(AgentEvent::StepLimitExceeded { steps: 25 }).unwrap(),
            json!({ "type": "stepLimitExceeded", "data": { "steps": 25 } })
        );
        assert_eq!(
            serde_json::to_value(ToolCallStatus::PendingApproval).unwrap(),
            json!("pendingApproval")
        );
        assert_eq!(
            serde_json::to_value(ApprovalDecision::AllowSession).unwrap(),
            json!("allowSession")
        );
        assert_eq!(
            serde_json::to_value(RightDrawerTab::Session).unwrap(),
            json!("session")
        );
    }

    #[test]
    fn chat_message_round_trips() {
        let m = ChatMessage {
            id: "m1".into(),
            role: MessageRole::Assistant,
            timestamp: "2026-12-12T00:00:00Z".into(),
            model: Some("qwen3:4b".into()),
            blocks: vec![MessageBlock::Thinking {
                id: "t".into(),
                content: "hmm".into(),
                duration_ms: Some(12),
                is_complete: true,
            }],
            token_usage: Some(TokenUsage::default()),
            attachment_ids: vec![],
            status: MessageStatus::Complete,
            error: None,
            variants: vec![],
            active_variant: 0,
            source: MessageSource::Voice,
        };
        let v = serde_json::to_value(&m).unwrap();
        assert_eq!(v["blocks"][0]["durationMs"], json!(12));
        assert_eq!(v["source"], json!("voice"));
        let back: ChatMessage = serde_json::from_value(v).unwrap();
        assert_eq!(back, m);
    }
}
