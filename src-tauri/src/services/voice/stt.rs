//! Local speech-to-text (Parakeet Ultra ONNX).
//!
//! Everything here is local-only and runs on the GPU through ONNX Runtime's DirectML execution
//! provider (compiled with `ort`):
//! - [`LinearResampler`] converts arbitrary device rates to 16 kHz mono;
//! - [`VadSegmenter`] is a lightweight energy gate with pre-roll + hangover (no cloud VAD);
//! - [`ParakeetStt`] loads a Parakeet-TDT ONNX folder (`encoder-model*.onnx`,
//!   `decoder_joint-model*.onnx`, `vocab.txt`) with `parakeet-rs` and transcribes 16 kHz mono
//!   PCM, splitting long recordings on silence into 15-24 s windows with ~2 s overlap.
//!
//! No whisper.cpp / Whisper CLI / Python path exists in this module.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[cfg(windows)]
use parakeet_rs::{ExecutionConfig, ExecutionProvider};
use parakeet_rs::{ParakeetTDT, TimestampMode, Transcriber};
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use crate::services::voice::ort_env;
use crate::services::voice::{VoiceConfig, safe_join};

pub const SAMPLE_RATE_16K: u32 = 16_000;
/// Longest clip sent to a single TDT decode (24 s) and preferred split target (18 s).
pub const MAX_CLIP_SAMPLES: usize = 24 * SAMPLE_RATE_16K as usize;
pub const TARGET_CLIP_SAMPLES: usize = 18 * SAMPLE_RATE_16K as usize;
pub const CHUNK_OVERLAP_SAMPLES: usize = 2 * SAMPLE_RATE_16K as usize;

/// A local STT backend. Implementations must be thread-safe: the session runs each
/// transcription on a blocking worker thread.
pub trait SttBackend: Send + Sync {
    /// Transcribe mono 16 kHz float PCM (range -1.0..=1.0). Returns plain text without
    /// timestamps; an empty string means silence/no speech.
    fn transcribe(&self, pcm_16k: &[f32]) -> Result<String, AppError>;

    /// Cancellation-aware variant used by the session actor; engines check the token between
    /// chunks/segments and return `StreamAborted`.
    fn transcribe_cancellable(
        &self,
        pcm_16k: &[f32],
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        if cancel.is_cancelled() {
            return Err(AppError::StreamAborted("voice cancelled".into()));
        }
        self.transcribe(pcm_16k)
    }

    fn description(&self) -> String;
}

/// Accept the local Parakeet ONNX engine ids; cloud engines and retired CLI engines are refused.
pub fn validate_engine(engine: &str) -> Result<(), AppError> {
    let normalized = engine.trim().to_ascii_lowercase();
    if matches!(
        normalized.as_str(),
        "parakeet"
            | "parakeet-ultra"
            | "parakeet-tdt"
            | "parakeet-onnx"
            | "parakeet_onnx"
            | "local-parakeet"
            | "onnx-parakeet"
    ) {
        Ok(())
    } else {
        Err(AppError::Config(format!(
            "unsupported STT engine `{engine}`; only local Parakeet Ultra ONNX (Rust/ort) is available"
        )))
    }
}

/// Structural check for a Parakeet-TDT ONNX model folder. Returns missing pieces when invalid.
pub fn parakeet_folder_problems(dir: &Path) -> Vec<String> {
    let mut problems = Vec::new();
    let names: Vec<String> = std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default();
    if names.is_empty() {
        return vec![format!(
            "model folder is missing or empty: {}",
            dir.display()
        )];
    }
    let has_encoder = names
        .iter()
        .any(|n| n.starts_with("encoder") && n.ends_with(".onnx") && !n.contains(".int8."));
    let has_decoder = names.iter().any(|n| {
        (n.starts_with("decoder_joint") || n.starts_with("decoder-model"))
            && n.ends_with(".onnx")
            && !n.contains(".int8.")
    });
    if !has_encoder {
        problems.push("missing encoder-model*.onnx".into());
    }
    if !has_decoder {
        problems.push("missing decoder_joint-model*.onnx".into());
    }
    if !names.iter().any(|n| n == "vocab.txt") {
        problems.push("missing vocab.txt".into());
    }
    if !names.iter().any(|n| n == "config.json") {
        problems.push("missing config.json".into());
    }
    problems
}

fn is_parakeet_dir(dir: &Path) -> bool {
    dir.is_dir() && parakeet_folder_problems(dir).is_empty()
}

/// Resolve the Parakeet Ultra model folder under `modelRoot`.
///
/// Precedence: explicit `voice.sttModel` (catalog id `stt-<folder>`, folder name, or a path
/// relative to `modelRoot` / `modelRoot/stt`), otherwise the first valid Parakeet folder under
/// `<modelRoot>/stt` (depth 2, deterministic order). Paths are confined to `modelRoot`.
pub fn resolve_parakeet_model_dir(config: &VoiceConfig) -> Result<PathBuf, AppError> {
    let root = config.model_root.as_ref().ok_or_else(|| {
        AppError::Config(
            "no model root is configured; set Settings -> General -> Model folder (modelRoot) or \
             SLATE_MODEL_ROOT"
                .into(),
        )
    })?;
    if !root.is_dir() {
        return Err(AppError::Config(format!(
            "model folder does not exist: {}",
            root.display()
        )));
    }
    let selected = config
        .stt_model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if let Some(id) = selected {
        let folder = id.strip_prefix("stt-").unwrap_or(id);
        let rel = Path::new(folder);
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(p) = safe_join(root, &Path::new("stt").join(rel)) {
            candidates.push(p);
        }
        if let Some(p) = safe_join(root, rel) {
            candidates.push(p);
        }
        for candidate in &candidates {
            if is_parakeet_dir(candidate) {
                return Ok(candidate.clone());
            }
        }
        // Catalog ids use the folder basename; locate nested installs under stt/ by name.
        let wanted = rel.file_name().and_then(|n| n.to_str()).unwrap_or(folder);
        let mut nested = collect_files_dirs(&root.join("stt"), 3);
        nested.sort();
        if let Some(found) = nested
            .into_iter()
            .find(|d| d.file_name().and_then(|n| n.to_str()) == Some(wanted) && is_parakeet_dir(d))
        {
            return Ok(found);
        }
        if let Some(candidate) = candidates.iter().find(|p| p.is_dir()) {
            let problems = parakeet_folder_problems(candidate);
            return Err(AppError::Config(format!(
                "Parakeet model `{id}` at {} is not ready: {}",
                candidate.display(),
                problems.join("; ")
            )));
        }
        return Err(AppError::Config(format!(
            "Parakeet ONNX model `{id}` was not found under {}\\stt",
            root.display()
        )));
    }

    let stt_root = root.join("stt");
    let mut dirs: Vec<PathBuf> = collect_files_dirs(&stt_root, 2);
    dirs.sort();
    // Prefer a folder whose name mentions parakeet when several valid installs exist.
    dirs.sort_by_key(|d| {
        let name = d
            .file_name()
            .map(|n| n.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        !name.contains("parakeet")
    });
    if let Some(found) = dirs.into_iter().find(|d| is_parakeet_dir(d)) {
        return Ok(found);
    }
    Err(AppError::Config(format!(
        "no Parakeet Ultra ONNX model (encoder-model*.onnx + decoder_joint-model*.onnx + vocab.txt) \
         found under {}; add one or pick it in Settings -> Voice",
        stt_root.display()
    )))
}

fn collect_files_dirs(root: &Path, max_depth: usize) -> Vec<PathBuf> {
    fn walk(dir: &Path, depth: usize, max_depth: usize, out: &mut Vec<PathBuf>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let path = entry.path();
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_dir() {
                out.push(path.clone());
                if depth < max_depth {
                    walk(&path, depth + 1, max_depth, out);
                }
            }
        }
    }
    let mut out = Vec::new();
    walk(root, 0, max_depth, &mut out);
    out
}

/// Production STT backend backed by Parakeet Ultra ONNX through `parakeet-rs`/`ort` (DirectML).
pub struct ParakeetStt {
    model_dir: PathBuf,
    model: Mutex<ParakeetTDT>,
}

impl ParakeetStt {
    pub fn resolve(config: &VoiceConfig) -> Result<Self, AppError> {
        validate_engine(&config.stt_engine)?;
        let model_dir = resolve_parakeet_model_dir(config)?;
        Self::load(model_dir)
    }

    pub fn load(model_dir: PathBuf) -> Result<Self, AppError> {
        #[cfg(windows)]
        {
            let env = ort_env::environment()?;
            let mut exec = ExecutionConfig::default();
            exec.execution_provider = ExecutionProvider::DirectML;
            exec.environment = Some(env);
            // Basic graph optimization avoids extended ORT rewrites on the large encoder graph
            // during load; DirectML still compiles the compute-heavy partitions on the GPU.
            exec.configure = Some(std::sync::Arc::new(|builder| {
                use parakeet_rs::ort::session::builder::GraphOptimizationLevel;
                Ok(builder.with_optimization_level(GraphOptimizationLevel::Level1)?)
            }));
            // parakeet-rs's DirectML preset registers DirectML + CPU fallback; the preset does
            // not expose error_on_failure for DirectML. Model compute runs on DirectML; if
            // DirectML cannot initialize the model load fails in `from_pretrained`.
            let model = ParakeetTDT::from_pretrained(&model_dir, Some(exec)).map_err(|e| {
                AppError::Config(format!(
                    "failed to load Parakeet Ultra ONNX from {} on the DirectML GPU: {e}",
                    model_dir.display()
                ))
            })?;
            Ok(Self {
                model_dir,
                model: Mutex::new(model),
            })
        }
        #[cfg(not(windows))]
        {
            let _ = model_dir;
            Err(AppError::Config(
                "Parakeet Ultra ONNX voice requires the DirectML execution provider, which is only available in the Windows build".into(),
            ))
        }
    }

    pub fn model_dir(&self) -> &Path {
        &self.model_dir
    }

    fn transcribe_inner(
        &self,
        pcm_16k: &[f32],
        cancel: Option<&CancellationToken>,
    ) -> Result<String, AppError> {
        if pcm_16k.is_empty() {
            return Ok(String::new());
        }
        let chunks = speech_chunk_ranges(pcm_16k);
        let mut parts: Vec<String> = Vec::new();
        let mut guard = self.model.lock().unwrap_or_else(|p| p.into_inner());
        for (start, end) in chunks {
            if let Some(token) = cancel
                && token.is_cancelled()
            {
                return Err(AppError::StreamAborted("voice cancelled".into()));
            }
            let audio = pcm_16k[start..end].to_vec();
            let result = guard
                .transcribe_samples(audio, SAMPLE_RATE_16K, 1, Some(TimestampMode::Sentences))
                .map_err(|e| AppError::Internal(format!("Parakeet transcription failed: {e}")))?;
            let text = result.text.trim();
            if !text.is_empty() {
                parts.push(text.to_string());
            }
        }
        Ok(parts.join(" ").trim().to_string())
    }
}

impl SttBackend for ParakeetStt {
    fn transcribe(&self, pcm_16k: &[f32]) -> Result<String, AppError> {
        self.transcribe_inner(pcm_16k, None)
    }

    fn transcribe_cancellable(
        &self,
        pcm_16k: &[f32],
        cancel: &CancellationToken,
    ) -> Result<String, AppError> {
        self.transcribe_inner(pcm_16k, Some(cancel))
    }

    fn description(&self) -> String {
        format!(
            "Parakeet Ultra ONNX ({}, {})",
            ort_env::ACCELERATION_LABEL,
            self.model_dir.display()
        )
    }
}

/// Split 16 kHz mono PCM into silence-based 15–24 s segments with ~2 s overlap.
///
/// Clips shorter than [`MAX_CLIP_SAMPLES`] are returned whole. Longer recordings find the
/// quietest 20 ms frame in the `18..24 s` window and cut there; the next clip starts ~2 s before
/// the cut so words spanning the boundary are decoded twice rather than dropped.
pub fn speech_chunk_ranges(pcm: &[f32]) -> Vec<(usize, usize)> {
    if pcm.len() <= MAX_CLIP_SAMPLES {
        return vec![(0, pcm.len())];
    }
    const FRAME: usize = 320; // 20 ms at 16 kHz
    let mut out = Vec::new();
    let mut start = 0usize;
    while start < pcm.len() {
        let remaining = pcm.len() - start;
        if remaining <= MAX_CLIP_SAMPLES {
            out.push((start, pcm.len()));
            break;
        }
        let window_start = start + TARGET_CLIP_SAMPLES;
        let window_end = (start + MAX_CLIP_SAMPLES).min(pcm.len());
        let mut best_pos = window_start;
        let mut best_energy = f32::INFINITY;
        let mut pos = window_start;
        while pos + FRAME <= window_end {
            let energy: f64 = pcm[pos..pos + FRAME]
                .iter()
                .map(|&s| (s as f64) * (s as f64))
                .sum();
            if (energy as f32) < best_energy {
                best_energy = energy as f32;
                best_pos = pos;
            }
            pos += FRAME;
        }
        let cut = (best_pos + FRAME / 2).min(pcm.len());
        out.push((start, cut));
        let next_start = cut.saturating_sub(CHUNK_OVERLAP_SAMPLES);
        if next_start <= start {
            // Defensive: never loop on a pathological cut.
            let fallback = (start + MAX_CLIP_SAMPLES).min(pcm.len());
            out.push((start, fallback));
            start = fallback;
        } else {
            start = next_start;
        }
    }
    out
}

pub fn f32_to_i16(sample: f32) -> i16 {
    if !sample.is_finite() {
        return 0;
    }
    (sample.clamp(-1.0, 1.0) * i16::MAX as f32).round() as i16
}

// ---------------------------------------------------------------------------------------------
// Resampling
// ---------------------------------------------------------------------------------------------

/// Streaming linear-interpolation resampler. Cheap, allocation-light, and adequate for speech
/// VAD/STT and playback; it never produces NaN and preserves chunk boundaries.
#[derive(Debug, Clone)]
pub struct LinearResampler {
    from_rate: u32,
    to_rate: u32,
    step: f64,
    pos: f64,
    passthrough: bool,
    buf: Vec<f32>,
}

impl LinearResampler {
    pub fn new(from_rate: u32, to_rate: u32) -> Self {
        let from_rate = from_rate.max(1);
        let to_rate = to_rate.max(1);
        let passthrough = from_rate == to_rate;
        Self {
            from_rate,
            to_rate,
            step: from_rate as f64 / to_rate as f64,
            pos: 0.0,
            passthrough,
            buf: Vec::with_capacity(2048),
        }
    }

    pub fn from_rate(&self) -> u32 {
        self.from_rate
    }

    pub fn to_rate(&self) -> u32 {
        self.to_rate
    }

    pub fn process(&mut self, input: &[f32], mut emit: impl FnMut(f32)) {
        if self.passthrough {
            for &s in input {
                emit(s);
            }
            return;
        }
        self.buf.extend_from_slice(input);
        while (self.pos.floor() as usize + 1) < self.buf.len() {
            let i = self.pos.floor() as usize;
            let frac = (self.pos - i as f64) as f32;
            let a = self.buf[i];
            let b = self.buf[i + 1];
            emit(a + (b - a) * frac);
            self.pos += self.step;
        }
        let drop = (self.pos.floor() as usize).min(self.buf.len().saturating_sub(1));
        if drop > 0 {
            self.buf.drain(..drop);
            self.pos -= drop as f64;
        }
    }

    /// Flush the tail at end-of-stream (holds the final sample for the last partial frame).
    pub fn flush(&mut self, mut emit: impl FnMut(f32)) {
        if self.passthrough {
            return;
        }
        while !self.buf.is_empty() && (self.pos as usize) < self.buf.len() {
            let i = (self.pos.floor() as usize).min(self.buf.len() - 1);
            emit(self.buf[i]);
            self.pos += self.step;
        }
        self.buf.clear();
        self.pos = 0.0;
    }
}

/// Whole-buffer convenience wrapper (used by tests and offline callers).
pub fn resample_linear(input: &[f32], from_rate: u32, to_rate: u32) -> Vec<f32> {
    let mut r = LinearResampler::new(from_rate, to_rate);
    let mut out = Vec::new();
    r.process(input, |s| out.push(s));
    r.flush(|s| out.push(s));
    out
}

// ---------------------------------------------------------------------------------------------
// Voice activity detection (energy gate)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub enum VadUpdate {
    Idle,
    SpeechStarted,
    Ongoing,
    SpeechEnded(Vec<f32>),
}

/// Lightweight energy VAD with pre-roll, speech-start debounce, hangover, min duration and a
/// hard max segment cap. Sensitivity is `0.0..=1.0` (`1.0` = most sensitive).
#[derive(Debug, Clone)]
pub struct VadSegmenter {
    threshold: f32,
    start_ms: u32,
    hangover_ms: u32,
    min_speech_ms: u32,
    max_segment_ms: u32,
    pre_roll_max: usize,
    pre_roll: VecDeque<f32>,
    buffer: Vec<f32>,
    speaking: bool,
    above_ms: u32,
    below_ms: u32,
    /// Total length of the current segment (including hangover silence); drives the 12 s cap.
    speech_ms: u32,
    /// Time in the current utterance that was actually above the threshold; drives the minimum
    /// speech length so a short click plus hangover silence is not sent as a phrase (CODE-41).
    voiced_ms: u32,
}

impl VadSegmenter {
    pub fn new(sensitivity: f32) -> Self {
        let s = sensitivity.clamp(0.0, 1.0);
        let threshold = 0.003 + (1.0 - s) * 0.04;
        Self::with_threshold(threshold)
    }

    pub fn with_threshold(threshold: f32) -> Self {
        Self {
            threshold: threshold.clamp(0.0001, 1.0),
            start_ms: 60,
            hangover_ms: 600,
            min_speech_ms: 180,
            max_segment_ms: 12_000,
            pre_roll_max: (SAMPLE_RATE_16K as usize * 200) / 1000,
            pre_roll: VecDeque::new(),
            buffer: Vec::new(),
            speaking: false,
            above_ms: 0,
            below_ms: 0,
            speech_ms: 0,
            voiced_ms: 0,
        }
    }

    pub fn threshold(&self) -> f32 {
        self.threshold
    }

    pub fn is_speaking(&self) -> bool {
        self.speaking
    }

    pub fn speaking_ms(&self) -> u32 {
        self.speech_ms
    }

    pub fn current_audio(&self) -> &[f32] {
        &self.buffer
    }

    pub fn reset(&mut self) {
        self.pre_roll.clear();
        self.buffer.clear();
        self.speaking = false;
        self.above_ms = 0;
        self.below_ms = 0;
        self.speech_ms = 0;
        self.voiced_ms = 0;
    }

    fn frame_ms(samples: usize) -> u32 {
        ((samples as u64 * 1000) / SAMPLE_RATE_16K as u64).max(1) as u32
    }

    pub fn feed(&mut self, samples: &[f32]) -> VadUpdate {
        if samples.is_empty() {
            return if self.speaking {
                VadUpdate::Ongoing
            } else {
                VadUpdate::Idle
            };
        }
        let ms = Self::frame_ms(samples.len());
        let level = rms(samples);
        let voiced = level >= self.threshold;

        if !self.speaking {
            self.pre_roll.extend(samples.iter().copied());
            while self.pre_roll.len() > self.pre_roll_max {
                self.pre_roll.pop_front();
            }
            if voiced {
                self.above_ms = self.above_ms.saturating_add(ms);
                self.voiced_ms = self.voiced_ms.saturating_add(ms);
            } else {
                self.above_ms = 0;
                self.voiced_ms = 0;
            }
            if self.above_ms >= self.start_ms {
                self.speaking = true;
                self.buffer = self.pre_roll.drain(..).collect();
                self.pre_roll.clear();
                self.above_ms = 0;
                self.below_ms = 0;
                self.speech_ms = ms;
                return VadUpdate::SpeechStarted;
            }
            return VadUpdate::Idle;
        }

        self.buffer.extend_from_slice(samples);
        self.speech_ms = self.speech_ms.saturating_add(ms);
        if voiced {
            self.below_ms = 0;
            self.voiced_ms = self.voiced_ms.saturating_add(ms);
        } else {
            self.below_ms = self.below_ms.saturating_add(ms);
        }
        let hangover = self.below_ms >= self.hangover_ms;
        let capped = self.speech_ms >= self.max_segment_ms;
        if hangover || capped {
            let audio = std::mem::take(&mut self.buffer);
            // Only voiced time counts toward the minimum phrase length; hangover silence does not.
            let enough = self.voiced_ms >= self.min_speech_ms;
            self.reset();
            if enough {
                VadUpdate::SpeechEnded(audio)
            } else {
                VadUpdate::Idle
            }
        } else {
            VadUpdate::Ongoing
        }
    }
}

pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f64 = samples
        .iter()
        .map(|&s| {
            let v = if s.is_finite() { s as f64 } else { 0.0 };
            v * v
        })
        .sum();
    (sum / samples.len() as f64).sqrt() as f32
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tone(freq: f32, seconds: f32, amp: f32) -> Vec<f32> {
        tone_at(freq, seconds, amp, SAMPLE_RATE_16K)
    }

    fn tone_at(freq: f32, seconds: f32, amp: f32, rate: u32) -> Vec<f32> {
        let n = (rate as f32 * seconds) as usize;
        (0..n)
            .map(|i| (2.0 * std::f32::consts::PI * freq * i as f32 / rate as f32).sin() * amp)
            .collect()
    }

    #[test]
    fn resampler_identity_and_ratio() {
        let input: Vec<f32> = (0..480).map(|i| i as f32 / 480.0).collect();
        assert_eq!(resample_linear(&input, 16_000, 16_000), input);

        let up = resample_linear(&tone_at(440.0, 1.0, 0.5, 8_000), 8_000, 16_000);
        assert!((up.len() as i64 - 16_000).abs() <= 4, "len {}", up.len());

        let down = resample_linear(&tone_at(440.0, 1.0, 0.5, 48_000), 48_000, 16_000);
        assert!(
            (down.len() as i64 - 16_000).abs() <= 4,
            "len {}",
            down.len()
        );
        assert!(down.iter().all(|s| s.is_finite()));
        assert!(down.iter().any(|s| s.abs() > 0.1));
    }

    #[test]
    fn resampler_streaming_matches_whole_buffer() {
        let input = tone(220.0, 0.25, 0.4);
        let whole = resample_linear(&input, 22_050, 24_000);
        let mut r = LinearResampler::new(22_050, 24_000);
        let mut streamed = Vec::new();
        for chunk in input.chunks(97) {
            r.process(chunk, |s| streamed.push(s));
        }
        r.flush(|s| streamed.push(s));
        assert_eq!(streamed.len(), whole.len());
        for (a, b) in streamed.iter().zip(whole.iter()) {
            assert!((a - b).abs() < 1e-4);
        }
    }

    #[test]
    fn vad_segments_speech_with_preroll_and_hangover() {
        let mut vad = VadSegmenter::with_threshold(0.02);
        let silence = vec![0.0f32; 480];
        let speech = tone(300.0, 0.03, 0.3);
        assert!(matches!(vad.feed(&silence), VadUpdate::Idle));
        let mut started = false;
        for _ in 0..3 {
            if matches!(vad.feed(&speech), VadUpdate::SpeechStarted) {
                started = true;
                break;
            }
        }
        assert!(started, "speech should start after debounce");
        assert!(vad.is_speaking());
        for _ in 0..8 {
            assert!(matches!(vad.feed(&speech), VadUpdate::Ongoing));
        }
        let mut ended = None;
        for _ in 0..30 {
            if let VadUpdate::SpeechEnded(audio) = vad.feed(&silence) {
                ended = Some(audio);
                break;
            }
        }
        let audio = ended.expect("hangover should end the segment");
        assert!(audio.len() > 480 * 5);
        assert!(!vad.is_speaking());
    }

    #[test]
    fn vad_ignores_short_clicks() {
        let mut vad = VadSegmenter::with_threshold(0.02);
        let click = tone(1000.0, 0.03, 0.5);
        let silence = vec![0.0f32; 480];
        assert!(matches!(vad.feed(&click), VadUpdate::Idle));
        assert!(matches!(vad.feed(&silence), VadUpdate::Idle));
        assert!(matches!(vad.feed(&click), VadUpdate::Idle));
        assert!(!vad.is_speaking());
    }

    #[test]
    fn vad_counts_only_voiced_time_for_minimum_speech() {
        // 90 ms of tone plus the 600 ms hangover silence is still a short noise, not a phrase.
        let mut vad = VadSegmenter::with_threshold(0.02);
        let frame = tone(300.0, 0.03, 0.3);
        let silence = vec![0.0f32; 480];
        let mut ended = false;
        for _ in 0..3 {
            if matches!(vad.feed(&frame), VadUpdate::SpeechEnded(_)) {
                ended = true;
            }
        }
        for _ in 0..34 {
            if matches!(vad.feed(&silence), VadUpdate::SpeechEnded(_)) {
                ended = true;
            }
        }
        assert!(!ended, "90 ms tone must not be sent as speech");
        assert!(!vad.is_speaking());

        // 300 ms of tone is real speech; silence ends it with SpeechEnded.
        let mut vad = VadSegmenter::with_threshold(0.02);
        let mut ended_audio = None;
        for _ in 0..10 {
            if let VadUpdate::SpeechEnded(audio) = vad.feed(&frame) {
                ended_audio = Some(audio);
            }
        }
        for _ in 0..25 {
            if let VadUpdate::SpeechEnded(audio) = vad.feed(&silence) {
                ended_audio = Some(audio);
            }
        }
        assert!(
            ended_audio.is_some(),
            "300 ms tone should end as SpeechEnded"
        );
        assert!(!vad.is_speaking());
    }

    #[test]
    fn validates_local_parakeet_engines_only() {
        assert!(validate_engine("parakeet").is_ok());
        assert!(validate_engine("Parakeet-ONNX").is_ok());
        assert!(validate_engine("deepgram").is_err());
        assert!(validate_engine("whisper").is_err());
        assert!(validate_engine("openai-whisper").is_err());
    }

    #[test]
    fn chunker_returns_short_clip_whole_and_splits_long_with_overlap() {
        let short = vec![0.1f32; 5 * SAMPLE_RATE_16K as usize];
        assert_eq!(speech_chunk_ranges(&short), vec![(0, short.len())]);

        // 50 s clip with a quiet gap near 20 s and 40 s.
        let mut long = vec![0.2f32; 50 * SAMPLE_RATE_16K as usize];
        for pos in [20 * SAMPLE_RATE_16K as usize, 40 * SAMPLE_RATE_16K as usize] {
            for s in &mut long[pos - 1600..pos + 1600] {
                *s = 0.0;
            }
        }
        let ranges = speech_chunk_ranges(&long);
        assert!(ranges.len() >= 3, "ranges {ranges:?}");
        assert_eq!(ranges[0].0, 0);
        assert!(ranges[0].1 <= MAX_CLIP_SAMPLES && ranges[0].1 >= TARGET_CLIP_SAMPLES);
        assert_eq!(ranges.last().unwrap().1, long.len());
        for pair in ranges.windows(2) {
            assert!(pair[1].0 < pair[0].1, "expected overlap between chunks");
            assert!(pair[0].1 - pair[1].0 <= CHUNK_OVERLAP_SAMPLES + 320);
        }
        // Split point landed in the quiet gap near 20 s.
        let cut = ranges[0].1;
        assert!(cut.abs_diff(20 * SAMPLE_RATE_16K as usize) <= SAMPLE_RATE_16K as usize);
    }

    #[test]
    fn resolves_parakeet_folder_from_model_root() {
        let dir = tempfile::tempdir().unwrap();
        let model = dir.path().join("stt").join("parakeet-ultra");
        fs::create_dir_all(&model).unwrap();
        for name in [
            "encoder-model.fp16.onnx",
            "decoder_joint-model.onnx",
            "vocab.txt",
            "config.json",
        ] {
            fs::write(model.join(name), b"fixture").unwrap();
        }
        let cfg = VoiceConfig {
            model_root: Some(dir.path().to_path_buf()),
            ..VoiceConfig::default()
        };
        let found = resolve_parakeet_model_dir(&cfg).unwrap();
        assert_eq!(found, model);
        let explicit = VoiceConfig {
            stt_model: Some("stt-parakeet-ultra".into()),
            ..cfg.clone()
        };
        assert_eq!(resolve_parakeet_model_dir(&explicit).unwrap(), model);
        let escape = VoiceConfig {
            stt_model: Some("../outside".into()),
            ..cfg
        };
        assert!(resolve_parakeet_model_dir(&escape).is_err());
        assert!(safe_join(dir.path(), Path::new("stt/model.bin")).is_some());
    }
}
