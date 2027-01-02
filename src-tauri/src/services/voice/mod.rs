//! Local-first voice pipeline (Session 7): device I/O, VAD, STT/TTS model adapters and the
//! per-session actor that drives `VoiceEvent`s.
//!
//! Design constraints:
//! - no cloud dependency and no Python runtime; engines are in-process Rust ONNX adapters
//!   ([`ParakeetStt`] / [`ChatterboxTts`]) behind [`SttBackend`] / [`TtsBackend`], running on the
//!   DirectML GPU execution provider (Windows) with DirectML required (registration failures are typed errors; ORT may still place a few control/pre-post nodes on its default CPU EP);
//! - model locations come from `VoicePrefs` and `AppSettings::modelRoot` (read-only catalog);
//!   no machine-specific paths are compiled in and no CLI engine overrides are read;
//! - capture/playback are real cpal streams ([`devices`]) and a single inference permit
//!   serializes STT/TTS jobs so voice jobs do not stack on each other (the Ollama VRAM lease
//!   remains follow-up work);
//! - `AudioLevel` always carries 24 normalized values; transcript deltas carry the full current
//!   partial (replace, never append); audio chunks are ephemeral and never written to disk by
//!   the session (TTS audio goes out over `Channel<VoiceEvent>` + cpal playback only).

pub mod barge_in;
pub mod devices;
pub mod ort_env;
pub mod stt;
pub mod tts;

use std::collections::VecDeque;
#[cfg(test)]
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use dashmap::DashMap;
use tokio::sync::{Semaphore, mpsc};
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use crate::models::{VoiceError, VoiceEvent, VoiceMode, VoicePrefs, VoiceSessionRequest};
use crate::services::voice::barge_in::{BargeEvent, BargeInDetector};
use crate::services::voice::devices::{CaptureHandle, CaptureMessage, PcmPlayer};
use crate::services::voice::stt::{ParakeetStt, SttBackend, VadSegmenter, VadUpdate, rms};
use crate::services::voice::tts::{ChatterboxTts, TtsBackend};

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

    /// Persisted voice preferences with no session request (used by launch model warm-up).
    /// Numeric values are sanitized the same way as [`Self::from_parts`].
    pub fn from_prefs(prefs: &VoicePrefs, model_root: Option<PathBuf>) -> Self {
        let sanitize_gain = |value: f32| {
            if value.is_finite() {
                value.clamp(0.0, MIC_GAIN_MAX)
            } else {
                1.0
            }
        };
        let sanitize_sens = |value: f32| {
            if value.is_finite() {
                value.clamp(0.0, 1.0)
            } else {
                0.5
            }
        };
        Self {
            stt_engine: prefs.stt_engine.clone(),
            stt_model: non_empty(prefs.stt_model.as_ref()),
            tts_engine: prefs.tts_engine.clone(),
            voice_id: non_empty(prefs.voice_id.as_ref()),
            input_device_id: non_empty(prefs.input_device_id.as_ref()),
            output_device_id: non_empty(prefs.output_device_id.as_ref()),
            mic_gain: sanitize_gain(prefs.mic_gain),
            vad_enabled: prefs.vad_enabled,
            vad_sensitivity: sanitize_sens(prefs.vad_sensitivity),
            auto_speak: prefs.auto_speak,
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

/// Resolve the local model root: saved `modelRoot` first, then `SLATE_MODEL_ROOT`.
pub fn resolve_model_root(configured: &str) -> Option<PathBuf> {
    resolve_model_root_with(configured, env_non_empty("SLATE_MODEL_ROOT").as_deref())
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
#[cfg(test)]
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

    /// Take the unfinished audio for final recognition (push-to-talk release, muting/dictation
    /// stop) and reset the pipeline (CODE-10). Returns `None` when nothing was recorded.
    pub fn take_pending(&mut self) -> Option<Vec<f32>> {
        let audio = if self.vad_enabled {
            if self.vad.is_speaking() {
                self.vad.current_audio().to_vec()
            } else {
                Vec::new()
            }
        } else {
            self.fixed.clone()
        };
        self.reset();
        (!audio.is_empty()).then_some(audio)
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
    /// Release cached engines (called when the last voice session stops or a chat turn needs
    /// their VRAM). Implementations may keep a cache and drop it here.
    fn evict(&self) {}
}

/// Default local-only provider: Parakeet Ultra ONNX STT + Chatterbox Nano ONNX TTS on DirectML.
/// Loaded engines are cached per model folder so the 4-graph TTS model is not reloaded for
/// every reply.
pub struct LocalEngineProvider {
    stt: Mutex<Option<(PathBuf, Arc<dyn SttBackend>)>>,
    tts: Mutex<Option<(PathBuf, Arc<dyn TtsBackend>)>>,
}

impl Default for LocalEngineProvider {
    fn default() -> Self {
        Self::new()
    }
}

impl LocalEngineProvider {
    pub fn new() -> Self {
        Self {
            stt: Mutex::new(None),
            tts: Mutex::new(None),
        }
    }

    /// Number of cached engine handles (0 = both STT and TTS released).
    pub fn live_engines(&self) -> usize {
        let stt = self.stt.lock().unwrap_or_else(|p| p.into_inner()).is_some();
        let tts = self.tts.lock().unwrap_or_else(|p| p.into_inner()).is_some();
        usize::from(stt) + usize::from(tts)
    }
}

impl VoiceEngineProvider for LocalEngineProvider {
    fn stt(&self, config: &VoiceConfig) -> Result<Arc<dyn SttBackend>, AppError> {
        stt::validate_engine(&config.stt_engine)?;
        let dir = stt::resolve_parakeet_model_dir(config)?;
        let mut cache = self.stt.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((cached_dir, backend)) = cache.as_ref()
            && cached_dir == &dir
        {
            return Ok(backend.clone());
        }
        let backend: Arc<dyn SttBackend> = Arc::new(ParakeetStt::load(dir.clone())?);
        *cache = Some((dir, backend.clone()));
        Ok(backend)
    }

    fn tts(&self, config: &VoiceConfig) -> Result<Arc<dyn TtsBackend>, AppError> {
        tts::validate_engine(&config.tts_engine)?;
        let dir = tts::resolve_chatterbox_model_dir(config)?;
        let mut cache = self.tts.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((cached_dir, backend)) = cache.as_ref()
            && cached_dir == &dir
        {
            return Ok(backend.clone());
        }
        let backend: Arc<dyn TtsBackend> = Arc::new(ChatterboxTts::resolve(config)?);
        *cache = Some((dir, backend.clone()));
        Ok(backend)
    }

    fn evict(&self) {
        *self.stt.lock().unwrap_or_else(|p| p.into_inner()) = None;
        *self.tts.lock().unwrap_or_else(|p| p.into_inner()) = None;
    }
}

/// Result of preloading the local voice engines at launch.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct VoiceWarmup {
    /// Engines that loaded: `"stt"` and/or `"tts"`.
    pub warmed: Vec<String>,
    /// Human-readable failures; launch logs them and keeps going.
    pub errors: Vec<String>,
}

fn warm_engines(provider: &Arc<dyn VoiceEngineProvider>, config: &VoiceConfig) -> VoiceWarmup {
    let mut out = VoiceWarmup::default();
    match provider.stt(config) {
        Ok(_) => out.warmed.push("stt".into()),
        Err(err) => out.errors.push(format!("STT: {}", err.message())),
    }
    // TTS is only needed for spoken replies; dictation-only users skip the four-graph load.
    if config.auto_speak {
        match provider.tts(config).and_then(|tts| tts.warm()) {
            Ok(()) => out.warmed.push("tts".into()),
            Err(err) => out.errors.push(format!("TTS: {}", err.message())),
        }
    }
    out
}

enum SessionCommand {
    Speak {
        text: String,
        voice_id: Option<String>,
    },
    Cancel,
    SetMode(VoiceMode),
    /// Flush the unfinished phrase, wait for its transcript, then end the session (CODE-10).
    Finish {
        ack: tokio::sync::oneshot::Sender<()>,
    },
}

struct SpeakState {
    generation: u64,
    cancel: CancellationToken,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SttKind {
    Partial,
    Final,
}

enum InternalEvent {
    SpeakDone {
        generation: u64,
        result: Result<(), AppError>,
    },
    Transcript {
        epoch: u64,
        kind: SttKind,
        result: Result<String, AppError>,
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
    fn stop_capture(&self) {
        if let Some(capture) = self
            .capture
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .take()
        {
            capture.stop();
        }
    }

    async fn join_actor(&self) {
        let handle = self.actor.lock().unwrap_or_else(|p| p.into_inner()).take();
        if let Some(handle) = handle {
            let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
        }
    }

    async fn shutdown(&self) {
        self.cancel.cancel();
        self.stop_capture();
        if let Some(player) = &self.player {
            player.clear();
        }
        self.join_actor().await;
    }

    /// Stop capture, let the actor flush the last phrase to a `TranscriptFinal` event, and only
    /// then cancel and clear playback (CODE-10).
    async fn finish_and_shutdown(&self) {
        self.stop_capture();
        let (ack_tx, ack_rx) = tokio::sync::oneshot::channel();
        let sent = self
            .command_tx
            .send(SessionCommand::Finish { ack: ack_tx })
            .await
            .is_ok();
        if sent {
            let _ = tokio::time::timeout(Duration::from_secs(10), ack_rx).await;
        }
        self.cancel.cancel();
        if let Some(player) = &self.player {
            player.clear();
        }
        self.join_actor().await;
    }
}

/// Owns all live voice sessions for the app. One inference permit serializes local voice model
/// work so STT/TTS jobs do not stack on top of each other (or Ollama) simultaneously.
pub struct VoiceService {
    sessions: DashMap<String, Arc<VoiceSession>>,
    inference_gate: Arc<Semaphore>,
    provider: Arc<dyn VoiceEngineProvider>,
    /// Shared with the chat bridge so TTS synthesis and local LLM turns do not overlap on the GPU.
    llm_gate: Option<Arc<Semaphore>>,
    /// Voice sessions whose engines/devices are still loading; blocks idle eviction races.
    loading: AtomicUsize,
}

impl Default for VoiceService {
    fn default() -> Self {
        Self::new()
    }
}

impl VoiceService {
    pub fn new() -> Self {
        Self::with_provider(Arc::new(LocalEngineProvider::new()))
    }

    pub fn with_provider(provider: Arc<dyn VoiceEngineProvider>) -> Self {
        Self {
            sessions: DashMap::new(),
            inference_gate: Arc::new(Semaphore::new(1)),
            provider,
            llm_gate: None,
            loading: AtomicUsize::new(0),
        }
    }

    /// Voice service sharing the app's local-inference permit with chat/agent turns.
    pub fn with_llm_gate(llm_gate: Arc<Semaphore>) -> Self {
        Self {
            sessions: DashMap::new(),
            inference_gate: Arc::new(Semaphore::new(1)),
            provider: Arc::new(LocalEngineProvider::new()),
            llm_gate: Some(llm_gate),
            loading: AtomicUsize::new(0),
        }
    }

    /// Preload the saved local STT and TTS engines during launch without opening audio devices
    /// or a voice session. Both engines are attempted independently: a missing model or a GPU
    /// failure in one is reported in `errors` without hiding the other's success.
    pub async fn warm(&self, config: VoiceConfig) -> VoiceWarmup {
        let provider = self.provider.clone();
        let llm_gate = self.llm_gate.clone();
        let voice_gate = self.inference_gate.clone();
        let permit_llm = match llm_gate {
            Some(gate) => gate.acquire_owned().await.ok(),
            None => None,
        };
        let permit_voice = voice_gate.acquire_owned().await.ok();
        let joined = tokio::task::spawn_blocking(move || {
            let _llm = permit_llm;
            let _voice = permit_voice;
            warm_engines(&provider, &config)
        })
        .await;
        joined.unwrap_or_else(|err| VoiceWarmup {
            warmed: Vec::new(),
            errors: vec![format!("voice warm-up task failed: {err}")],
        })
    }

    /// Validate the local engines, start cpal capture, and spawn the session actor. Returns the
    /// session id; events flow on `sink` until `stop`.
    pub fn start(&self, config: VoiceConfig, sink: EventSink) -> Result<String, AppError> {
        self.loading.fetch_add(1, Ordering::SeqCst);
        let result = self.start_inner(config, sink);
        self.loading.fetch_sub(1, Ordering::SeqCst);
        result
    }

    fn start_inner(&self, config: VoiceConfig, sink: EventSink) -> Result<String, AppError> {
        // Validate engine names before touching the runtime/audio stack (no cloud escape hatch).
        let stt_backend = resolve_engines(&self.provider, &config)?;
        let handle = tokio::runtime::Handle::try_current()
            .map_err(|_| AppError::Internal("voice start requires the async runtime".into()))?;
        // TTS graphs load lazily on first speak; warm them in the background as soon as a
        // speaking session starts so the first reply does not wait for all four graphs. The
        // warm-up shares the inference permits so it never competes with a live STT pass or a
        // local chat turn.
        if config.auto_speak {
            let warm_config = config.clone();
            let warm_provider = self.provider.clone();
            let warm_gate = self.inference_gate.clone();
            let warm_llm = self.llm_gate.clone();
            handle.spawn(async move {
                let _llm = match warm_llm {
                    Some(gate) => gate.acquire_owned().await.ok(),
                    None => None,
                };
                let Ok(_voice) = warm_gate.acquire_owned().await else {
                    return;
                };
                match tokio::task::spawn_blocking(move || {
                    match warm_provider.tts(&warm_config).and_then(|tts| tts.warm()) {
                        Ok(()) => log::info!("voice: speech model ready"),
                        Err(e) => log::warn!("voice: speech model preload failed: {e}"),
                    }
                })
                .await
                {
                    Ok(()) => {}
                    Err(e) => log::warn!("voice: speech model preload task failed: {e}"),
                }
            });
        }

        let (frame_tx, frame_rx) = mpsc::channel::<CaptureMessage>(256);
        let capture =
            devices::start_capture(config.input_device_id.as_deref(), config.mic_gain, frame_tx)?;
        // Playback is best-effort: if no output device exists the streamed `SpeechAudioChunk`s
        // still reach the stage, and a notice explains why replies cannot be heard (CODE-40).
        let notice_sink = sink.clone();
        let on_output_error = move |message: String| {
            notice_sink(VoiceEvent::Notice(format!(
                "Replies cannot be played: {message}"
            )));
        };
        let player =
            match devices::PcmPlayer::start(config.output_device_id.as_deref(), on_output_error) {
                Ok(player) => Some(Arc::new(player)),
                Err(e) => {
                    log::warn!("voice playback unavailable ({e}); streamed chunks still emitted");
                    sink(VoiceEvent::Notice(format!(
                        "Replies cannot be played: {}",
                        e.message()
                    )));
                    None
                }
            };

        let session_id = uuid::Uuid::new_v4().to_string();
        let cancel = CancellationToken::new();
        let (command_tx, command_rx) = mpsc::channel::<SessionCommand>(16);
        let initial_mode = config.initial_mode();
        let provider = self.provider.clone();
        let gate = self.inference_gate.clone();
        let llm_gate = self.llm_gate.clone();
        let actor_sink = sink.clone();
        let actor_cancel = cancel.clone();
        let actor_player = player.clone();
        let actor_config = config.clone();
        let actor_stt = stt_backend;
        let actor_capture_stop = capture.stop_flag();
        let actor_handle = handle.spawn(async move {
            run_session_actor(
                actor_config,
                initial_mode,
                actor_stt,
                provider,
                gate,
                llm_gate,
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
        self.stop_with(session_id, false).await
    }

    /// Stop and forget a session. With `finish`, the unfinished phrase is transcribed and its
    /// `TranscriptFinal` is emitted before the session ends (CODE-10). Cached engines stay warm
    /// for the next session; the service releases them before a local chat turn needs the VRAM.
    pub async fn stop_with(&self, session_id: &str, finish: bool) -> Result<(), AppError> {
        self.stop_with_policy(session_id, finish, true).await
    }

    /// Stop with an explicit idle-eviction policy (the Keep loaded memory profile keeps the
    /// cached STT/TTS engines alive after the last session ends).
    pub async fn stop_with_policy(
        &self,
        session_id: &str,
        finish: bool,
        evict_when_empty: bool,
    ) -> Result<(), AppError> {
        let Some((_, session)) = self.sessions.remove(session_id) else {
            return Ok(());
        };
        if finish {
            session.finish_and_shutdown().await;
        } else {
            session.shutdown().await;
        }
        // Last session ended: release cached STT/TTS engines so Parakeet/Chatterbox do not
        // stay loaded in VRAM alongside Ollama while idle.
        if evict_when_empty && self.sessions.is_empty() && self.loading.load(Ordering::SeqCst) == 0
        {
            self.provider.evict();
        }
        Ok(())
    }

    /// Barge-in / cancel the current TTS playback and partial VAD segment.
    pub async fn cancel(&self, session_id: &str) -> Result<(), AppError> {
        let session = self.session(session_id)?;
        // The actor cancels the speech job first and clears playback afterwards (CODE-33).
        session
            .command_tx
            .send(SessionCommand::Cancel)
            .await
            .map_err(|_| AppError::Config(format!("voice session `{session_id}` has ended")))?;
        Ok(())
    }

    /// Update microphone gain on a live session; the capture callback reads it on the next
    /// buffer (CODE-42).
    pub async fn set_gain(&self, session_id: &str, gain: f32) -> Result<(), AppError> {
        let session = self.session(session_id)?;
        let capture = session.capture.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(capture) = capture.as_ref() {
            capture.set_gain(gain);
        }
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

    /// Drop cached voice engines when no session is using them (called before a chat turn so
    /// Ollama can use the VRAM). Returns whether an eviction was requested.
    pub fn evict_idle_engines(&self) -> bool {
        if self.sessions.is_empty() && self.loading.load(Ordering::SeqCst) == 0 {
            self.provider.evict();
            true
        } else {
            false
        }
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

fn error_event(err: AppError, fatal: bool) -> VoiceEvent {
    VoiceEvent::Error(VoiceError::new(err.view(), fatal))
}

/// Validate engine names and resolve the recognition model. The speech model is only required
/// when replies will be spoken: dictation starts with only the STT model installed (CODE-38).
fn resolve_engines(
    provider: &Arc<dyn VoiceEngineProvider>,
    config: &VoiceConfig,
) -> Result<Arc<dyn SttBackend>, AppError> {
    // Engine names are rejected before touching any audio device (no cloud escape hatch).
    stt::validate_engine(&config.stt_engine)?;
    tts::validate_engine(&config.tts_engine)?;
    let stt_backend = provider.stt(config)?;
    if config.auto_speak {
        // Fail fast with an actionable Config error when spoken replies are expected; TTS graphs
        // still load lazily on first speak and stay cached.
        let _tts_backend = provider.tts(config)?;
    }
    Ok(stt_backend)
}

/// Time after playback stops during which recognition stays suppressed so speaker echo cannot
/// become a new user message (CODE-11).
const ECHO_GRACE: Duration = Duration::from_millis(300);
/// Upper bound on waiting for flushed phrases when a session is stopped with `finish`.
const FINISH_STT_TIMEOUT: Duration = Duration::from_secs(8);
/// 100 ms of 24 kHz audio: one playback/emit slice inside a synthesized sentence.
const PLAYBACK_FRAME_SAMPLES: usize = 2_400;

/// Run one transcription as its own task, acquiring the shared inference permit there, and send
/// the result back to the session actor (CODE-33).
fn spawn_stt_task(
    epoch: u64,
    kind: SttKind,
    audio: Vec<f32>,
    stt: Arc<dyn SttBackend>,
    gate: Arc<Semaphore>,
    cancel: CancellationToken,
    internal_tx: mpsc::Sender<InternalEvent>,
) {
    tokio::spawn(async move {
        let permit = tokio::select! {
            _ = cancel.cancelled() => return,
            permit = gate.acquire_owned() => match permit {
                Ok(permit) => permit,
                Err(_) => return,
            },
        };
        let task_cancel = cancel.clone();
        let result = tokio::select! {
            _ = cancel.cancelled() => return,
            joined = tokio::task::spawn_blocking(move || {
                let _permit = permit;
                stt.transcribe_cancellable(&audio, &task_cancel)
            }) => match joined {
                Ok(result) => result,
                Err(err) => Err(AppError::Internal(format!("STT task failed: {err}"))),
            },
        };
        let _ = internal_tx
            .send(InternalEvent::Transcript {
                epoch,
                kind,
                result,
            })
            .await;
    });
}

/// Serializes phrase recognition: one task in flight, finals queued in order, partials skipped
/// while the engine is busy so controls and speech are never blocked behind a slow phrase.
struct SttRunner {
    stt: Arc<dyn SttBackend>,
    gate: Arc<Semaphore>,
    cancel: CancellationToken,
    internal_tx: mpsc::Sender<InternalEvent>,
    pending: VecDeque<(SttKind, Vec<f32>)>,
    in_flight: usize,
    epoch: u64,
}

impl SttRunner {
    fn new(
        stt: Arc<dyn SttBackend>,
        gate: Arc<Semaphore>,
        cancel: CancellationToken,
        internal_tx: mpsc::Sender<InternalEvent>,
    ) -> Self {
        Self {
            stt,
            gate,
            cancel,
            internal_tx,
            pending: VecDeque::new(),
            in_flight: 0,
            epoch: 0,
        }
    }

    fn is_idle(&self) -> bool {
        self.in_flight == 0 && self.pending.is_empty()
    }

    fn push_final(&mut self, audio: Vec<f32>) {
        self.pending.push_back((SttKind::Final, audio));
        self.pump();
    }

    fn try_partial(&mut self, audio: Vec<f32>) {
        // Skip a partial pass when a phrase is already running or speech holds the engine.
        if self.in_flight > 0 || !self.pending.is_empty() || self.gate.available_permits() == 0 {
            return;
        }
        self.pending.push_back((SttKind::Partial, audio));
        self.pump();
    }

    fn pump(&mut self) {
        if self.in_flight > 0 {
            return;
        }
        let Some((kind, audio)) = self.pending.pop_front() else {
            return;
        };
        self.in_flight += 1;
        spawn_stt_task(
            self.epoch,
            kind,
            audio,
            self.stt.clone(),
            self.gate.clone(),
            self.cancel.clone(),
            self.internal_tx.clone(),
        );
    }

    /// Discard queued phrases and ignore in-flight results (Interrupt / cancel).
    fn discard(&mut self) {
        self.epoch = self.epoch.wrapping_add(1);
        self.pending.clear();
    }

    /// Handle a finished transcription. Returns true when the phrase was confirmed (not stale).
    /// `allow_emit` is false while Slate is speaking or inside the echo grace window so an
    /// in-flight phrase cannot surface as a new user turn mid-reply.
    fn on_result(
        &mut self,
        epoch: u64,
        kind: SttKind,
        result: Result<String, AppError>,
        sink: &EventSink,
        allow_emit: bool,
    ) -> bool {
        self.in_flight = self.in_flight.saturating_sub(1);
        let current = epoch == self.epoch;
        if current {
            match result {
                Ok(text) => {
                    let text = text.trim();
                    if allow_emit && !text.is_empty() {
                        match kind {
                            SttKind::Partial => {
                                sink(VoiceEvent::TranscriptionDelta(text.to_string()))
                            }
                            SttKind::Final => sink(VoiceEvent::TranscriptFinal(text.to_string())),
                        }
                    }
                }
                Err(err) => {
                    let cancelled = matches!(err, AppError::StreamAborted(_));
                    if !cancelled && allow_emit {
                        if kind == SttKind::Final {
                            // One failed phrase never ends the session (CODE-39).
                            sink(error_event(err, false));
                        } else {
                            log::warn!("partial transcription failed: {err}");
                        }
                    }
                }
            }
        }
        self.pump();
        current
    }
}

/// Feed capture frames still waiting in the queue into the pipeline and return every piece of
/// audio ready for final recognition, including the unfinished segment (CODE-10).
fn flush_pending_audio(
    pipeline: &mut VoicePipeline,
    frame_rx: &mut mpsc::Receiver<CaptureMessage>,
    sink: &EventSink,
) -> Vec<Vec<f32>> {
    let mut finals = Vec::new();
    while let Ok(message) = frame_rx.try_recv() {
        match message {
            CaptureMessage::Frame(frame) => {
                for signal in pipeline.push_frame(&frame, false) {
                    if let PipelineSignal::Final(audio) = signal {
                        finals.push(audio);
                    }
                }
            }
            CaptureMessage::Error(err) => {
                sink(error_event(AppError::Config(err), true));
            }
        }
    }
    if let Some(audio) = pipeline.take_pending() {
        finals.push(audio);
    }
    finals
}

#[allow(clippy::too_many_arguments)]
async fn run_session_actor(
    config: VoiceConfig,
    initial_mode: VoiceMode,
    stt: Arc<dyn SttBackend>,
    provider: Arc<dyn VoiceEngineProvider>,
    gate: Arc<Semaphore>,
    llm_gate: Option<Arc<Semaphore>>,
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
    // Bumped on every Speak/Cancel/Finish: a superseded TTS job checks this before emitting any
    // audio chunk or pushing to the player, so late output can never return after an interrupt.
    let speak_active = Arc::new(AtomicU64::new(0));
    let (internal_tx, mut internal_rx) = mpsc::channel::<InternalEvent>(16);
    let mut stt_runner = SttRunner::new(stt, gate.clone(), cancel.clone(), internal_tx.clone());
    // Echo guard (CODE-11): recognition is dropped while a reply is generated/played and for a
    // short grace period after the playback queue drains.
    let mut echo_until: Option<tokio::time::Instant> = None;
    let mut playback_was_active = false;
    let mut barge_detector =
        BargeInDetector::new(VadSegmenter::new(config.vad_sensitivity).threshold());
    let mut probe_buffer: Vec<Vec<f32>> = Vec::new();

    // Stops the current spoken reply (if any), clears playback, tells the frontend to stop the
    // owner's chat run, then feeds the captured speech onset into the normal VAD/STT pipeline so
    // the user's new request is not lost.
    macro_rules! commit_barge_in {
        ($audio:expr) => {{
            let audio_frames: Vec<Vec<f32>> = $audio;
            let mut had_speech = false;
            speak_active.fetch_add(1, Ordering::SeqCst);
            if let Some(previous) = speak_state.take() {
                previous.cancel.cancel();
                had_speech = true;
            }
            if let Some(player) = &player {
                player.clear();
            }
            stt_runner.discard();
            pipeline.reset();
            echo_until = None;
            playback_was_active = false;
            probe_buffer.clear();
            let _ = had_speech;
            sink(VoiceEvent::BargeIn);
            emit_state(
                &sink,
                &mut current_state,
                if mode == VoiceMode::Muted {
                    "idle"
                } else {
                    "listening"
                },
            );
            for frame in audio_frames {
                let signals = pipeline.push_frame(&frame, false);
                for signal in signals {
                    match signal {
                        PipelineSignal::AudioLevel(levels) => sink(VoiceEvent::AudioLevel(levels)),
                        PipelineSignal::SpeechStarted => {}
                        PipelineSignal::Partial(audio) => stt_runner.try_partial(audio),
                        PipelineSignal::Final(audio) => {
                            emit_state(&sink, &mut current_state, "thinking");
                            stt_runner.push_final(audio);
                        }
                    }
                }
            }
        }};
    }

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
                        // Do not keep listening while the reply is generated and spoken.
                        stt_runner.discard();
                        pipeline.reset();
                        echo_until = None;
                        playback_was_active = true;
                        barge_detector.reset();
                        probe_buffer.clear();
                        generation = generation.wrapping_add(1);
                        speak_active.store(generation, Ordering::SeqCst);
                        let speak_cancel = CancellationToken::new();
                        emit_state(&sink, &mut current_state, "talking");
                        let job_config = config.clone();
                        let job_provider = provider.clone();
                        let job_gate = gate.clone();
                        let job_llm_gate = llm_gate.clone();
                        let job_sink = sink.clone();
                        let job_player = player.clone();
                        let job_cancel = speak_cancel.clone();
                        let job_active = speak_active.clone();
                        let done_tx = internal_tx.clone();
                        let job_generation = generation;
                        tokio::spawn(async move {
                            let result = run_tts_job(
                                job_config,
                                voice_id,
                                job_provider,
                                job_gate,
                                job_llm_gate,
                                job_sink,
                                job_player,
                                job_cancel,
                                job_active,
                                job_generation,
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
                        // Cancel the speech job first, invalidate its output generation, then
                        // clear the playback queue (CODE-33).
                        speak_active.fetch_add(1, Ordering::SeqCst);
                        if let Some(previous) = speak_state.take() {
                            previous.cancel.cancel();
                        }
                        if let Some(player) = &player {
                            player.clear();
                        }
                        stt_runner.discard();
                        pipeline.reset();
                        echo_until = None;
                        playback_was_active = false;
                        barge_detector.reset();
                        probe_buffer.clear();
                        emit_state(
                            &sink,
                            &mut current_state,
                            if mode == VoiceMode::Muted { "idle" } else { "listening" },
                        );
                    }
                    SessionCommand::SetMode(next_mode) => {
                        if next_mode != mode {
                            let was_push_to_talk = mode == VoiceMode::PushToTalk;
                            if let Some(player) = &player
                                && player.is_paused()
                            {
                                player.resume();
                            }
                            barge_detector.reset();
                            probe_buffer.clear();
                            mode = next_mode;
                            if was_push_to_talk && next_mode == VoiceMode::Muted {
                                // Releasing push-to-talk finalizes the unfinished phrase instead of
                                // discarding it; muting hands-free still discards (CODE-10).
                                for audio in flush_pending_audio(&mut pipeline, &mut frame_rx, &sink) {
                                    stt_runner.push_final(audio);
                                }
                            } else {
                                pipeline.reset();
                            }
                        }
                        emit_state(
                            &sink,
                            &mut current_state,
                            if mode == VoiceMode::Muted { "idle" } else { "listening" },
                        );
                    }
                    SessionCommand::Finish { ack } => {
                        speak_active.fetch_add(1, Ordering::SeqCst);
                        if let Some(previous) = speak_state.take() {
                            previous.cancel.cancel();
                        }
                        if let Some(player) = &player {
                            player.clear();
                        }
                        barge_detector.reset();
                        probe_buffer.clear();
                        capture_stop.store(true, Ordering::SeqCst);
                        for audio in flush_pending_audio(&mut pipeline, &mut frame_rx, &sink) {
                            stt_runner.push_final(audio);
                        }
                        if !stt_runner.is_idle() && mode != VoiceMode::Muted {
                            emit_state(&sink, &mut current_state, "thinking");
                        }
                        // Wait for the flushed phrase(s) to reach the sink before ending.
                        let deadline = tokio::time::Instant::now() + FINISH_STT_TIMEOUT;
                        while !stt_runner.is_idle() {
                            tokio::select! {
                                _ = cancel.cancelled() => break,
                                _ = tokio::time::sleep_until(deadline) => break,
                                event = internal_rx.recv() => {
                                    match event {
                                        Some(InternalEvent::Transcript { epoch, kind, result }) => {
                                            stt_runner.on_result(epoch, kind, result, &sink, true);
                                        }
                                        Some(InternalEvent::SpeakDone { .. }) => {}
                                        None => break,
                                    }
                                }
                            }
                        }
                        let _ = ack.send(());
                        break 'session;
                    }
                }
            }
            message = frame_rx.recv() => {
                let Some(message) = message else {
                    if !cancel.is_cancelled() {
                        // Lost microphone is fatal: the session cannot continue (CODE-39).
                        sink(error_event(
                            AppError::Io("microphone capture ended unexpectedly".into()),
                            true,
                        ));
                    }
                    break;
                };
                match message {
                    CaptureMessage::Error(err) => {
                        sink(error_event(AppError::Config(err), true));
                        break;
                    }
                    CaptureMessage::Frame(frame) => {
                        let now = tokio::time::Instant::now();
                        let was_active = playback_was_active;
                        let player_busy = player.as_ref().is_some_and(|p| !p.is_empty());
                        let playback_active = speak_state.is_some() || player_busy;
                        if was_active && !playback_active && echo_until.is_none() {
                            echo_until = Some(now + ECHO_GRACE);
                        }
                        playback_was_active = playback_active;
                        if echo_until.is_some_and(|until| now >= until) {
                            echo_until = None;
                        }
                        // The speaker queue can outlive SpeekDone: don't advertise listening while
                        // playback is still audible; the capture loop flips state once it drains.
                        if was_active
                            && !playback_active
                            && current_state == Some("talking")
                            && speak_state.is_none()
                        {
                            emit_state(
                                &sink,
                                &mut current_state,
                                if mode == VoiceMode::Muted { "idle" } else { "listening" },
                            );
                        }
                        if mode == VoiceMode::Muted {
                            for signal in pipeline.push_frame(&frame, true) {
                                if let PipelineSignal::AudioLevel(levels) = signal {
                                    sink(VoiceEvent::AudioLevel(levels));
                                }
                            }
                        } else {
                            let mut barge_handled = false;
                            if mode == VoiceMode::HandsFree {
                                if barge_detector.is_probing() {
                                    sink(VoiceEvent::AudioLevel(compute_audio_level(&frame)));
                                    probe_buffer.push(frame.clone());
                                    match barge_detector.on_frame(&frame, true) {
                                        BargeEvent::ProbeContinue => {}
                                        BargeEvent::ProbeFalseAlarm => {
                                            if let Some(player) = &player {
                                                player.resume();
                                            }
                                            probe_buffer.clear();
                                        }
                                        BargeEvent::ProbeConfirmed => {
                                            let audio = std::mem::take(&mut probe_buffer);
                                            commit_barge_in!(audio);
                                        }
                                        _ => {}
                                    }
                                    barge_handled = true;
                                } else {
                                    let echo_risk =
                                        player.is_some() && (player_busy || echo_until.is_some());
                                    match barge_detector.on_frame(&frame, echo_risk) {
                                        BargeEvent::ProbeStart { audio } => {
                                            if let Some(player) = &player {
                                                player.pause();
                                            }
                                            probe_buffer = audio;
                                            sink(VoiceEvent::AudioLevel(compute_audio_level(&frame)));
                                            barge_handled = true;
                                        }
                                        BargeEvent::Confirmed { audio } => {
                                            if playback_active || echo_until.is_some() {
                                                commit_barge_in!(audio);
                                                sink(VoiceEvent::AudioLevel(compute_audio_level(&frame)));
                                                barge_handled = true;
                                            } else {
                                                // Listening normally: notify the frontend so an active
                                                // LLM reply for the owner can be stopped; this frame
                                                // still flows through the normal VAD/STT pipeline.
                                                sink(VoiceEvent::BargeIn);
                                            }
                                        }
                                        _ => {}
                                    }
                                }
                            }
                            if barge_handled {
                                // Probe/cancel handled this frame; levels already emitted.
                            } else if playback_active || echo_until.is_some() {
                                // Keep the level meter alive but do not recognize Slate's own voice (CODE-11).
                                sink(VoiceEvent::AudioLevel(compute_audio_level(&frame)));
                            } else {
                                let signals = pipeline.push_frame(&frame, false);
                                for signal in signals {
                                    match signal {
                                        PipelineSignal::AudioLevel(levels) => {
                                            sink(VoiceEvent::AudioLevel(levels));
                                        }
                                        PipelineSignal::SpeechStarted => {
                                            if speak_state.is_none() {
                                                emit_state(&sink, &mut current_state, "listening");
                                            }
                                        }
                                        PipelineSignal::Partial(audio) => {
                                            stt_runner.try_partial(audio);
                                        }
                                        PipelineSignal::Final(audio) => {
                                            emit_state(&sink, &mut current_state, "thinking");
                                            stt_runner.push_final(audio);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            event = internal_rx.recv() => {
                let Some(event) = event else { break; };
                match event {
                    InternalEvent::Transcript { epoch, kind, result } => {
                        let current = epoch == stt_runner.epoch;
                        let allow_emit = speak_state.is_none() && echo_until.is_none();
                        stt_runner.on_result(epoch, kind, result, &sink, allow_emit);
                        if kind == SttKind::Final && current {
                            let next = if mode == VoiceMode::Muted {
                                "idle"
                            } else if !stt_runner.is_idle() {
                                "thinking"
                            } else if speak_state.is_some() {
                                "talking"
                            } else {
                                "listening"
                            };
                            emit_state(&sink, &mut current_state, next);
                        }
                    }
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
                                // A failed spoken reply is non-fatal (CODE-38 / CODE-39).
                                sink(error_event(err, false));
                            }
                        }
                        let player_busy = player.as_ref().is_some_and(|p| !p.is_empty());
                        if !player_busy {
                            echo_until = Some(tokio::time::Instant::now() + ECHO_GRACE);
                            playback_was_active = false;
                            emit_state(
                                &sink,
                                &mut current_state,
                                if mode == VoiceMode::Muted { "idle" } else { "listening" },
                            );
                        } else {
                            // Audio is still queued in the speaker; keep "talking" until it drains.
                            playback_was_active = true;
                        }
                    }
                }
            }
        }
    }

    capture_stop.store(true, Ordering::SeqCst);
    speak_active.fetch_add(1, Ordering::SeqCst);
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
    llm_gate: Option<Arc<Semaphore>>,
    sink: EventSink,
    player: Option<Arc<PcmPlayer>>,
    cancel: CancellationToken,
    active_generation: Arc<AtomicU64>,
    job_generation: u64,
    text: String,
) -> Result<(), AppError> {
    let config = config.with_voice(voice_id.as_deref());
    let sentences = tts::split_text_for_tts(&text);
    let mut emitter = tts::AudioChunkEmitter::new();
    let mut outcome: Result<(), AppError> = Ok(());
    let aborted = || AppError::StreamAborted("voice cancelled".into());
    let superseded = || active_generation.load(Ordering::SeqCst) != job_generation;
    let stop = |cancel: &CancellationToken| cancel.is_cancelled() || superseded();

    // Hold the shared local-inference permit for the whole utterance so a chat/agent turn
    // cannot preempt between chunks and leave gaps in speech; acquisition is cancellable.
    let _llm_permit = match llm_gate.as_ref() {
        Some(llm) => {
            let llm = llm.clone();
            match tokio::select! {
                _ = cancel.cancelled() => {
                    return Err(aborted());
                }
                permit = llm.acquire_owned() => permit,
            } {
                Ok(permit) => Some(permit),
                Err(_) => return Err(AppError::Internal("inference queue closed".into())),
            }
        }
        None => None,
    };

    'sentences: for sentence in sentences {
        if stop(&cancel) {
            outcome = Err(aborted());
            break;
        }
        // One voice permit per sentence: it is released between sentences and while waiting for
        // playback room, so recognition/control jobs are not blocked by a long reply (CODE-33).
        // The TTS language model itself runs on the CPU EP, keeping the GPU free for the decoder
        // and Ollama.
        let permit = tokio::select! {
            _ = cancel.cancelled() => {
                outcome = Err(aborted());
                break 'sentences;
            }
            permit = gate.clone().acquire_owned() => match permit {
                Ok(permit) => permit,
                Err(_) => {
                    outcome = Err(AppError::Internal("voice inference gate closed".into()));
                    break 'sentences;
                }
            },
        };
        if stop(&cancel) {
            outcome = Err(aborted());
            break 'sentences;
        }
        let synth_cancel = cancel.clone();
        let synth_provider = provider.clone();
        let synth_config = config.clone();
        let synthesis = tokio::task::spawn_blocking(move || -> Result<Vec<i16>, AppError> {
            let _permit = permit;
            if synth_cancel.is_cancelled() {
                return Err(AppError::StreamAborted("voice cancelled".into()));
            }
            let backend = synth_provider.tts(&synth_config)?;
            if synth_cancel.is_cancelled() {
                return Err(AppError::StreamAborted("voice cancelled".into()));
            }
            let mut pcm: Vec<i16> = Vec::new();
            backend.speak_prepared(&sentence, &synth_cancel, &mut |frame| {
                if synth_cancel.is_cancelled() {
                    return Err(AppError::StreamAborted("voice cancelled".into()));
                }
                pcm.extend_from_slice(frame);
                Ok(())
            })?;
            Ok(pcm)
        })
        .await;
        // The voice permit was dropped when the synthesis task finished.
        if stop(&cancel) {
            outcome = Err(aborted());
            break 'sentences;
        }
        let pcm = match synthesis {
            Ok(Ok(pcm)) => pcm,
            Ok(Err(err)) => {
                outcome = Err(err);
                break 'sentences;
            }
            Err(err) => {
                outcome = Err(AppError::Internal(format!("TTS worker failed: {err}")));
                break 'sentences;
            }
        };
        if pcm.is_empty() {
            continue;
        }
        // Push/emit in 100 ms slices: playback waits for room when the device queue is full
        // (never dropping samples) and checks cancel at every step (CODE-34).
        for frame in pcm.chunks(PLAYBACK_FRAME_SAMPLES) {
            if stop(&cancel) {
                outcome = Err(aborted());
                break 'sentences;
            }
            if let Some(player) = &player {
                let wait_player = player.clone();
                let wait_cancel = cancel.clone();
                let wait_frame = frame.to_vec();
                let pushed = tokio::task::spawn_blocking(move || {
                    wait_player.push_pcm16(&wait_frame, &wait_cancel)
                })
                .await;
                match pushed {
                    Ok(Ok(())) => {}
                    Ok(Err(err)) => {
                        outcome = Err(err);
                        break 'sentences;
                    }
                    Err(err) => {
                        outcome = Err(AppError::Internal(format!("playback worker failed: {err}")));
                        break 'sentences;
                    }
                }
            }
            if stop(&cancel) {
                // The actor processed Cancel/Speak while this slice was waiting for playback room.
                outcome = Err(aborted());
                break 'sentences;
            }
            emitter.push(frame, &mut |chunk| {
                sink(VoiceEvent::SpeechAudioChunk(chunk));
            });
        }
    }
    if !stop(&cancel) {
        // Close the frontend queue with an `is_last` chunk when the utterance ran to completion;
        // a cancelled utterance is terminated by the session `state` event instead.
        emitter.finish(&mut |chunk| {
            sink(VoiceEvent::SpeechAudioChunk(chunk));
        });
    }
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> VoiceSessionRequest {
        VoiceSessionRequest {
            stt_engine: "parakeet".into(),
            stt_model: None,
            tts_engine: "chatterbox".into(),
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
            stt_model: Some("parakeet-ultra".into()),
            voice_id: Some("chatterbox-nano-v2".into()),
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
        assert_eq!(cfg.stt_model.as_deref(), Some("parakeet-ultra"));
        assert_eq!(cfg.voice_id.as_deref(), Some("chatterbox-nano-v2"));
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
        assert_eq!(cfg2.stt_engine, "parakeet");
        assert_eq!(cfg2.tts_engine, "chatterbox");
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
    fn idle_engine_eviction_releases_provider_handles() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        struct Counting(AtomicUsize);
        impl VoiceEngineProvider for Counting {
            fn stt(&self, _config: &VoiceConfig) -> Result<Arc<dyn SttBackend>, AppError> {
                Err(AppError::Config("not used".into()))
            }
            fn tts(&self, _config: &VoiceConfig) -> Result<Arc<dyn TtsBackend>, AppError> {
                Err(AppError::Config("not used".into()))
            }
            fn evict(&self) {
                self.0.fetch_add(1, Ordering::SeqCst);
            }
        }
        let provider = Arc::new(Counting(AtomicUsize::new(0)));
        let service = VoiceService::with_provider(provider.clone());
        assert!(service.evict_idle_engines());
        assert_eq!(provider.0.load(Ordering::SeqCst), 1);
        // LocalEngineProvider exposes the same zero-handle state once evicted.
        let local = LocalEngineProvider::new();
        assert_eq!(local.live_engines(), 0);
        local.evict();
        assert_eq!(local.live_engines(), 0);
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
            Ok("hello from local parakeet".into())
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

    struct WarmFailSttProvider;

    impl VoiceEngineProvider for WarmFailSttProvider {
        fn stt(&self, _config: &VoiceConfig) -> Result<Arc<dyn SttBackend>, AppError> {
            Err(AppError::Config("missing STT model".into()))
        }

        fn tts(&self, _config: &VoiceConfig) -> Result<Arc<dyn TtsBackend>, AppError> {
            Ok(Arc::new(FakeTts))
        }
    }

    #[tokio::test]
    async fn warm_loads_both_engines_and_keeps_going_on_one_failure() {
        let cfg = VoiceConfig::from_prefs(
            &crate::models::VoicePrefs {
                mic_gain: f32::NAN,
                vad_sensitivity: 2.0,
                ..crate::models::VoicePrefs::default()
            },
            Some(PathBuf::from("/models")),
        );
        assert_eq!(cfg.mic_gain, 1.0);
        assert_eq!(cfg.vad_sensitivity, 1.0);

        let both = VoiceService::with_provider(Arc::new(FakeProvider));
        let out = both.warm(cfg.clone()).await;
        assert_eq!(out.warmed, vec!["stt", "tts"]);
        assert!(out.errors.is_empty());

        let partial = VoiceService::with_provider(Arc::new(WarmFailSttProvider));
        let out = partial.warm(cfg.clone()).await;
        assert_eq!(out.warmed, vec!["tts"]);
        assert_eq!(out.errors.len(), 1);
        assert!(out.errors[0].contains("STT"), "{:?}", out.errors);

        // Dictation-only preferences warm STT but skip the TTS graph load.
        let dictation = VoiceConfig {
            auto_speak: false,
            ..cfg
        };
        let out = both.warm(dictation).await;
        assert_eq!(out.warmed, vec!["stt"]);
        assert!(out.errors.is_empty());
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
            None,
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
        let provider = LocalEngineProvider::new();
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

    fn recording_sink() -> (Arc<Mutex<Vec<VoiceEvent>>>, EventSink) {
        let events: Arc<Mutex<Vec<VoiceEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink_events = events.clone();
        let sink: EventSink = Arc::new(move |event| {
            sink_events
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .push(event);
        });
        (events, sink)
    }

    async fn wait_until<F: Fn(&[VoiceEvent]) -> bool>(
        events: &Arc<Mutex<Vec<VoiceEvent>>>,
        pred: F,
    ) {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
        loop {
            {
                let guard = events.lock().unwrap_or_else(|p| p.into_inner());
                if pred(&guard) {
                    return;
                }
                if tokio::time::Instant::now() > deadline {
                    panic!("timed out waiting for voice events: {guard:?}");
                }
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    struct RecordingStt {
        calls: Arc<Mutex<Vec<usize>>>,
        fail: bool,
    }

    impl SttBackend for RecordingStt {
        fn transcribe(&self, pcm_16k: &[f32]) -> Result<String, AppError> {
            self.calls
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .push(pcm_16k.len());
            if self.fail {
                Err(AppError::Internal("recognition failed".into()))
            } else {
                Ok("hello from local parakeet".into())
            }
        }

        fn description(&self) -> String {
            "recording-stt".into()
        }
    }

    struct SlowStt;

    impl SttBackend for SlowStt {
        fn transcribe(&self, _pcm_16k: &[f32]) -> Result<String, AppError> {
            std::thread::sleep(Duration::from_millis(400));
            Ok("slow phrase".into())
        }

        fn description(&self) -> String {
            "slow-stt".into()
        }
    }

    struct SlowTts;

    impl TtsBackend for SlowTts {
        fn speak(
            &self,
            _text: &str,
            cancel: &CancellationToken,
            on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
        ) -> Result<(), AppError> {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            while std::time::Instant::now() < deadline {
                if cancel.is_cancelled() {
                    return Err(AppError::StreamAborted("voice cancelled".into()));
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            on_pcm24(&vec![100i16; 480])?;
            Ok(())
        }

        fn description(&self) -> String {
            "slow-tts".into()
        }
    }

    struct ProviderWith {
        stt: Arc<dyn SttBackend>,
        tts_error: Option<String>,
        tts: Option<Arc<dyn TtsBackend>>,
        tts_calls: Arc<Mutex<usize>>,
    }

    impl ProviderWith {
        fn new(stt: Arc<dyn SttBackend>) -> Self {
            Self {
                stt,
                tts_error: None,
                tts: Some(Arc::new(FakeTts)),
                tts_calls: Arc::new(Mutex::new(0)),
            }
        }
    }

    impl VoiceEngineProvider for ProviderWith {
        fn stt(&self, _config: &VoiceConfig) -> Result<Arc<dyn SttBackend>, AppError> {
            Ok(self.stt.clone())
        }

        fn tts(&self, _config: &VoiceConfig) -> Result<Arc<dyn TtsBackend>, AppError> {
            *self.tts_calls.lock().unwrap_or_else(|p| p.into_inner()) += 1;
            if let Some(message) = &self.tts_error {
                return Err(AppError::Config(message.clone()));
            }
            Ok(self
                .tts
                .clone()
                .unwrap_or_else(|| Arc::new(SlowTts) as Arc<dyn TtsBackend>))
        }
    }

    #[allow(clippy::type_complexity)]
    fn spawn_test_actor(
        stt: Arc<dyn SttBackend>,
        provider: Arc<dyn VoiceEngineProvider>,
        initial_mode: VoiceMode,
    ) -> (
        Arc<Mutex<Vec<VoiceEvent>>>,
        mpsc::Sender<CaptureMessage>,
        mpsc::Sender<SessionCommand>,
        CancellationToken,
        tokio::task::JoinHandle<()>,
    ) {
        let (events, sink) = recording_sink();
        let (frame_tx, frame_rx) = mpsc::channel::<CaptureMessage>(4096);
        let (command_tx, command_rx) = mpsc::channel::<SessionCommand>(16);
        let cancel = CancellationToken::new();
        let cfg = VoiceConfig {
            push_to_talk: initial_mode == VoiceMode::PushToTalk,
            ..VoiceConfig::default()
        };
        let handle = tokio::spawn(run_session_actor(
            cfg,
            initial_mode,
            stt,
            provider,
            Arc::new(Semaphore::new(1)),
            None,
            sink,
            None,
            Arc::new(AtomicBool::new(false)),
            frame_rx,
            command_rx,
            cancel.clone(),
        ));
        (events, frame_tx, command_tx, cancel, handle)
    }

    async fn send_frames(frame_tx: &mpsc::Sender<CaptureMessage>, voiced: usize, silent: usize) {
        let voiced_frame = voiced_frame();
        let silence = vec![0.0f32; FRAME_SAMPLES_16K];
        for _ in 0..voiced {
            frame_tx
                .send(CaptureMessage::Frame(voiced_frame.clone()))
                .await
                .unwrap();
        }
        for _ in 0..silent {
            frame_tx
                .send(CaptureMessage::Frame(silence.clone()))
                .await
                .unwrap();
        }
    }

    #[tokio::test]
    async fn push_to_talk_release_flushes_pending_speech() {
        let calls: Arc<Mutex<Vec<usize>>> = Arc::new(Mutex::new(Vec::new()));
        let stt: Arc<dyn SttBackend> = Arc::new(RecordingStt {
            calls: calls.clone(),
            fail: false,
        });
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith::new(stt.clone()));
        let (events, frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;

        command_tx
            .send(SessionCommand::SetMode(VoiceMode::PushToTalk))
            .await
            .unwrap();
        // Still "listening" (push-to-talk starts unmuted); give the actor a moment to apply it.
        tokio::time::sleep(Duration::from_millis(40)).await;

        // 4 s of continuous speech, then release the talk button (PushToTalk -> Muted).
        for _ in 0..133 {
            frame_tx
                .send(CaptureMessage::Frame(voiced_frame()))
                .await
                .unwrap();
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
        command_tx
            .send(SessionCommand::SetMode(VoiceMode::Muted))
            .await
            .unwrap();
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::TranscriptFinal(t) if t.contains("hello")))
        })
        .await;
        {
            let recorded = calls.lock().unwrap_or_else(|p| p.into_inner()).clone();
            assert!(
                recorded.iter().any(|&len| len >= 60_000),
                "release must flush the whole ~4 s phrase, got {recorded:?}"
            );
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            let count = guard
                .iter()
                .filter(|e| matches!(e, VoiceEvent::TranscriptFinal(_)))
                .count();
            assert!(count >= 1);
        }

        // Muting hands-free still discards the unfinished phrase.
        command_tx
            .send(SessionCommand::SetMode(VoiceMode::HandsFree))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        let before = events
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .filter(|e| matches!(e, VoiceEvent::TranscriptFinal(_)))
            .count();
        for _ in 0..40 {
            frame_tx
                .send(CaptureMessage::Frame(voiced_frame()))
                .await
                .unwrap();
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
        command_tx
            .send(SessionCommand::SetMode(VoiceMode::Muted))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(150)).await;
        let after = events
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .filter(|e| matches!(e, VoiceEvent::TranscriptFinal(_)))
            .count();
        assert_eq!(
            after, before,
            "hands-free mute must keep discarding unfinished speech"
        );

        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    #[tokio::test]
    async fn finish_flushes_pending_speech_before_the_session_ends() {
        let stt: Arc<dyn SttBackend> = Arc::new(FakeStt);
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith::new(stt.clone()));
        let (events, frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        for _ in 0..50 {
            frame_tx
                .send(CaptureMessage::Frame(voiced_frame()))
                .await
                .unwrap();
        }
        let (ack_tx, ack_rx) = tokio::sync::oneshot::channel();
        command_tx
            .send(SessionCommand::Finish { ack: ack_tx })
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(2), ack_rx)
            .await
            .expect("finish acknowledged in time")
            .unwrap();
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            let final_at = guard
                .iter()
                .position(|e| matches!(e, VoiceEvent::TranscriptFinal(_)))
                .expect("transcript must be emitted on finish");
            let idle_at = guard
                .iter()
                .rposition(|e| matches!(e, VoiceEvent::State(s) if s == "idle"))
                .expect("idle state after finish");
            assert!(
                final_at < idle_at,
                "transcript must arrive before the session closes: {guard:?}"
            );
        }
        tokio::time::timeout(Duration::from_secs(2), handle)
            .await
            .expect("actor exits after finish")
            .unwrap();
        let _ = (cancel, frame_tx);
    }

    #[tokio::test]
    async fn slow_transcription_does_not_block_commands() {
        let stt: Arc<dyn SttBackend> = Arc::new(SlowStt);
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith::new(stt.clone()));
        let (events, frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        // 600 ms voiced + 750 ms silence ends a phrase; the recognizer then takes 400 ms.
        send_frames(&frame_tx, 20, 25).await;
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "thinking"))
        })
        .await;
        let started = std::time::Instant::now();
        command_tx
            .send(SessionCommand::SetMode(VoiceMode::Muted))
            .await
            .unwrap();
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "idle"))
        })
        .await;
        assert!(
            started.elapsed() < Duration::from_millis(200),
            "mute must not wait for transcription, took {:?}",
            started.elapsed()
        );
        // The in-flight phrase still arrives afterwards.
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::TranscriptFinal(t) if t.contains("slow phrase")))
        })
        .await;
        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    #[tokio::test]
    async fn interrupt_during_slow_speech_returns_to_listening_within_200ms() {
        let stt: Arc<dyn SttBackend> = Arc::new(FakeStt);
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith {
            stt: stt.clone(),
            tts_error: None,
            tts: None,
            tts_calls: Arc::new(Mutex::new(0)),
        });
        let (events, _frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        command_tx
            .send(SessionCommand::Speak {
                text: "hello slow reply".into(),
                voice_id: None,
            })
            .await
            .unwrap();
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "talking"))
        })
        .await;
        let started = std::time::Instant::now();
        command_tx.send(SessionCommand::Cancel).await.unwrap();
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        assert!(
            started.elapsed() < Duration::from_millis(200),
            "cancel must be handled while speech is generating, took {:?}",
            started.elapsed()
        );
        tokio::time::sleep(Duration::from_millis(80)).await;
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            assert!(
                !guard
                    .iter()
                    .any(|e| matches!(e, VoiceEvent::SpeechAudioChunk(_))),
                "cancelled speech must not emit audio"
            );
            assert!(!guard.iter().any(|e| matches!(e, VoiceEvent::Error(_))));
        }
        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    struct StubbornTts;

    impl TtsBackend for StubbornTts {
        fn speak(
            &self,
            _text: &str,
            _cancel: &CancellationToken,
            on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
        ) -> Result<(), AppError> {
            // Ignores cancellation and returns audio anyway: the actor's generation guard must
            // still prevent the superseded utterance from reaching the frontend.
            std::thread::sleep(Duration::from_millis(120));
            on_pcm24(&vec![400i16; 2_400])?;
            Ok(())
        }

        fn description(&self) -> String {
            "stubborn-tts".into()
        }
    }

    #[tokio::test]
    async fn cancelled_tts_chunks_never_reach_the_sink_even_if_the_engine_ignores_cancel() {
        let stt: Arc<dyn SttBackend> = Arc::new(FakeStt);
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith {
            stt,
            tts_error: None,
            tts: Some(Arc::new(StubbornTts)),
            tts_calls: Arc::new(Mutex::new(0)),
        });
        let (events, _frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(Arc::new(FakeStt), provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        command_tx
            .send(SessionCommand::Speak {
                text: "first reply that gets interrupted".into(),
                voice_id: None,
            })
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(20)).await;
        command_tx.send(SessionCommand::Cancel).await.unwrap();
        tokio::time::sleep(Duration::from_millis(260)).await;
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            assert!(
                !guard
                    .iter()
                    .any(|e| matches!(e, VoiceEvent::SpeechAudioChunk(_))),
                "superseded TTS output must not be emitted after cancel: {guard:?}"
            );
        }
        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    #[tokio::test]
    async fn hands_free_speech_interrupts_slow_tts_and_captures_the_new_request() {
        let stt: Arc<dyn SttBackend> = Arc::new(FakeStt);
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith {
            stt: stt.clone(),
            tts_error: None,
            tts: None, // SlowTts: stays in synthesis until cancelled
            tts_calls: Arc::new(Mutex::new(0)),
        });
        let (events, frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        // Calibrate the room floor (warmup frames) before the reply starts.
        send_frames(&frame_tx, 0, 20).await;
        command_tx
            .send(SessionCommand::Speak {
                text: "hello slow reply".into(),
                voice_id: None,
            })
            .await
            .unwrap();
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "talking"))
        })
        .await;
        // User starts speaking over the generating reply: 3 frame attack confirms barge-in.
        send_frames(&frame_tx, 5, 0).await;
        wait_until(&events, |evs| {
            evs.iter().any(|e| matches!(e, VoiceEvent::BargeIn))
        })
        .await;
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        // The captured onset + rest of the phrase reaches recognition and emits a transcript.
        send_frames(&frame_tx, 20, 25).await;
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::TranscriptFinal(t) if t.contains("hello")))
        })
        .await;
        // The interrupted synthesis must never emit audio.
        tokio::time::sleep(Duration::from_millis(80)).await;
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            assert!(
                !guard
                    .iter()
                    .any(|e| matches!(e, VoiceEvent::SpeechAudioChunk(_))),
                "cancelled TTS must not emit chunks: {guard:?}"
            );
            assert!(guard.iter().any(|e| matches!(e, VoiceEvent::BargeIn)));
        }
        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    #[tokio::test]
    async fn push_to_talk_and_mute_do_not_auto_barge_in() {
        let stt: Arc<dyn SttBackend> = Arc::new(FakeStt);
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith::new(stt.clone()));
        let (events, frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        send_frames(&frame_tx, 0, 20).await;
        command_tx
            .send(SessionCommand::SetMode(VoiceMode::PushToTalk))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        send_frames(&frame_tx, 8, 0).await;
        tokio::time::sleep(Duration::from_millis(60)).await;
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            assert!(
                !guard.iter().any(|e| matches!(e, VoiceEvent::BargeIn)),
                "push-to-talk never auto-barges in: {guard:?}"
            );
        }
        command_tx
            .send(SessionCommand::SetMode(VoiceMode::Muted))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        send_frames(&frame_tx, 8, 0).await;
        tokio::time::sleep(Duration::from_millis(60)).await;
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            assert!(
                !guard.iter().any(|e| matches!(e, VoiceEvent::BargeIn)),
                "muted microphone never auto-barges in: {guard:?}"
            );
        }
        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    #[tokio::test]
    async fn spawn_blocking_thread_keeps_a_runtime_handle_for_voice_start() {
        // voice_start runs engine/device loading on a blocking thread; the actor spawn needs a
        // runtime handle there.
        let has_handle =
            tokio::task::spawn_blocking(|| tokio::runtime::Handle::try_current().is_ok())
                .await
                .unwrap();
        assert!(
            has_handle,
            "Tokio blocking threads carry the runtime context"
        );
    }

    #[tokio::test]
    async fn recognition_is_suppressed_during_and_shortly_after_playback() {
        let stt: Arc<dyn SttBackend> = Arc::new(FakeStt);
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith::new(stt.clone()));
        let (events, frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        command_tx
            .send(SessionCommand::Speak {
                text: "hello reply".into(),
                voice_id: None,
            })
            .await
            .unwrap();
        wait_until(&events, |evs| {
            evs.iter().any(|e| {
                matches!(
                    e,
                    VoiceEvent::SpeechAudioChunk(chunk) if chunk.is_last
                )
            })
        })
        .await;

        let levels_before = events
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .filter(|e| matches!(e, VoiceEvent::AudioLevel(_)))
            .count();
        // Within the 300 ms grace after playback: echo is ignored, levels keep flowing.
        send_frames(&frame_tx, 10, 25).await;
        tokio::time::sleep(Duration::from_millis(120)).await;
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            assert!(
                !guard
                    .iter()
                    .any(|e| matches!(e, VoiceEvent::TranscriptFinal(_))),
                "playback echo must not become a transcript"
            );
            let levels_after = guard
                .iter()
                .filter(|e| matches!(e, VoiceEvent::AudioLevel(_)))
                .count();
            assert!(
                levels_after > levels_before,
                "the level meter must keep updating while echo is ignored"
            );
        }

        // After the grace period the same phrase is recognized normally.
        tokio::time::sleep(Duration::from_millis(320)).await;
        send_frames(&frame_tx, 10, 25).await;
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::TranscriptFinal(t) if t.contains("hello")))
        })
        .await;
        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    #[test]
    fn start_only_requires_the_speech_model_when_auto_speak_is_on() {
        let stt: Arc<dyn SttBackend> = Arc::new(FakeStt);
        let tts_calls = Arc::new(Mutex::new(0usize));
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith {
            stt,
            tts_error: Some("no Chatterbox ONNX model found".into()),
            tts: None,
            tts_calls: tts_calls.clone(),
        });
        let dictation = VoiceConfig {
            auto_speak: false,
            ..VoiceConfig::default()
        };
        assert!(resolve_engines(&provider, &dictation).is_ok());
        assert_eq!(*tts_calls.lock().unwrap_or_else(|p| p.into_inner()), 0);

        let spoken = VoiceConfig {
            auto_speak: true,
            ..VoiceConfig::default()
        };
        let err = match resolve_engines(&provider, &spoken) {
            Ok(_) => panic!("missing speech model must fail when autoSpeak is on"),
            Err(err) => err,
        };
        assert!(err.message().contains("Chatterbox"));
        assert_eq!(*tts_calls.lock().unwrap_or_else(|p| p.into_inner()), 1);
    }

    #[tokio::test]
    async fn missing_speech_model_is_a_non_fatal_error_and_keeps_the_session() {
        let stt: Arc<dyn SttBackend> = Arc::new(FakeStt);
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith {
            stt: stt.clone(),
            tts_error: Some("no Chatterbox ONNX model found".into()),
            tts: None,
            tts_calls: Arc::new(Mutex::new(0)),
        });
        let (events, frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        command_tx
            .send(SessionCommand::Speak {
                text: "hello reply".into(),
                voice_id: None,
            })
            .await
            .unwrap();
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::Error(err) if !err.fatal && err.message.contains("Chatterbox")))
        })
        .await;
        // The session stays live after the non-fatal error and still transcribes speech.
        tokio::time::sleep(Duration::from_millis(360)).await;
        send_frames(&frame_tx, 10, 25).await;
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::TranscriptFinal(_)))
        })
        .await;
        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    #[tokio::test]
    async fn failed_phrase_is_a_non_fatal_error_and_keeps_the_session() {
        let stt: Arc<dyn SttBackend> = Arc::new(RecordingStt {
            calls: Arc::new(Mutex::new(Vec::new())),
            fail: true,
        });
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith::new(stt.clone()));
        let (events, frame_tx, command_tx, cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        send_frames(&frame_tx, 10, 25).await;
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::Error(err) if !err.fatal && err.message.contains("recognition failed")))
        })
        .await;
        // Still alive: session commands keep working and idle is reached.
        command_tx
            .send(SessionCommand::SetMode(VoiceMode::Muted))
            .await
            .unwrap();
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "idle"))
        })
        .await;
        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    #[tokio::test]
    async fn capture_errors_are_fatal() {
        let stt: Arc<dyn SttBackend> = Arc::new(FakeStt);
        let provider: Arc<dyn VoiceEngineProvider> = Arc::new(ProviderWith::new(stt.clone()));
        let (events, frame_tx, _command_tx, _cancel, handle) =
            spawn_test_actor(stt, provider, VoiceMode::HandsFree);
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::State(s) if s == "listening"))
        })
        .await;
        frame_tx
            .send(CaptureMessage::Error("microphone unplugged".into()))
            .await
            .unwrap();
        wait_until(&events, |evs| {
            evs.iter()
                .any(|e| matches!(e, VoiceEvent::Error(err) if err.fatal && err.message.contains("microphone unplugged")))
        })
        .await;
        tokio::time::timeout(Duration::from_secs(2), handle)
            .await
            .expect("actor exits on fatal capture error")
            .unwrap();
    }
}
