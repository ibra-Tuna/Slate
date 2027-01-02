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
/// Settings v3 (v0.4.x foundation): `appearance.monoFont` removed (one universal font),
/// `thinkingSetting` defaults to `"off"` (fast replies), and `modelRoles` / `contextSafety`
/// carry the new contracts. All new fields are `Option<T>` for wire compatibility.
pub const SETTINGS_SCHEMA_VERSION: u32 = 3;
pub const CONVERSATION_SCHEMA_VERSION: u32 = 1;
pub const WORKSPACE_SCHEMA_VERSION: u32 = 1;

pub const DEFAULT_OLLAMA_BASE_URL: &str = "http://localhost:11434";
pub const DEFAULT_CONTEXT_LENGTH: u32 = 32768;
/// Smallest/largest persisted context ceiling (`workspace::validate_settings` and load clamping).
pub const MIN_CONTEXT_LENGTH: u32 = 512;
pub const MAX_CONTEXT_LENGTH: u32 = 1_048_576;
/// Explicit, latency-safe default: `/api/show` thinking is only enabled when the user opts in.
pub const DEFAULT_THINKING_SETTING: &str = "off";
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
    /// Ceiling; effective = min(this, model max, provider model max, fitContext).
    /// Default 32768; never exceeds the model or provider maximum at request time.
    pub context_length: u32,
    /// Auto-cap the context to what fits in free VRAM (default true). Manual ceiling above
    /// still applies; set false to force the full ceiling unless the model/provider cap it.
    pub auto_fit_context: bool,
    /// Memory profile: `low`, `balanced` (default) or `keep`.
    pub memory_profile: String,
    /// `"off"` (default, fast replies), `"default"` (model default), `"on"`, or an exact
    /// `/api/show` named level. Kept `Option<String>` for wire compatibility; `None` means
    /// "omit `think`" (model default).
    pub thinking_setting: Option<String>,
    /// How long Ollama keeps a model loaded after a reply: `"5m"`, `"30m"`, `"-1"` (forever) or
    /// `"0"` (unload at once). Sent as `keep_alive` on every chat request.
    pub keep_alive: String,
    /// Model backup root, validated against MANIFEST.json (Task 0.8 resolves the default).
    pub model_root: String,
    /// Named model slots (chat/tool/router/vision/embeddings) and auto/manual selection.
    /// Optional so older settings files load unchanged.
    pub model_roles: Option<ModelRoles>,
    /// Context safety policy; the actual cap is computed per request from runtime limits.
    pub context_safety: Option<ContextSafety>,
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
            auto_fit_context: true,
            memory_profile: "balanced".into(),
            thinking_setting: Some(DEFAULT_THINKING_SETTING.into()),
            keep_alive: DEFAULT_KEEP_ALIVE.into(),
            model_root: String::new(),
            model_roles: Some(ModelRoles::default()),
            context_safety: Some(ContextSafety::default()),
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

impl AppSettings {
    /// Clamp persisted/legacy values into the current safe contract on load: context ceilings
    /// outside the supported range, non-finite safety policy fields, and an unset thinking mode
    /// (which would otherwise let reasoning models run slowly by their own default).
    pub fn sanitize_loaded(&mut self) {
        self.context_length = self
            .context_length
            .clamp(MIN_CONTEXT_LENGTH, MAX_CONTEXT_LENGTH);
        if !matches!(self.memory_profile.as_str(), "low" | "balanced" | "keep") {
            self.memory_profile = "balanced".into();
        }
        if self
            .thinking_setting
            .as_deref()
            .is_none_or(|v| v.trim().is_empty())
        {
            self.thinking_setting = Some(DEFAULT_THINKING_SETTING.into());
        }
        if let Some(safety) = self.context_safety.as_mut() {
            if !safety.warn_ratio.is_finite() {
                safety.warn_ratio = ContextSafety::default().warn_ratio;
            }
            safety.warn_ratio = safety.warn_ratio.clamp(0.05, 1.0);
            safety.reserve_tokens = safety.reserve_tokens.min(MAX_CONTEXT_LENGTH);
        }
        // v0.4.x shipped CLI placeholders; map them onto the ONNX engine ids and drop the old
        // whisper/Piper model picks so voice falls back to the first catalog model.
        if self.voice.stt_engine == "whisper" {
            self.voice.stt_engine = "parakeet".into();
            self.voice.stt_model = None;
        }
        if self.voice.tts_engine == "piper" {
            self.voice.tts_engine = "chatterbox".into();
            self.voice.voice_id = None;
        }
        if !self.voice.vad_sensitivity.is_finite() {
            self.voice.vad_sensitivity = 0.5;
        }
        self.voice.vad_sensitivity = self.voice.vad_sensitivity.clamp(0.0, 1.0);
        if !self.voice.mic_gain.is_finite() {
            self.voice.mic_gain = 1.0;
        }
        self.voice.mic_gain = self.voice.mic_gain.clamp(0.0, 4.0);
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

/// Named model slots and how Slate picks the model for each role.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ModelSelectionMode {
    /// Match installed model capabilities to each role.
    #[default]
    Auto,
    /// Use only the explicitly assigned models.
    Manual,
}

/// Auto/manual model role assignment (v0.4.x contract; Session 2 wires the resolver).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModelRoles {
    /// `auto` | `manual`.
    pub mode: ModelSelectionMode,
    pub chat: Option<String>,
    pub tool: Option<String>,
    pub router: Option<String>,
    pub vision: Option<String>,
    pub embeddings: Option<String>,
}

impl Default for ModelRoles {
    fn default() -> Self {
        Self {
            mode: ModelSelectionMode::Auto,
            chat: None,
            tool: None,
            router: None,
            vision: None,
            embeddings: None,
        }
    }
}

/// Context safety policy. The effective cap is computed per request from runtime limits,
/// never from this policy alone (see `ContextCap`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContextSafety {
    /// Warn when used tokens reach this fraction (0.0..=1.0) of the effective cap.
    pub warn_ratio: f32,
    /// Tokens reserved for the reply and tool schemas.
    pub reserve_tokens: u32,
    /// Drop whole oldest turns instead of trimming mid-message when history exceeds budget.
    pub drop_oldest_turn: bool,
}

impl Default for ContextSafety {
    fn default() -> Self {
        Self {
            warn_ratio: 0.8,
            reserve_tokens: 2048,
            drop_oldest_turn: true,
        }
    }
}

/// Which limit reduced the requested context length (`none` = requested ceiling survived).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ContextCapReason {
    #[default]
    None,
    ModelMax,
    ProviderMax,
    FitCap,
    Reserve,
}

/// Truthful per-request context resolution: `effective = min(requested, model_max,
/// provider_max, fit)` floored by the model's own minimum. `reserved` is reported for the
/// tight warning and the history budget; it is not subtracted from `effective`.
/// Never exceeds the model or provider maximum.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContextCap {
    pub requested: u32,
    pub model_max: Option<u32>,
    pub provider_max: Option<u32>,
    pub fit: Option<u32>,
    pub reserved: u32,
    pub effective: u32,
    pub capped_by: ContextCapReason,
    /// True when the effective cap is at/near the reserve or usage crosses `warnRatio`.
    pub tight: bool,
}

/// Runtime adapter for a local model in the catalog.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LocalEngineKind {
    Ollama,
    OpenAiLocal,
    ParakeetOnnx,
    ChatterboxOnnx,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelFileInfo {
    pub name: String,
    pub bytes: u64,
    pub sha256: Option<String>,
    pub verified: Option<bool>,
}

/// One discovered local model (adapter-based catalog; read-only scan of modelRoot/Ollama).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelDescriptor {
    pub id: String,
    pub name: String,
    pub engine: LocalEngineKind,
    pub roles: Vec<String>,
    pub folder: Option<String>,
    pub files: Vec<LocalModelFileInfo>,
    pub capabilities: Vec<String>,
    pub context_length: Option<u32>,
    pub sample_rate: Option<u32>,
    pub license: Option<String>,
    pub attribution: Option<String>,
    /// `ready` | `missingFiles` | `invalid`
    pub status: String,
    pub detail: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModelCatalog {
    pub model_root: String,
    pub root_exists: bool,
    pub models: Vec<LocalModelDescriptor>,
    pub errors: Vec<String>,
}

/// Voice preferences (STT + TTS, device selection, VAD and voice choice). Existing keys
/// are preserved so older settings migrate without loss.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VoicePrefs {
    pub input_device_id: Option<String>,
    pub output_device_id: Option<String>,
    pub mic_gain: f32,
    /// orb|wave|pillars (visualizer style for the voice stage).
    pub style: String,
    pub start_minimized: bool,
    /// STT engine id, e.g. `parakeet` (local Parakeet Ultra ONNX).
    pub stt_engine: String,
    /// STT model id from the local catalog; `None` = first ready Parakeet under `<modelRoot>/stt`.
    pub stt_model: Option<String>,
    /// TTS engine id, e.g. `chatterbox` (local Chatterbox ONNX).
    pub tts_engine: String,
    /// Selected chatterbox model id; `None` = first ready Chatterbox under `<modelRoot>/tts`.
    pub voice_id: Option<String>,
    /// Voice activity detection enabled.
    pub vad_enabled: bool,
    /// VAD sensitivity in 0.0..=1.0.
    pub vad_sensitivity: f32,
    /// Speak assistant replies automatically.
    pub auto_speak: bool,
    /// Hold-to-talk instead of hands-free listening.
    pub push_to_talk: bool,
}

impl Default for VoicePrefs {
    fn default() -> Self {
        Self {
            input_device_id: None,
            output_device_id: None,
            mic_gain: 1.0,
            style: "orb".into(),
            start_minimized: false,
            stt_engine: "parakeet".into(),
            stt_model: None,
            tts_engine: "chatterbox".into(),
            voice_id: None,
            vad_enabled: true,
            vad_sensitivity: 0.5,
            auto_speak: true,
            push_to_talk: false,
        }
    }
}

/// Payload of the `start_voice_session` / `voice_start` command.
/// The command returns `Channel<VoiceEvent>`; microphone frames go to `audio_chunk`,
/// playback is interrupted by `voice_interrupt` / `voice_cancel`, and the session ends with
/// `stop_voice_session` / `voice_stop`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VoiceSessionRequest {
    pub stt_engine: String,
    pub stt_model: Option<String>,
    pub tts_engine: String,
    pub voice_id: Option<String>,
    pub input_device_id: Option<String>,
    pub output_device_id: Option<String>,
    pub mic_gain: f32,
    pub vad_enabled: bool,
    pub vad_sensitivity: f32,
    pub auto_speak: bool,
}

/// One host audio device (capture or playback) returned by `voice_list_input_devices` /
/// `voice_list_output_devices`. `id` is cpal's stable device id string.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VoiceDevice {
    pub id: String,
    pub name: String,
    /// `input` or `output`.
    pub kind: String,
    pub is_default: bool,
    pub channels: u16,
    pub sample_rate: u32,
}

/// A locally installed TTS voice discovered under the configured model root.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VoiceOption {
    /// Stable id (relative voice name without `.onnx`), accepted as `voiceId`.
    pub id: String,
    pub name: String,
    pub engine: String,
    pub language: Option<String>,
    pub sample_rate: u32,
}

/// Listening mode toggled by `voice_set_mode`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum VoiceMode {
    #[default]
    #[serde(
        alias = "handsfree",
        alias = "vad",
        alias = "listening",
        alias = "listen"
    )]
    HandsFree,
    #[serde(alias = "push-to-talk", alias = "ptt", alias = "manual")]
    PushToTalk,
    #[serde(alias = "mute", alias = "idle")]
    Muted,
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

/// Persisted compaction of older messages for model requests. The full `messages` list stays in
/// the conversation file for the user; requests send only this summary plus messages after
/// `throughMessageId`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConversationCompaction {
    pub summary: String,
    pub through_message_id: String,
    pub summarized_messages: u32,
    pub created_at: String,
    pub model: Option<String>,
    /// `auto` or `manual`.
    pub source: String,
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
    /// Project folder this thread belongs to (FEAT-2); `None` in older files and until the
    /// first save from a tab that has a folder.
    #[serde(default)]
    pub workspace_root: Option<String>,
    /// Summary of older messages; absent in older files.
    #[serde(default)]
    pub compaction: Option<ConversationCompaction>,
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
    /// Project folder the thread belongs to (FEAT-2); absent in older index entries.
    #[serde(default)]
    pub workspace_root: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ToolCallStatus {
    PendingApproval,
    Running,
    Completed,
    Denied,
    Error,
    /// A run stopped while this action was executing (CODE-54).
    Stopped,
    /// A run stopped before this waiting action ever ran (CODE-54).
    NotRun,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ToolCategory {
    Read,
    Edit,
    Shell,
    Mcp,
    /// OS actions (folder creation, app/path launch, platform shell) with their own approval memory.
    System,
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
    /// Number of oldest whole turns left out of this request to fit the context budget
    /// (CODE-26). Emitted once before the answer when it is greater than zero.
    #[serde(rename_all = "camelCase")]
    HistoryTrimmed {
        dropped_turns: u32,
    },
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

/// How a run calls tools: native Ollama tool calling when the executor advertises tools,
/// directed JSON tool calling through the router/tool role when it does not, or disabled when
/// the route is plain chat/vision.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ToolCallingMode {
    #[default]
    Native,
    Directed,
    Disabled,
    Unsupported,
}

/// Coarse intent selected by the local router pass (or its deterministic fallback).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RouteKind {
    #[default]
    Chat,
    Tool,
    Vision,
    CodeEdit,
}

/// Role/router decision exposed to the UI and telemetry for one agent run. Routing never
/// grants tool permissions: every call still goes through policy, sandbox and approvals.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RouteInfo {
    pub route: RouteKind,
    /// `router` when the local router model answered, `heuristic` for the deterministic
    /// fallback, `default` when no classification was needed.
    pub source: String,
    pub mode: ModelSelectionMode,
    pub router_model: Option<String>,
    /// Model that runs the main conversation turn.
    pub executor: String,
    /// Model used for directed tool calls, when any.
    pub tool_model: Option<String>,
    pub tool_mode: ToolCallingMode,
    pub tools: bool,
    /// Effective thinking setting sent to the executor (`off`, `default`, `on`, or a named level).
    pub thinking: String,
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
    /// Provider's documented max context for this model, when known. Caps the effective
    /// context alongside the model max, fit cap and reserve.
    pub provider_max_context: Option<u32>,
}

/// Compacted context sent alongside the kept messages. Rust renders it as an untrusted data block
/// after the frozen system prompt; it is never trusted as user instructions.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CompactionContext {
    pub summary: String,
}

/// One visible chat message offered to the compaction command. `content` is a flattened text
/// view (text, tool calls/results, attachment notes and file paths) used only for summarization.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CompactionEntry {
    pub message_id: String,
    pub role: String,
    pub content: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CompactionRequest {
    pub tab_id: String,
    pub conversation_id: String,
    pub model: String,
    pub context_length: u32,
    /// `auto` or `manual`.
    pub source: String,
    /// Whether the model will be called with tool schemas shortly (reserves more reply room).
    pub uses_tools: bool,
    pub existing_summary: Option<String>,
    pub existing_through_message_id: Option<String>,
    pub entries: Vec<CompactionEntry>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CompactionResult {
    pub summary: String,
    pub through_message_id: String,
    pub summarized_messages: u32,
    pub kept_messages: u32,
    pub tokens_before: u32,
    pub tokens_after: u32,
    pub model: String,
    pub input_bounded: bool,
    pub summary_truncated: bool,
    pub changed: bool,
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
    /// Optional summary of older messages that were compacted out of `messages`.
    #[serde(default)]
    pub compaction: Option<CompactionContext>,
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
    /// Read-only Plan mode: file edits, shell and OS actions are refused by the run loop.
    #[serde(default)]
    pub plan_mode: bool,
    /// Optional summary of older messages that were compacted out of `history`.
    #[serde(default)]
    pub compaction: Option<CompactionContext>,
}

/// One frame of `Channel<AgentEvent>`. Adjacently tagged like `OllamaStreamChunk`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum AgentEvent {
    Stream(OllamaStreamChunk),
    /// Emitted once near the start of a run: selected route, executor/tool roles and flags.
    Route(RouteInfo),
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
        /// True when `write_file` would overwrite an existing file (CODE-4).
        #[serde(default)]
        replaces_existing: Option<bool>,
        /// Whether "Always" may be offered for this call (computed by Rust; SEC-22).
        #[serde(default)]
        can_always: Option<bool>,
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
    /// The automatic restore point could not be created before a file-changing tool (CODE-22).
    /// Resolve the pending decision with `agent_resolve_approval(run_id, call_id, AllowOnce
    /// to continue without a restore point | Deny to stop)`.
    #[serde(rename_all = "camelCase")]
    CheckpointFailed {
        call_id: String,
        reason: String,
    },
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
    /// Remember this safe action + target across app restarts (never for shell/external writes).
    AllowAlways,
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
    /// Hands-free speech onset while Slate is generating or speaking. The backend has already
    /// stopped its own TTS/playback (if any); the frontend stops the owner conversation's active
    /// response and keeps listening for the new request.
    BargeIn,
    SpeechAudioChunk(AudioChunk),
    /// ~30 Hz, 24 normalized values.
    AudioLevel(Vec<f32>),
    Error(VoiceError),
    /// Non-fatal notice for the voice window (for example replies cannot be played because the
    /// output device is missing). The session keeps running.
    Notice(String),
}

/// Voice error payload. `fatal` is `true` when the session cannot continue (lost microphone)
/// and `false` for a single failed phrase or spoken reply that leaves the session running.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VoiceError {
    pub kind: String,
    pub message: String,
    pub fatal: bool,
}

impl VoiceError {
    pub fn new(view: AppErrorView, fatal: bool) -> Self {
        Self {
            kind: view.kind,
            message: view.message,
            fatal,
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Models / GPU
// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------
// Provider catalog (normalized local Ollama + cloud providers)
// ---------------------------------------------------------------------------------------------

/// Provider kind in the normalized catalog (local Ollama plus cloud wire kinds).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CatalogProviderKind {
    Ollama,
    Openai,
    Anthropic,
}

/// How requests authenticate to a provider. `None` is local/no-auth.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CatalogAuthKind {
    None,
    Bearer,
    XApiKey,
}

/// Normalized model capability flags (no vendor-specific fields).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CatalogCapabilities {
    pub completion: bool,
    pub tools: bool,
    pub vision: bool,
    pub thinking: bool,
    pub embeddings: bool,
}

/// Factual residency for a loaded local model as reported by `/api/ps`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CatalogResidency {
    pub loaded: bool,
    pub fully_on_gpu: bool,
    pub fits_vram: bool,
    pub offload_bytes: u64,
    pub size_bytes: u64,
    pub size_vram_bytes: u64,
    /// Running context length from `/api/ps`; `None` when the daemon does not report it.
    pub context_length: Option<u32>,
    pub expires_at: Option<String>,
}

/// One normalized model in the provider catalog.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CatalogModel {
    /// Slate selection id: the Ollama tag or `cloud:<providerId>:<model>`.
    pub id: String,
    /// Provider-native model id (Ollama tag or provider model id).
    pub provider_model_id: String,
    pub display_name: String,
    pub provider_id: String,
    /// Model context ceiling, when known.
    pub context_max: Option<u32>,
    pub max_input_tokens: Option<u32>,
    pub max_output_tokens: Option<u32>,
    pub capabilities: CatalogCapabilities,
    pub thinking_values: Vec<serde_json::Value>,
    pub thinking_default: Option<serde_json::Value>,
    /// Probed/persisted fit context for local models, when known.
    pub fit_context: Option<u32>,
    /// Factual loaded residency/fit for local models, when loaded or reported.
    pub residency: Option<CatalogResidency>,
    /// Non-fatal metadata warning for this model.
    pub metadata_error: Option<String>,
    /// Ollama cloud model host (`remote_host` from `/api/tags`, or inferred for `-cloud` names;
    /// AI-3). `Some` means the model does not run on this machine.
    pub remote_host: Option<String>,
    /// Model name on the remote host, when reported by Ollama.
    pub remote_model: Option<String>,
}

/// One provider in the normalized catalog.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CatalogProvider {
    pub id: String,
    pub name: String,
    pub kind: CatalogProviderKind,
    pub base_url: String,
    pub auth: CatalogAuthKind,
    /// True for non-loopback endpoints.
    pub remote: bool,
    /// True for loopback endpoints (local Ollama or a local OpenAI-compatible server).
    pub local: bool,
    /// Usable for requests (local Ollama configured, or cloud provider has a stored key).
    pub enabled: bool,
    /// Whether an API key is stored (cloud providers).
    pub has_key: bool,
    pub models: Vec<CatalogModel>,
    /// Non-fatal discovery/configuration failure for this provider.
    pub error: Option<String>,
}

/// Non-fatal catalog diagnostic (settings coherence, discovery warnings).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CatalogDiagnostic {
    /// info|warn|error.
    pub level: String,
    pub code: String,
    pub message: String,
}

/// Normalized view of every configured provider (local Ollama plus cloud).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCatalog {
    pub providers: Vec<CatalogProvider>,
    pub diagnostics: Vec<CatalogDiagnostic>,
    pub generated_at: String,
}

/// Cloud provider configuration sent to `provider_catalog` (keys stay in the keychain).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CloudProviderInput {
    pub id: String,
    pub name: String,
    pub kind: ProviderKind,
    pub base_url: String,
    /// Configured model ids (returned even when live discovery is skipped/unavailable).
    pub models: Vec<String>,
    /// Ask the provider's `/models` endpoint now. `None`/false = metadata for configured ids only.
    pub discover: Option<bool>,
}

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
    /// `size_vram >= size` (kept for wire compatibility with `fits_vram`).
    pub fully_on_gpu: bool,
    /// Bytes of this model offloaded to host RAM: `size_bytes - size_vram_bytes` floored at 0.
    pub offload_bytes: u64,
    /// True when the whole model fits in VRAM (`size_vram_bytes >= size_bytes`, `size_bytes > 0`).
    pub fits_vram: bool,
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
    /// Remote Ollama cloud host (`remote_host` from `/api/tags` or inferred for `-cloud`
    /// names; AI-3). `None` for models running on this machine.
    pub remote_host: Option<String>,
    /// Model id on the remote host, when reported.
    pub remote_model: Option<String>,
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

/// Truthful GPU adapter status. Bytes are dedicated adapter VRAM — never host RAM or pagefile.
/// Zero totals with `source: "unavailable"` mean the probe failed, not a zero-byte GPU.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GpuStatus {
    /// Adapter name reported by the driver, e.g. `NVIDIA GeForce RTX 4070`. Empty when unknown.
    pub adapter_name: String,
    /// `nvidia` | `amd` | `intel` | `apple` | `unknown`.
    pub vendor: String,
    /// Dedicated VRAM in bytes (`0` when the probe failed).
    pub vram_total_bytes: u64,
    pub vram_used_bytes: u64,
    /// `vram_total_bytes.saturating_sub(vram_used_bytes)`.
    pub vram_free_bytes: u64,
    /// Shared/system memory backing an integrated or overflow adapter, when reported.
    pub shared_memory_bytes: Option<u64>,
    /// Probe source: `nvidia-smi` | `nvml` | `sysfs` | `dxgi` | `unavailable`.
    pub source: String,
    /// Product rule: inference executes on the GPU only.
    pub gpu_only: bool,
    /// Product rule: host RAM may extend VRAM (partial offload), not replace it.
    pub ram_fallback_allowed: bool,
    /// Product rule: CPU-only inference is never allowed.
    pub cpu_fallback_allowed: bool,
    /// RFC3339 UTC time of the sample.
    pub sampled_at: String,
    pub tenants: Vec<String>,
    pub last_spill: Option<SpillEvent>,
    pub ep: Option<String>,
}

impl GpuStatus {
    /// Honest "no verified adapter" status: zero VRAM, `source: "unavailable"`, product flags intact.
    pub fn unavailable(tenants: Vec<String>) -> Self {
        Self {
            adapter_name: String::new(),
            vendor: "unknown".into(),
            vram_total_bytes: 0,
            vram_used_bytes: 0,
            vram_free_bytes: 0,
            shared_memory_bytes: None,
            source: "unavailable".into(),
            gpu_only: true,
            ram_fallback_allowed: true,
            cpu_fallback_allowed: false,
            sampled_at: chrono::Utc::now().to_rfc3339(),
            tenants,
            last_spill: None,
            ep: None,
        }
    }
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
    /// Which hunks are already reverted (CODE-27); absent in older records.
    pub reverted_hunks: Option<Vec<bool>>,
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
    /// Files/folders left out of this checkpoint (large files and nested Git repositories);
    /// absent in older checkpoints (CODE-23).
    #[serde(default)]
    pub skipped_paths: Vec<String>,
}

/// Result of restoring a checkpoint (CODE-20): the pre-restore safety checkpoint plus what
/// actually changed, what was skipped (LFS) and whether a failed restore was rolled back.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RestoreOutcome {
    /// The safety checkpoint taken before the restore (restore it to undo).
    pub safety: CheckpointRecord,
    /// Total files changed or removed inside the opened folder.
    pub restored_count: u32,
    pub changed_files: Vec<String>,
    pub removed_files: Vec<String>,
    /// LFS-tracked files deliberately left untouched by the restore (CODE-24).
    pub skipped_files: Vec<String>,
    /// True when the restore failed and the safety checkpoint was put back automatically.
    pub rolled_back: bool,
}

/// Space used by one tab's checkpoints (CODE-28).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointUsage {
    pub count: u32,
    pub bytes: u64,
}

/// Outcome of deleting old checkpoints (CODE-28).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DeleteCheckpointsResult {
    pub deleted: u32,
    pub kept: u32,
    pub freed_bytes: u64,
}

/// Outcome of pruning old snapshot copies (CODE-28 / DATA-1).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PruneSnapshotsResult {
    pub removed_files: u32,
    pub freed_bytes: u64,
}

/// One persistent "Always" permission (CODE-107).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AlwaysApproval {
    pub tool: String,
    pub target: String,
}

/// Backup archive report (SURV-4).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BackupReport {
    pub path: String,
    pub files: u32,
    pub bytes: u64,
}

/// Restore-from-backup report (SURV-4). The previous data was moved to `asidePath`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RestoreReport {
    pub files: u32,
    pub aside_path: String,
    pub restart_required: bool,
}

/// Checked update result (SURV-5). Nothing is downloaded or installed automatically.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
    pub published_at: Option<String>,
    pub notes: Option<String>,
}

/// Result of listing a directory (SPEED-8): `truncated` is true when the entry cap was hit.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    pub entries: Vec<FileNode>,
    pub truncated: bool,
    pub limit: u32,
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
    /// Tab that was active when the workspace was saved.
    pub active_tab_id: Option<String>,
    pub settings: AppSettings,
    pub drafts: HashMap<String, String>,
    pub conversations: Vec<ConversationSummary>,
    /// Rooted tabs whose saved folder no longer exists; computed on load, not persisted.
    pub unavailable_tabs: Vec<String>,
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
        assert_eq!(s.thinking_setting.as_deref(), Some("off"));
        assert_eq!(s.max_tool_steps, 25);
        assert!(!s.allow_remote_ollama && !s.allow_outside_workspace);
        assert_eq!(s.appearance.density, "comfortable");
        assert_eq!(s.appearance.font_size, 14);
        assert_eq!(s.model_roles, Some(ModelRoles::default()));
        assert_eq!(s.context_safety, Some(ContextSafety::default()));
        assert_eq!(s.voice.stt_engine, "parakeet");
        assert_eq!(s.voice.tts_engine, "chatterbox");
        let mut legacy = AppSettings::default();
        legacy.voice.stt_engine = "whisper".into();
        legacy.voice.stt_model = Some("ggml-base.en.bin".into());
        legacy.voice.tts_engine = "piper".into();
        legacy.voice.voice_id = Some("en_US-amy".into());
        legacy.sanitize_loaded();
        assert_eq!(legacy.voice.stt_engine, "parakeet");
        assert_eq!(legacy.voice.tts_engine, "chatterbox");
        assert!(legacy.voice.stt_model.is_none() && legacy.voice.voice_id.is_none());
        assert!(s.voice.vad_enabled);
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["schemaVersion"], json!(SETTINGS_SCHEMA_VERSION));
        assert!(v.get("themeMode").is_none() && v.get("accentColor").is_none());
        assert!(v["appearance"].get("monoFont").is_none());
        let gpu = GpuStatus::unavailable(vec![]);
        assert!(gpu.gpu_only && gpu.ram_fallback_allowed && !gpu.cpu_fallback_allowed);
        assert_eq!(gpu.vram_total_bytes, 0);
        assert_eq!(gpu.source, "unavailable");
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

        // Load sanitizing clamps over-max persisted ceilings and repairs unset thinking.
        let mut wild: AppSettings = from_json_with_defaults(json!({
            "contextLength": 99_999_999,
            "thinkingSetting": null,
            "contextSafety": { "warnRatio": 5.0, "reserveTokens": 9_999_999, "dropOldestTurn": true }
        }))
        .unwrap();
        assert_eq!(
            wild.thinking_setting, None,
            "explicit null survives raw merge"
        );
        wild.sanitize_loaded();
        assert_eq!(wild.context_length, MAX_CONTEXT_LENGTH);
        assert_eq!(wild.thinking_setting.as_deref(), Some("off"));
        let safety = wild.context_safety.unwrap();
        assert!((safety.warn_ratio - 1.0).abs() < 1e-6);
        assert_eq!(safety.reserve_tokens, MAX_CONTEXT_LENGTH);
        let mut tiny = AppSettings {
            context_length: 1,
            ..AppSettings::default()
        };
        tiny.sanitize_loaded();
        assert_eq!(tiny.context_length, MIN_CONTEXT_LENGTH);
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
            serde_json::to_value(AgentEvent::Route(RouteInfo {
                route: RouteKind::Tool,
                source: "router".into(),
                mode: ModelSelectionMode::Auto,
                router_model: Some("slate-router".into()),
                executor: "slate-chat".into(),
                tool_model: Some("slate-tool".into()),
                tool_mode: ToolCallingMode::Directed,
                tools: true,
                thinking: "off".into(),
            }))
            .unwrap(),
            json!({
                "type": "route",
                "data": {
                    "route": "tool",
                    "source": "router",
                    "mode": "auto",
                    "routerModel": "slate-router",
                    "executor": "slate-chat",
                    "toolModel": "slate-tool",
                    "toolMode": "directed",
                    "tools": true,
                    "thinking": "off"
                }
            })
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
