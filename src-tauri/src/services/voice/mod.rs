//! Local-first voice pipeline (Session 7): device I/O, VAD, STT/TTS model adapters and the
//! per-session actor that drives `VoiceEvent`s.
//!
//! Design constraints:
//! - no cloud dependency and no Python runtime; engines are local subprocess adapters behind
//!   [`SttBackend`] / [`TtsBackend`];
//! - model/binary locations come from `VoicePrefs`, `AppSettings::modelRoot` or documented
//!   environment overrides — no machine-specific paths are compiled in;
//! - capture/playback are real cpal streams ([`devices`]); GPU acceleration is capability-probed
//!   (CUDA / Vulkan / DirectML runtime presence) with a CPU-safe retry and a single inference
//!   permit so voice jobs do not pile onto Ollama's GPU at the same time;
//! - `AudioLevel` always carries 24 normalized values; transcript deltas carry the full current
//!   partial (replace, never append); audio chunks are ephemeral and never written to disk by
//!   the session (TTS audio goes out over `Channel<VoiceEvent>` + cpal playback only).

pub mod devices;
pub mod stt;
pub mod tts;

use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use dashmap::DashMap;
use tokio::sync::{Semaphore, mpsc};
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use crate::models::{AudioChunk, VoiceEvent, VoiceMode, VoicePrefs, VoiceSessionRequest};
use crate::services::voice::devices::{CaptureHandle, CaptureMessage, PcmPlayer};
use crate::services::voice::stt::{SttBackend, VadSegmenter, VadUpdate, WhisperCppStt, rms};
use crate::services::voice::tts::{PiperTts, TtsBackend};

pub use devices::{list_input_devices, list_output_devices};
pub use tts::discover_voices;

/// 30 ms of audio at 16 kHz: one capture frame and ~33 Hz visualizer cadence.
pub const FRAME_SAMPLES_16K: usize = 480;
pub const AUDIO_LEVEL_BINS: usize = 24;
pub const MIC_GAIN_MAX: f32 = 4.0;
/// Re-run partial STT while speech is ongoing every 1.5 s, after at least 0.9 s of speech.
pub const PARTIAL_INTERVAL_SAMPLES: usize = 24_000;
pub const PARTIAL_MIN_SPEECH_MS: u32 = 900;
/// When VAD is disabled, finalize a rolling all-audio segment every 6 s.
pub const FIXED_SEGMENT_SAMPLES: usize = 96_000;

/// Event sink abstraction over `tauri::ipc::Channel<VoiceEvent>` (unit-testable).
pub type EventSink = Arc<dyn Fn(VoiceEvent) + Send + Sync>;

// ---------------------------------------------------------------------------------------------
// Configuration + environment-aware paths
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct VoiceConfig {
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
    pub push_to_talk: bool,
    pub model_root: Option<PathBuf>,
}

impl Default for VoiceConfig {
    fn default() -> Self {
        let prefs = VoicePrefs::default();
        Self {
            stt_engine: prefs.stt_engine,
            stt_model: prefs.stt_model,
            tts_engine: prefs.tts_engine,
            voice_id: prefs.voice_id,
            input_device_id: prefs.input_device_id,
            output_device_id: prefs.output_device_id,
            mic_gain: prefs.mic_gain,
            vad_enabled: prefs.vad_enabled,
            vad_sensitivity: prefs.vad_sensitivity,
            auto_speak: prefs.auto_speak,
            push_to_talk: prefs.push_to_talk,
            model_root: None,
        }
    }
}

fn non_empty(value: Option<&String>) -> Option<String> {
    value
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

impl VoiceConfig {
    /// Merge a session request with persisted [`VoicePrefs`]: explicit request values win,
    /// missing (`None`/empty) ones fall back to the saved preferences. Numeric values are
    /// sanitized; `push_to_talk` comes from preferences because the request contract predates it.
    pub fn from_parts(
        request: &VoiceSessionRequest,
        prefs: &VoicePrefs,
        model_root: Option<PathBuf>,
    ) -> Self {
        let stt_engine = if request.stt_engine.trim().is_empty() {
            prefs.stt_engine.clone()
        } else {
            request.stt_engine.clone()
        };
        let tts_engine = if request.tts_engine.trim().is_empty() {
            prefs.tts_engine.clone()
        } else {
            request.tts_engine.clone()
        };
        let sanitize_gain = |value: f32, fallback: f32| {
            if value.is_finite() {
                value.clamp(0.0, MIC_GAIN_MAX)
            } else if fallback.is_finite() {
                fallback.clamp(0.0, MIC_GAIN_MAX)
            } else {
                1.0
            }
        };
        let sanitize_sens = |value: f32, fallback: f32| {
            if value.is_finite() {
                value.clamp(0.0, 1.0)
            } else if fallback.is_finite() {
                fallback.clamp(0.0, 1.0)
            } else {
                0.5
            }
        };
        Self {
            stt_engine,
            stt_model: non_empty(request.stt_model.as_ref())
                .or_else(|| non_empty(prefs.stt_model.as_ref())),
            tts_engine,
            voice_id: non_empty(request.voice_id.as_ref())
                .or_else(|| non_empty(prefs.voice_id.as_ref())),
            input_device_id: non_empty(request.input_device_id.as_ref())
                .or_else(|| non_empty(prefs.input_device_id.as_ref())),
            output_device_id: non_empty(request.output_device_id.as_ref())
                .or_else(|| non_empty(prefs.output_device_id.as_ref())),
            mic_gain: sanitize_gain(request.mic_gain, prefs.mic_gain),
            vad_enabled: request.vad_enabled,
            vad_sensitivity: sanitize_sens(request.vad_sensitivity, prefs.vad_sensitivity),
            auto_speak: request.auto_speak,
            push_to_talk: prefs.push_to_talk,
            model_root: model_root.filter(|p| !p.as_os_str().is_empty()),
        }
    }

    pub fn with_voice(&self, voice_id: Option<&str>) -> Self {
        let mut next = self.clone();
        if let Some(id) = voice_id.map(str::trim).filter(|s| !s.is_empty()) {
            next.voice_id = Some(id.to_string());
        }
        next
    }

    pub fn initial_mode(&self) -> VoiceMode {
        if self.push_to_talk {
            VoiceMode::PushToTalk
        } else {
            VoiceMode::HandsFree
        }
    }
}

pub(crate) fn env_non_empty(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub(crate) fn env_override_path(key: &str) -> Option<PathBuf> {
    env_non_empty(key).map(PathBuf::from)
}

/// Resolve the local model root: saved `modelRoot` first, then `SLATE_VOICE_MODEL_ROOT` /
/// `SLATE_MODEL_ROOT`. No implicit user-folder guess is hardcoded.
pub fn resolve_model_root(configured: &str) -> Option<PathBuf> {
    resolve_model_root_with(
        configured,
        env_non_empty("SLATE_VOICE_MODEL_ROOT")
            .or_else(|| env_non_empty("SLATE_MODEL_ROOT"))
            .as_deref(),
    )
}

pub fn resolve_model_root_with(configured: &str, env_value: Option<&str>) -> Option<PathBuf> {
    let configured = configured.trim();
    if !configured.is_empty() {
        return Some(PathBuf::from(configured));
    }
    env_value
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

/// Join `rel` under `root`, rejecting absolute paths, `..`, and prefixes.
pub(crate) fn safe_join(root: &Path, rel: &Path) -> Option<PathBuf> {
    if rel.is_absolute() {
        return None;
    }
    let mut out = root.to_path_buf();
    for component in rel.components() {
        match component {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some(out)
}

/// Sorted recursive file listing (symlinked directories are not followed).
pub(crate) fn collect_files(root: &Path, max_depth: usize) -> Vec<PathBuf> {
    fn walk(dir: &Path, depth: usize, max_depth: usize, out: &mut Vec<PathBuf>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let path = entry.path();
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_dir() {
                if depth < max_depth {
                    walk(&path, depth + 1, max_depth, out);
                }
            } else if file_type.is_file() {
                out.push(path);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, 0, max_depth, &mut out);
    out
}

pub(crate) fn find_on_path(names: &[&str], path_env: &OsStr) -> Option<PathBuf> {
    for dir in std::env::split_paths(path_env) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// Resolve a local tool binary: env override, `<modelRoot>/bin` / `<modelRoot>`, then PATH.
pub(crate) fn find_executable(
    env_key: &str,
    names: &[&str],
    root: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(path) = env_override_path(env_key) {
        return path.is_file().then_some(path);
    }
    if let Some(root) = root {
        for name in names {
            let in_bin = root.join("bin").join(name);
            if in_bin.is_file() {
                return Some(in_bin);
            }
            let direct = root.join(name);
            if direct.is_file() {
                return Some(direct);
            }
        }
    }
    let path_env: OsString = std::env::var_os("PATH")?;
    find_on_path(names, &path_env)
}

// ---------------------------------------------------------------------------------------------
// Acceleration capability probe
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccelBackend {
    Cuda,
    Vulkan,
    DirectMl,
    Cpu,
}

impl AccelBackend {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Cuda => "cuda",
            Self::Vulkan => "vulkan",
            Self::DirectMl => "directml",
            Self::Cpu => "cpu",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct AccelCapabilities {
    pub cuda: bool,
    pub vulkan: bool,
    pub directml: bool,
}

impl AccelCapabilities {
    /// Probe installed runtime libraries. Safe fallback: absence yields all-false (CPU).
    pub fn probe() -> Self {
        if let Some(force) = env_non_empty("SLATE_VOICE_ACCEL") {
            match force.to_ascii_lowercase().as_str() {
                "cpu" | "none" | "off" => return Self::default(),
                "cuda" => {
                    return Self {
                        cuda: true,
                        ..Self::default()
                    };
                }
                "vulkan" => {
                    return Self {
                        vulkan: true,
                        ..Self::default()
                    };
                }
                "directml" | "dml" => {
                    return Self {
                        directml: true,
                        ..Self::default()
                    };
                }
                _ => {}
            }
        }
        if env_non_empty("SLATE_VOICE_DISABLE_GPU")
            .is_some_and(|v| matches!(v.to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
        {
            return Self::default();
        }
        Self::probe_in(&runtime_search_dirs())
    }

    /// Pure probe used by tests and `probe()`. Checks library filenames in the given dirs.
    pub fn probe_in(dirs: &[PathBuf]) -> Self {
        fn has(dirs: &[PathBuf], names: &[&str]) -> bool {
            dirs.iter()
                .any(|dir| names.iter().any(|name| dir.join(name).is_file()))
        }
        Self {
            cuda: has(
                dirs,
                &["nvcuda.dll", "nvcuda.so", "libcuda.so.1", "libcuda.so"],
            ),
            vulkan: has(
                dirs,
                &[
                    "vulkan-1.dll",
                    "libvulkan.so.1",
                    "libvulkan.so",
                    "libvulkan.dylib",
                ],
            ),
            directml: has(dirs, &["DirectML.dll", "libDirectML.so", "DirectML.so"]),
        }
    }

    pub fn preferred_stt(&self) -> AccelBackend {
        if self.cuda {
            AccelBackend::Cuda
        } else if self.vulkan {
            AccelBackend::Vulkan
        } else {
            AccelBackend::Cpu
        }
    }

    pub fn preferred_tts(&self) -> AccelBackend {
        if self.cuda {
            AccelBackend::Cuda
        } else if self.directml {
            AccelBackend::DirectMl
        } else {
            AccelBackend::Cpu
        }
    }
}

fn runtime_search_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(extra) = env_override_path("SLATE_VOICE_RUNTIME_DIR") {
        dirs.push(extra);
    }
    if let Some(cuda) = env_override_path("CUDA_PATH") {
        dirs.push(cuda.join("bin"));
        dirs.push(cuda.join("lib64"));
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(root) = std::env::var_os("SystemRoot") {
            dirs.push(PathBuf::from(root).join("System32"));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        for dir in [
            "/usr/lib",
            "/usr/lib64",
            "/usr/local/lib",
            "/usr/local/cuda/lib64",
            "/usr/lib/x86_64-linux-gnu",
            "/usr/lib/aarch64-linux-gnu",
            "/opt/homebrew/lib",
        ] {
            dirs.push(PathBuf::from(dir));
        }
    }
    dirs
}

// ---------------------------------------------------------------------------------------------
// Audio levels + frame pipeline
// ---------------------------------------------------------------------------------------------

/// Split a frame into 24 equal groups and return normalized RMS values in `0.0..=1.0`.
/// Always returns exactly [`AUDIO_LEVEL_BINS`] values, even for empty/short frames.
pub fn compute_audio_level(frame: &[f32]) -> Vec<f32> {
    let mut out = vec![0.0f32; AUDIO_LEVEL_BINS];
    let n = frame.len();
    if n == 0 {
        return out;
    }
    for (bin, slot) in out.iter_mut().enumerate() {
        let start = bin * n / AUDIO_LEVEL_BINS;
        let end = (((bin + 1) * n) / AUDIO_LEVEL_BINS).max(start + 1).min(n);
        if start < end && start < n {
            let level = rms(&frame[start..end]);
            *slot = (level * 6.0).clamp(0.0, 1.0);
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq)]
pub enum PipelineSignal {
    AudioLevel(Vec<f32>),
    SpeechStarted,
    /// Full current partial audio for a partial STT pass.
    Partial(Vec<f32>),
    /// Finalized speech segment for the final STT pass.
    Final(Vec<f32>),
}

/// Pure frame-processing pipeline: audio levels → VAD segmentation → transcript triggers.
/// Kept free of tokio/cpal so the state machine is deterministic in unit tests.
pub struct VoicePipeline {
    vad_enabled: bool,
    vad: VadSegmenter,
    fixed: Vec<f32>,
    since_partial: usize,
}

impl VoicePipeline {
    pub fn new(vad_enabled: bool, sensitivity: f32) -> Self {
        Self {
            vad_enabled,
            vad: VadSegmenter::new(sensitivity),
            fixed: Vec::new(),
            since_partial: 0,
        }
    }

    pub fn reset(&mut self) {
        self.vad.reset();
        self.fixed.clear();
        self.since_partial = 0;
    }

    pub fn push_frame(&mut self, frame: &[f32], muted: bool) -> Vec<PipelineSignal> {
        if muted {
            return vec![PipelineSignal::AudioLevel(vec![0.0; AUDIO_LEVEL_BINS])];
        }
        let mut signals = vec![PipelineSignal::AudioLevel(compute_audio_level(frame))];
        if self.vad_enabled {
            match self.vad.feed(frame) {
                VadUpdate::Idle => {}
                VadUpdate::SpeechStarted => {
                    self.since_partial = 0;
                    signals.push(PipelineSignal::SpeechStarted);
                }
                VadUpdate::Ongoing => {
                    self.since_partial = self.since_partial.saturating_add(frame.len());
                    if self.vad.is_speaking()
                        && self.since_partial >= PARTIAL_INTERVAL_SAMPLES
                        && self.vad.speaking_ms() >= PARTIAL_MIN_SPEECH_MS
                    {
                        signals.push(PipelineSignal::Partial(self.vad.current_audio().to_vec()));
                        self.since_partial = 0;
                    }
                }
                VadUpdate::SpeechEnded(audio) => {
                    self.since_partial = 0;
                    signals.push(PipelineSignal::Final(audio));
                }
            }
        } else {
            self.fixed.extend_from_slice(frame);
            self.since_partial = self.since_partial.saturating_add(frame.len());
            if self.since_partial >= PARTIAL_INTERVAL_SAMPLES
                && self.fixed.len() >= PARTIAL_INTERVAL_SAMPLES
            {
                signals.push(PipelineSignal::Partial(self.fixed.clone()));
                self.since_partial = 0;
            }
            if self.fixed.len() >= FIXED_SEGMENT_SAMPLES {
                let audio = std::mem::take(&mut self.fixed);
                self.since_partial = 0;
                signals.push(PipelineSignal::Final(audio));
            }
        }
        signals
    }
}

// ---------------------------------------------------------------------------------------------
// Session actor + service
// ---------------------------------------------------------------------------------------------

/// Resolves concrete local engines for a session; injectable for tests.
pub trait VoiceEngineProvider: Send + Sync {
    fn stt(&self, config: &VoiceConfig) -> Result<Arc<dyn SttBackend>, AppError>;
    fn tts(&self, config: &VoiceConfig) -> Result<Arc<dyn TtsBackend>, AppError>;
}

/// Default local-only provider: whisper.cpp CLI STT + Piper CLI TTS.
pub struct LocalEngineProvider;

impl VoiceEngineProvider for LocalEngineProvider {
    fn stt(&self, config: &VoiceConfig) -> Result<Arc<dyn SttBackend>, AppError> {
        Ok(Arc::new(WhisperCppStt::resolve(config)?))
    }

    fn tts(&self, config: &VoiceConfig) -> Result<Arc<dyn TtsBackend>, AppError> {
        Ok(Arc::new(PiperTts::resolve(config)?))
    }
}

enum SessionCommand {
    Speak {
        text: String,
        voice_id: Option<String>,
    },
    Cancel,
    SetMode(VoiceMode),
}

struct SpeakState {
    generation: u64,
    cancel: CancellationToken,
}

enum InternalEvent {
    SpeakDone {
        generation: u64,
        result: Result<(), AppError>,
    },
}

struct VoiceSession {
    cancel: CancellationToken,
    command_tx: mpsc::Sender<SessionCommand>,
    capture: Mutex<Option<CaptureHandle>>,
    player: Option<Arc<PcmPlayer>>,
    actor: Mutex<Option<tokio::task::JoinHandle<()>>>,
}

impl VoiceSession {
    async fn shutdown(&self) {
        self.cancel.cancel();
        if let Some(capture) = self
            .capture
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take()
        {
            capture.stop();
        }
        if let Some(player) = &self.player {
            player.clear();
        }
        let handle = self.actor.lock().unwrap_or_else(|p| p.into_inner()).take();
        if let Some(handle) = handle {
            let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
        }
    }
}

/// Owns all live voice sessions for the app. One inference permit serializes local voice model
/// work so STT/TTS jobs do not stack on top of each other (or Ollama) simultaneously.
pub struct VoiceService {
    sessions: DashMap<String, Arc<VoiceSession>>,
    inference_gate: Arc<Semaphore>,
    provider: Arc<dyn VoiceEngineProvider>,
}

impl Default for VoiceService {
    fn default() -> Self {
        Self::new()
    }
}

impl VoiceService {
    pub fn new() -> Self {
        Self::with_provider(Arc::new(LocalEngineProvider))
    }

    pub fn with_provider(provider: Arc<dyn VoiceEngineProvider>) -> Self {
        Self {
            sessions: DashMap::new(),
            inference_gate: Arc::new(Semaphore::new(1)),
            provider,
        }
    }

    /// Validate the local engines, start cpal capture, and spawn the session actor. Returns the
    /// session id; events flow on `sink` until `stop`.
    pub fn start(&self, config: VoiceConfig, sink: EventSink) -> Result<String, AppError> {
        // Engine names are rejected before touching any audio device (no cloud escape hatch).
        stt::validate_engine(&config.stt_engine)?;
        tts::validate_engine(&config.tts_engine)?;
        // Resolve STT now so missing binary/model fails fast with an actionable Config error.
        let stt_backend = self.provider.stt(&config)?;

        let (frame_tx, frame_rx) = mpsc::channel::<CaptureMessage>(256);
        let capture =
            devices::start_capture(config.input_device_id.as_deref(), config.mic_gain, frame_tx)?;
        // Playback is best-effort: if no output device exists the UI can still play the streamed
        // `SpeechAudioChunk`s itself. Capture failures are always fatal.
        let player = match devices::PcmPlayer::start(config.output_device_id.as_deref()) {
            Ok(player) => Some(Arc::new(player)),
            Err(e) => {
                log::warn!("voice playback unavailable ({e}); streamed chunks still emitted");
                None
            }
        };

        let session_id = uuid::Uuid::new_v4().to_string();
        let cancel = CancellationToken::new();
        let (command_tx, command_rx) = mpsc::channel::<SessionCommand>(16);
        let initial_mode = config.initial_mode();
        let provider = self.provider.clone();
        let gate = self.inference_gate.clone();
        let actor_sink = sink.clone();
        let actor_cancel = cancel.clone();
        let actor_player = player.clone();
        let actor_config = config.clone();
        let actor_stt = stt_backend;
        let actor_capture_stop = capture.stop_flag();
        let actor_handle = tokio::spawn(async move {
            run_session_actor(
                actor_config,
                initial_mode,
                actor_stt,
                provider,
                gate,
                actor_sink,
                actor_player,
                actor_capture_stop,
                frame_rx,
                command_rx,
                actor_cancel,
            )
            .await;
        });
        let session = Arc::new(VoiceSession {
            cancel,
            command_tx,
            capture: Mutex::new(Some(capture)),
            player,
            actor: Mutex::new(Some(actor_handle)),
        });
        self.sessions.insert(session_id.clone(), session);
        Ok(session_id)
    }

    /// Stop and forget a session. Idempotent.
    pub async fn stop(&self, session_id: &str) -> Result<(), AppError> {
        let Some((_, session)) = self.sessions.remove(session_id) else {
            return Ok(());
        };
        session.shutdown().await;
        Ok(())
    }

    /// Barge-in / cancel the current TTS playback and partial VAD segment.
    pub async fn cancel(&self, session_id: &str) -> Result<(), AppError> {
        let session = self.session(session_id)?;
        // Clear playback synchronously for low-latency barge-in, then let the actor cancel TTS
        // generation and reset its pipeline.
        if let Some(player) = &session.player {
            player.clear();
        }
        session
            .command_tx
            .send(SessionCommand::Cancel)
            .await
            .map_err(|_| AppError::Config(format!("voice session `{session_id}` has ended")))?;
        Ok(())
    }

    /// Queue text for local TTS on a live session. Cancels any current speech first.
    pub async fn speak(
        &self,
        session_id: &str,
        text: String,
        voice_id: Option<String>,
    ) -> Result<(), AppError> {
        if text.trim().is_empty() {
            return Err(AppError::Config(
                "voice_speak requires non-empty text".into(),
            ));
        }
        let session = self.session(session_id)?;
        session
            .command_tx
            .send(SessionCommand::Speak { text, voice_id })
            .await
            .map_err(|_| AppError::Config(format!("voice session `{session_id}` has ended")))?;
        Ok(())
    }

    pub async fn set_mode(&self, session_id: &str, mode: VoiceMode) -> Result<(), AppError> {
        let session = self.session(session_id)?;
        session
            .command_tx
            .send(SessionCommand::SetMode(mode))
            .await
            .map_err(|_| AppError::Config(format!("voice session `{session_id}` has ended")))?;
        Ok(())
    }

    /// Stop every live session (app exit / settings teardown).
    pub async fn shutdown(&self) {
        let ids: Vec<String> = self
            .sessions
            .iter()
            .map(|entry| entry.key().clone())
            .collect();
        for id in ids {
            let _ = self.stop(&id).await;
        }
    }

    pub fn active_sessions(&self) -> usize {
        self.sessions.len()
    }

    fn session(&self, session_id: &str) -> Result<Arc<VoiceSession>, AppError> {
        self.sessions
            .get(session_id)
            .map(|entry| entry.value().clone())
            .ok_or_else(|| AppError::Config(format!("unknown voice session `{session_id}`")))
    }
}

fn emit_state(sink: &EventSink, current: &mut Option<&'static str>, next: &'static str) {
    if *current != Some(next) {
        *current = Some(next);
        sink(VoiceEvent::State(next.to_string()));
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_session_actor(
    config: VoiceConfig,
    initial_mode: VoiceMode,
    stt: Arc<dyn SttBackend>,
    provider: Arc<dyn VoiceEngineProvider>,
    gate: Arc<Semaphore>,
    sink: EventSink,
    player: Option<Arc<PcmPlayer>>,
    capture_stop: Arc<AtomicBool>,
    mut frame_rx: mpsc::Receiver<CaptureMessage>,
    mut command_rx: mpsc::Receiver<SessionCommand>,
    cancel: CancellationToken,
) {
    let mut pipeline = VoicePipeline::new(config.vad_enabled, config.vad_sensitivity);
    let mut mode = initial_mode;
    let mut current_state: Option<&'static str> = None;
    let mut speak_state: Option<SpeakState> = None;
    let mut generation = 0u64;
    let (internal_tx, mut internal_rx) = mpsc::channel::<InternalEvent>(8);

    emit_state(
        &sink,
        &mut current_state,
        if mode == VoiceMode::Muted {
            "idle"
        } else {
            "listening"
        },
    );

    'session: loop {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => break,
            command = command_rx.recv() => {
                let Some(command) = command else { break; };
                match command {
                    SessionCommand::Speak { text, voice_id } => {
                        if let Some(previous) = speak_state.take() {
                            previous.cancel.cancel();
                        }
                        if let Some(player) = &player {
                            player.clear();
                        }
                        generation = generation.wrapping_add(1);
                        let speak_cancel = CancellationToken::new();
                        emit_state(&sink, &mut current_state, "talking");
                        let job_config = config.clone();
                        let job_provider = provider.clone();
                        let job_gate = gate.clone();
                        let job_sink = sink.clone();
                        let job_player = player.clone();
                        let job_cancel = speak_cancel.clone();
                        let done_tx = internal_tx.clone();
                        let job_generation = generation;
                        tokio::spawn(async move {
                            let result = run_tts_job(
                                job_config,
                                voice_id,
                                job_provider,
                                job_gate,
                                job_sink,
                                job_player,
                                job_cancel,
                                text,
                            )
                            .await;
                            let _ = done_tx
                                .send(InternalEvent::SpeakDone {
                                    generation: job_generation,
                                    result,
                                })
                                .await;
                        });
                        speak_state = Some(SpeakState {
                            generation,
                            cancel: speak_cancel,
                        });
                    }
                    SessionCommand::Cancel => {
                        if let Some(previous) = speak_state.take() {
                            previous.cancel.cancel();
                        }
                        if let Some(player) = &player {
                            player.clear();
                        }
                        pipeline.reset();
                        emit_state(
                            &sink,
                            &mut current_state,
                            if mode == VoiceMode::Muted { "idle" } else { "listening" },
                        );
                    }
                    SessionCommand::SetMode(next_mode) => {
                        mode = next_mode;
                        pipeline.reset();
                        emit_state(
                            &sink,
                            &mut current_state,
                            if mode == VoiceMode::Muted { "idle" } else { "listening" },
                        );
                    }
                }
            }
            message = frame_rx.recv() => {
                let Some(message) = message else {
                    if !cancel.is_cancelled() {
                        sink(VoiceEvent::Error(
                            AppError::Io("microphone capture ended unexpectedly".into()).view()
                        ));
                    }
                    break;
                };
                match message {
                    CaptureMessage::Error(err) => {
                        sink(VoiceEvent::Error(AppError::Config(err).view()));
                        break;
                    }
                    CaptureMessage::Frame(frame) => {
                        let signals = pipeline.push_frame(&frame, mode == VoiceMode::Muted);
                        for signal in signals {
                            match signal {
                                PipelineSignal::AudioLevel(levels) => {
                                    sink(VoiceEvent::AudioLevel(levels));
                                }
                                PipelineSignal::SpeechStarted => {
                                    if speak_state.is_none() && mode != VoiceMode::Muted {
                                        emit_state(&sink, &mut current_state, "listening");
                                    }
                                }
                                PipelineSignal::Partial(audio) => {
                                    let stt = stt.clone();
                                    let result = tokio::select! {
                                        _ = cancel.cancelled() => break 'session,
                                        result = tokio::task::spawn_blocking(move || {
                                            stt.transcribe(&audio)
                                        }) => result,
                                    };
                                    match result {
                                        Ok(Ok(text)) => {
                                            let text = text.trim();
                                            if !text.is_empty() {
                                                sink(VoiceEvent::TranscriptionDelta(text.to_string()));
                                            }
                                        }
                                        Ok(Err(err)) => {
                                            log::warn!("partial transcription failed: {err}");
                                        }
                                        Err(err) => {
                                            log::warn!("partial transcription task failed: {err}");
                                        }
                                    }
                                }
                                PipelineSignal::Final(audio) => {
                                    if mode != VoiceMode::Muted {
                                        emit_state(&sink, &mut current_state, "thinking");
                                    }
                                    let stt = stt.clone();
                                    let result = tokio::select! {
                                        _ = cancel.cancelled() => break 'session,
                                        result = tokio::task::spawn_blocking(move || {
                                            stt.transcribe(&audio)
                                        }) => result,
                                    };
                                    match result {
                                        Ok(Ok(text)) => {
                                            let text = text.trim();
                                            if !text.is_empty() {
                                                sink(VoiceEvent::TranscriptFinal(text.to_string()));
                                            }
                                        }
                                        Ok(Err(err)) => {
                                            sink(VoiceEvent::Error(err.view()));
                                        }
                                        Err(err) => {
                                            sink(VoiceEvent::Error(
                                                AppError::Internal(format!(
                                                    "STT task failed: {err}"
                                                ))
                                                .view()
                                            ));
                                        }
                                    }
                                    let next = if mode == VoiceMode::Muted {
                                        "idle"
                                    } else if speak_state.is_some() {
                                        "talking"
                                    } else {
                                        "listening"
                                    };
                                    emit_state(&sink, &mut current_state, next);
                                }
                            }
                        }
                    }
                }
            }
            event = internal_rx.recv() => {
                let Some(event) = event else { break; };
                match event {
                    InternalEvent::SpeakDone { generation: done_gen, result } => {
                        let is_current = speak_state
                            .as_ref()
                            .is_some_and(|state| state.generation == done_gen);
                        if !is_current {
                            continue;
                        }
                        let was_cancelled = speak_state
                            .as_ref()
                            .is_some_and(|state| state.cancel.is_cancelled());
                        speak_state = None;
                        if let Err(err) = result {
                            let cancelled = was_cancelled || matches!(err, AppError::StreamAborted(_));
                            if !cancelled {
                                sink(VoiceEvent::Error(err.view()));
                            }
                        }
                        emit_state(
                            &sink,
                            &mut current_state,
                            if mode == VoiceMode::Muted { "idle" } else { "listening" },
                        );
                    }
                }
            }
        }
    }

    capture_stop.store(true, Ordering::SeqCst);
    if let Some(state) = speak_state.take() {
        state.cancel.cancel();
    }
    if let Some(player) = &player {
        player.clear();
    }
    if current_state != Some("idle") {
        sink(VoiceEvent::State("idle".into()));
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_tts_job(
    config: VoiceConfig,
    voice_id: Option<String>,
    provider: Arc<dyn VoiceEngineProvider>,
    gate: Arc<Semaphore>,
    sink: EventSink,
    player: Option<Arc<PcmPlayer>>,
    cancel: CancellationToken,
    text: String,
) -> Result<(), AppError> {
    let config = config.with_voice(voice_id.as_deref());
    let permit = gate
        .acquire_owned()
        .await
        .map_err(|_| AppError::Internal("voice inference gate closed".into()))?;
    tokio::task::spawn_blocking(move || -> Result<(), AppError> {
        let _permit = permit;
        let backend = provider.tts(&config)?;
        let mut emitter = tts::AudioChunkEmitter::new();
        let chunk_sink = sink.clone();
        let mut on_pcm = |pcm: &[i16]| -> Result<(), AppError> {
            if cancel.is_cancelled() {
                return Err(AppError::StreamAborted("voice cancelled".into()));
            }
            if let Some(player) = &player {
                player.push_pcm16(pcm);
            }
            emitter.push(pcm, &mut |chunk| {
                chunk_sink(VoiceEvent::SpeechAudioChunk(chunk));
            });
            Ok(())
        };
        let speak_result = backend.speak(&text, &cancel, &mut on_pcm);
        let finish_sink = sink.clone();
        let mut emit_last = |chunk: AudioChunk| {
            finish_sink(VoiceEvent::SpeechAudioChunk(chunk));
        };
        if !cancel.is_cancelled() {
            // Always close the frontend queue with an `is_last` chunk, even on mid-stream error.
            emitter.finish(&mut emit_last);
        }
        speak_result
    })
    .await
    .map_err(|err| AppError::Internal(format!("TTS worker failed: {err}")))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> VoiceSessionRequest {
        VoiceSessionRequest {
            stt_engine: "whisper".into(),
            stt_model: None,
            tts_engine: "piper".into(),
            voice_id: None,
            input_device_id: None,
            output_device_id: None,
            mic_gain: 1.0,
            vad_enabled: true,
            vad_sensitivity: 0.5,
            auto_speak: true,
        }
    }

    #[test]
    fn config_merges_request_and_prefs() {
        let mut prefs = VoicePrefs {
            input_device_id: Some("alsa:mic-2".into()),
            output_device_id: Some("alsa:out-2".into()),
            mic_gain: 0.75,
            stt_model: Some("ggml-base.en.bin".into()),
            voice_id: Some("en_US-test".into()),
            push_to_talk: true,
            ..VoicePrefs::default()
        };
        let req = VoiceSessionRequest {
            input_device_id: Some("".into()),
            mic_gain: f32::NAN,
            vad_sensitivity: 1.7,
            ..request()
        };
        let cfg = VoiceConfig::from_parts(&req, &prefs, Some(PathBuf::from("/models")));
        assert_eq!(cfg.input_device_id.as_deref(), Some("alsa:mic-2"));
        assert_eq!(cfg.output_device_id.as_deref(), Some("alsa:out-2"));
        assert_eq!(cfg.stt_model.as_deref(), Some("ggml-base.en.bin"));
        assert_eq!(cfg.voice_id.as_deref(), Some("en_US-test"));
        assert_eq!(cfg.mic_gain, 0.75);
        assert_eq!(cfg.vad_sensitivity, 1.0);
        assert_eq!(cfg.mode(), VoiceMode::PushToTalk);
        assert_eq!(cfg.model_root.as_deref(), Some(Path::new("/models")));

        prefs.mic_gain = 0.5;
        let req2 = VoiceSessionRequest {
            mic_gain: 0.2,
            vad_sensitivity: 0.3,
            ..request()
        };
        let cfg2 = VoiceConfig::from_parts(&req2, &prefs, None);
        assert_eq!(cfg2.mic_gain, 0.2);
        assert_eq!(cfg2.vad_sensitivity, 0.3);
        assert_eq!(cfg2.stt_engine, "whisper");
        assert_eq!(cfg2.initial_mode(), VoiceMode::PushToTalk);
    }

    impl VoiceConfig {
        fn mode(&self) -> VoiceMode {
            self.initial_mode()
        }
    }

    #[test]
    fn model_root_prefers_setting_then_env() {
        assert_eq!(
            resolve_model_root_with("D:/models", Some("/env")),
            Some(PathBuf::from("D:/models"))
        );
        assert_eq!(
            resolve_model_root_with("  ", Some("/env/models")),
            Some(PathBuf::from("/env/models"))
        );
        assert_eq!(resolve_model_root_with("", None), None);
        assert_eq!(resolve_model_root_with("", Some("  ")), None);
    }

    #[test]
    fn executable_lookup_uses_root_bin_and_path() {
        let dir = tempfile::tempdir().unwrap();
        let bin_dir = dir.path().join("bin");
        fs::create_dir_all(&bin_dir).unwrap();
        let fake = bin_dir.join("whisper-cli.exe");
        fs::write(&fake, b"fake").unwrap();
        assert_eq!(
            find_executable(
                "SLATE_TEST_UNSET_WHISPER_BIN",
                &["whisper-cli.exe"],
                Some(dir.path())
            ),
            Some(fake.clone())
        );
        // PATH lookup with an isolated PATH string.
        let path_env = std::env::join_paths([bin_dir.as_path()]).unwrap();
        assert_eq!(find_on_path(&["whisper-cli.exe"], &path_env), Some(fake));
        let empty = tempfile::tempdir().unwrap();
        let empty_path = std::env::join_paths([empty.path()]).unwrap();
        assert_eq!(find_on_path(&["no-such-binary-xyz"], &empty_path), None);
    }

    #[test]
    fn collect_files_is_sorted_and_depth_limited() {
        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("b").join("c");
        fs::create_dir_all(&nested).unwrap();
        fs::write(dir.path().join("z.onnx"), b"1").unwrap();
        fs::write(dir.path().join("a.onnx"), b"1").unwrap();
        fs::write(nested.join("deep.onnx"), b"1").unwrap();
        let files = collect_files(dir.path(), 2);
        let names: Vec<_> = files
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["a.onnx", "deep.onnx", "z.onnx"]);
        assert!(collect_files(dir.path(), 0).len() == 2);
    }

    #[test]
    fn acceleration_probe_prefers_gpu_with_safe_cpu_fallback() {
        let empty = tempfile::tempdir().unwrap();
        let caps = AccelCapabilities::probe_in(&[empty.path().to_path_buf()]);
        assert_eq!(caps, AccelCapabilities::default());
        assert_eq!(caps.preferred_stt(), AccelBackend::Cpu);
        assert_eq!(caps.preferred_tts(), AccelBackend::Cpu);

        let cuda_dir = tempfile::tempdir().unwrap();
        fs::write(cuda_dir.path().join("nvcuda.dll"), b"").unwrap();
        let caps = AccelCapabilities::probe_in(&[cuda_dir.path().to_path_buf()]);
        assert!(caps.cuda);
        assert_eq!(caps.preferred_stt(), AccelBackend::Cuda);
        assert_eq!(caps.preferred_tts(), AccelBackend::Cuda);

        let vk_dir = tempfile::tempdir().unwrap();
        fs::write(vk_dir.path().join("vulkan-1.dll"), b"").unwrap();
        fs::write(vk_dir.path().join("DirectML.dll"), b"").unwrap();
        let caps = AccelCapabilities::probe_in(&[vk_dir.path().to_path_buf()]);
        assert!(caps.vulkan && caps.directml && !caps.cuda);
        assert_eq!(caps.preferred_stt(), AccelBackend::Vulkan);
        assert_eq!(caps.preferred_tts(), AccelBackend::DirectMl);
    }

    #[test]
    fn audio_level_is_24_bins_normalized() {
        let silent = vec![0.0f32; FRAME_SAMPLES_16K];
        let levels = compute_audio_level(&silent);
        assert_eq!(levels.len(), AUDIO_LEVEL_BINS);
        assert!(levels.iter().all(|&v| v == 0.0));

        let loud: Vec<f32> = (0..FRAME_SAMPLES_16K)
            .map(|i| (i as f32 * 0.5).sin() * 0.8)
            .collect();
        let levels = compute_audio_level(&loud);
        assert_eq!(levels.len(), AUDIO_LEVEL_BINS);
        assert!(levels.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!(levels.iter().all(|&v| v > 0.5));

        assert_eq!(compute_audio_level(&[]).len(), AUDIO_LEVEL_BINS);
        assert_eq!(compute_audio_level(&[0.5]).len(), AUDIO_LEVEL_BINS);
    }

    fn voiced_frame() -> Vec<f32> {
        (0..FRAME_SAMPLES_16K)
            .map(|i| (i as f32 * 0.25).sin() * 0.4)
            .collect()
    }

    #[test]
    fn pipeline_emits_levels_partial_and_final() {
        let mut pipeline = VoicePipeline::new(true, 0.5);
        let voiced = voiced_frame();
        let silent = vec![0.0f32; FRAME_SAMPLES_16K];
        let mut saw_start = false;
        let mut saw_partial = false;
        let mut saw_final = None;
        // Feed ~2.4 s of voiced audio to trigger a partial at 1.5 s.
        for _ in 0..80 {
            for sig in pipeline.push_frame(&voiced, false) {
                match sig {
                    PipelineSignal::AudioLevel(levels) => {
                        assert_eq!(levels.len(), AUDIO_LEVEL_BINS)
                    }
                    PipelineSignal::SpeechStarted => saw_start = true,
                    PipelineSignal::Partial(audio) => {
                        assert!(!audio.is_empty());
                        saw_partial = true;
                    }
                    PipelineSignal::Final(_) => {}
                }
            }
        }
        // 700 ms silence ends the segment.
        for _ in 0..24 {
            for sig in pipeline.push_frame(&silent, false) {
                if let PipelineSignal::Final(audio) = sig {
                    saw_final = Some(audio);
                }
            }
        }
        assert!(saw_start);
        assert!(saw_partial);
        let audio = saw_final.expect("VAD should finalize segment");
        assert!(audio.len() >= FRAME_SAMPLES_16K * 20);
    }

    #[test]
    fn pipeline_muted_emits_zero_levels_without_speech() {
        let mut pipeline = VoicePipeline::new(true, 0.5);
        let signals = pipeline.push_frame(&voiced_frame(), true);
        assert_eq!(signals.len(), 1);
        match &signals[0] {
            PipelineSignal::AudioLevel(levels) => {
                assert_eq!(levels.len(), AUDIO_LEVEL_BINS);
                assert!(levels.iter().all(|&v| v == 0.0));
            }
            other => panic!("unexpected signal {other:?}"),
        }
    }

    #[test]
    fn pipeline_without_vad_finalizes_fixed_segments() {
        let mut pipeline = VoicePipeline::new(false, 0.5);
        let voiced = voiced_frame();
        let mut final_count = 0;
        let mut partial_count = 0;
        for _ in 0..220 {
            for sig in pipeline.push_frame(&voiced, false) {
                match sig {
                    PipelineSignal::Partial(_) => partial_count += 1,
                    PipelineSignal::Final(audio) => {
                        assert_eq!(audio.len(), FIXED_SEGMENT_SAMPLES);
                        final_count += 1;
                    }
                    _ => {}
                }
            }
        }
        assert!(partial_count > 0);
        assert!(final_count >= 1);
    }

    #[test]
    fn service_refuses_cloud_engines_before_audio() {
        let sink: EventSink = Arc::new(|_| {});
        let service = VoiceService::new();
        let cfg = VoiceConfig {
            stt_engine: "deepgram".into(),
            ..VoiceConfig::default()
        };
        let err = service.start(cfg, sink.clone()).unwrap_err();
        assert!(matches!(err, AppError::Config(_)));
        assert!(err.message().contains("STT engine"));

        let cfg = VoiceConfig {
            tts_engine: "elevenlabs".into(),
            ..VoiceConfig::default()
        };
        let err = service.start(cfg, sink).unwrap_err();
        assert!(matches!(err, AppError::Config(_)));
        assert!(err.message().contains("TTS engine"));
    }

    struct FakeStt;

    impl SttBackend for FakeStt {
        fn transcribe(&self, _pcm_16k: &[f32]) -> Result<String, AppError> {
            Ok("hello from local whisper".into())
        }

        fn description(&self) -> String {
            "fake-stt".into()
        }
    }

    struct FakeTts;

    impl TtsBackend for FakeTts {
        fn speak(
            &self,
            text: &str,
            cancel: &CancellationToken,
            on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
        ) -> Result<(), AppError> {
            if cancel.is_cancelled() {
                return Err(AppError::StreamAborted("voice cancelled".into()));
            }
            assert!(text.contains("hello"));
            on_pcm24(&vec![1200i16; 5_000])?;
            Ok(())
        }

        fn description(&self) -> String {
            "fake-tts".into()
        }
    }

    struct FakeProvider;

    impl VoiceEngineProvider for FakeProvider {
        fn stt(&self, _config: &VoiceConfig) -> Result<Arc<dyn SttBackend>, AppError> {
            Ok(Arc::new(FakeStt))
        }

        fn tts(&self, _config: &VoiceConfig) -> Result<Arc<dyn TtsBackend>, AppError> {
            Ok(Arc::new(FakeTts))
        }
    }

    #[tokio::test]
    async fn session_actor_emits_partial_final_and_tts_chunks_without_hardware() {
        use base64::Engine as _;

        let events: Arc<Mutex<Vec<VoiceEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink_events = events.clone();
        let sink: EventSink = Arc::new(move |event| {
            sink_events
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .push(event);
        });
        let (frame_tx, frame_rx) = mpsc::channel::<CaptureMessage>(512);
        let (command_tx, command_rx) = mpsc::channel::<SessionCommand>(8);
        let cancel = CancellationToken::new();
        let cfg = VoiceConfig {
            push_to_talk: false,
            ..VoiceConfig::default()
        };
        let handle = tokio::spawn(run_session_actor(
            cfg,
            VoiceMode::HandsFree,
            Arc::new(FakeStt),
            Arc::new(FakeProvider),
            Arc::new(Semaphore::new(1)),
            sink.clone(),
            None,
            Arc::new(AtomicBool::new(false)),
            frame_rx,
            command_rx,
            cancel.clone(),
        ));
        let wait_for = |events: Arc<Mutex<Vec<VoiceEvent>>>,
                        pred: &'static dyn Fn(&[VoiceEvent]) -> bool| async move {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            loop {
                {
                    let guard = events.lock().unwrap_or_else(|p| p.into_inner());
                    if pred(&guard) {
                        return;
                    }
                }
                if std::time::Instant::now() > deadline {
                    let guard = events.lock().unwrap_or_else(|p| p.into_inner());
                    panic!("timed out waiting for voice events: {guard:?}");
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };

        // Initial state.
        wait_for(events.clone(), &|evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;

        // 1.8 s voiced → partial STT; 750 ms silence → final STT.
        let voiced: Vec<f32> = (0..FRAME_SAMPLES_16K)
            .map(|i| (i as f32 * 0.25).sin() * 0.4)
            .collect();
        let silent = vec![0.0f32; FRAME_SAMPLES_16K];
        for _ in 0..60 {
            frame_tx
                .send(CaptureMessage::Frame(voiced.clone()))
                .await
                .unwrap();
        }
        for _ in 0..25 {
            frame_tx
                .send(CaptureMessage::Frame(silent.clone()))
                .await
                .unwrap();
        }
        wait_for(events.clone(), &|evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::TranscriptFinal(t) if t.contains("hello")))
        })
        .await;
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            assert!(guard.iter().any(|e| matches!(
                e,
                VoiceEvent::TranscriptionDelta(t) if t.contains("hello")
            )));
            assert!(guard.iter().any(|e| matches!(
                e,
                VoiceEvent::AudioLevel(levels) if levels.len() == AUDIO_LEVEL_BINS
            )));
            assert!(
                guard
                    .iter()
                    .any(|e| matches!(e, VoiceEvent::State(s) if s == "thinking"))
            );
        }

        // TTS: state talking → one audio chunk with is_last → listening.
        command_tx
            .send(SessionCommand::Speak {
                text: "hello back".into(),
                voice_id: None,
            })
            .await
            .unwrap();
        wait_for(events.clone(), &|evs| {
            evs.iter().any(|e| {
                matches!(
                    e,
                    VoiceEvent::SpeechAudioChunk(chunk) if chunk.is_last
                )
            })
        })
        .await;
        wait_for(events.clone(), &|evs| {
            evs.iter()
                .filter(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
                .count()
                >= 2
        })
        .await;
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            let chunks: Vec<_> = guard
                .iter()
                .filter_map(|e| match e {
                    VoiceEvent::SpeechAudioChunk(chunk) => Some(chunk),
                    _ => None,
                })
                .collect();
            assert_eq!(chunks.len(), 1);
            assert_eq!(chunks[0].sample_rate, 24_000);
            assert_eq!(chunks[0].channels, 1);
            assert!(chunks[0].is_last);
            let raw = base64::engine::general_purpose::STANDARD
                .decode(&chunks[0].pcm_base64)
                .unwrap();
            assert_eq!(raw.len(), 5_000 * 2);
            assert!(
                guard
                    .iter()
                    .any(|e| matches!(e, VoiceEvent::State(s) if s == "talking"))
            );
        }

        // Mute → idle + zero levels; unmute then stop → final idle state.
        command_tx
            .send(SessionCommand::SetMode(VoiceMode::Muted))
            .await
            .unwrap();
        wait_for(events.clone(), &|evs| {
            evs.iter()
                .rev()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "idle"))
        })
        .await;
        frame_tx
            .send(CaptureMessage::Frame(voiced.clone()))
            .await
            .unwrap();
        wait_for(events.clone(), &|evs| {
            evs.iter().rev().any(|e| match e {
                VoiceEvent::AudioLevel(levels) => levels.iter().all(|&v| v == 0.0),
                _ => false,
            })
        })
        .await;
        command_tx
            .send(SessionCommand::SetMode(VoiceMode::HandsFree))
            .await
            .unwrap();
        wait_for(events.clone(), &|evs| {
            evs.iter()
                .rev()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        cancel.cancel();
        tokio::time::timeout(Duration::from_secs(2), handle)
            .await
            .expect("actor exits on cancel")
            .unwrap();
        let guard = events.lock().unwrap_or_else(|p| p.into_inner());
        assert!(matches!(guard.last(), Some(VoiceEvent::State(s)) if s == "idle"));
    }

    #[tokio::test]
    async fn service_stop_is_idempotent_and_cancel_validates_session() {
        let service = VoiceService::new();
        service.stop("missing").await.unwrap();
        let err = service.cancel("missing").await.unwrap_err();
        assert!(matches!(err, AppError::Config(_)));
        let err = service
            .speak("missing", "hello".into(), None)
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::Config(_)));
        let err = service
            .speak("missing", "   ".into(), None)
            .await
            .unwrap_err();
        assert!(err.message().contains("non-empty"));
        assert_eq!(service.active_sessions(), 0);
    }

    #[test]
    fn local_provider_rejects_cloud_engine_before_path_lookup() {
        let provider = LocalEngineProvider;
        let cfg = VoiceConfig {
            stt_engine: "deepgram".into(),
            ..VoiceConfig::default()
        };
        let err = match provider.stt(&cfg) {
            Ok(_) => panic!("cloud STT engine must be rejected"),
            Err(err) => err,
        };
        assert!(matches!(err, AppError::Config(_)));
        let cfg = VoiceConfig {
            tts_engine: "elevenlabs".into(),
            ..VoiceConfig::default()
        };
        let err = match provider.tts(&cfg) {
            Ok(_) => panic!("cloud TTS engine must be rejected"),
            Err(err) => err,
        };
        assert!(matches!(err, AppError::Config(_)));
    }
}
