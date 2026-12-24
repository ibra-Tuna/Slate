//! Speech-to-text backend (Session 7).
//!
//! Everything here is local-only:
//! - [`LinearResampler`] converts arbitrary device rates to 16 kHz mono;
//! - [`VadSegmenter`] is a lightweight energy gate with pre-roll + hangover (no cloud VAD);
//! - [`WhisperCppStt`] drives a local whisper.cpp CLI (`whisper-cli` / `main`) with a
//!   capability-probed GPU first and a deterministic CPU retry (`-ng`) when GPU startup fails.
//!
//! The model adapter is isolated behind [`SttBackend`] so a `whisper-rs`/native binding can be
//! swapped in later without touching capture, VAD, or the session actor.

use std::collections::VecDeque;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::error::AppError;
use crate::services::voice::{
    AccelBackend, AccelCapabilities, VoiceConfig, collect_files, env_override_path,
    find_executable, safe_join,
};

pub const SAMPLE_RATE_16K: u32 = 16_000;
const WHISPER_TIMEOUT: Duration = Duration::from_secs(90);

/// A local STT backend. Implementations must be thread-safe: the session runs each
/// transcription on a blocking worker thread.
pub trait SttBackend: Send + Sync {
    /// Transcribe mono 16 kHz float PCM (range -1.0..=1.0). Returns plain text without
    /// timestamps; an empty string means silence/no speech.
    fn transcribe(&self, pcm_16k: &[f32]) -> Result<String, AppError>;

    fn description(&self) -> String;
}

/// Accept the local whisper family of engine ids; cloud engines are intentionally refused.
pub fn validate_engine(engine: &str) -> Result<(), AppError> {
    let normalized = engine.trim().to_ascii_lowercase();
    if matches!(
        normalized.as_str(),
        "whisper" | "whisper.cpp" | "whisper-cpp" | "whisper-cli" | "local-whisper"
    ) {
        Ok(())
    } else {
        Err(AppError::Config(format!(
            "unsupported STT engine `{engine}`; only local Whisper (whisper.cpp) is available"
        )))
    }
}

/// Resolve the whisper.cpp model file. Precedence: `SLATE_WHISPER_MODEL`, explicit
/// `voice.sttModel` (relative to the configured model root), then the first `ggml-*.bin`
/// under `<modelRoot>/stt/whisper` or `<modelRoot>/stt`.
pub fn resolve_whisper_model(config: &VoiceConfig) -> Result<PathBuf, AppError> {
    if let Some(path) = env_override_path("SLATE_WHISPER_MODEL") {
        if path.is_file() {
            return Ok(path);
        }
        return Err(AppError::Config(format!(
            "SLATE_WHISPER_MODEL does not point to a file: {}",
            path.display()
        )));
    }
    let root = config.model_root.as_ref().ok_or_else(|| {
        AppError::Config(
            "no model root is configured; set Settings -> Models folder (modelRoot) or \
             SLATE_MODEL_ROOT, or point SLATE_WHISPER_MODEL at a ggml model"
                .into(),
        )
    })?;
    if let Some(id) = config
        .stt_model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let id_path = Path::new(id);
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(rel) = safe_join(root, id_path) {
            candidates.push(rel);
        }
        if let Some(rel) = safe_join(root, &Path::new("stt").join(id_path)) {
            candidates.push(rel);
        }
        if let Some(rel) = safe_join(root, &Path::new("stt").join("whisper").join(id_path)) {
            candidates.push(rel);
        }
        let mut with_ext = candidates.clone();
        for c in candidates {
            if c.extension().is_none() {
                with_ext.push(c.with_extension("bin"));
            } else {
                with_ext.push(c);
            }
        }
        // Preserve candidate order; prefer exact paths before the `.bin` suffix guesses.
        for c in with_ext {
            if c.is_file() {
                return Ok(c);
            }
        }
        return Err(AppError::Config(format!(
            "STT model `{id}` was not found under the configured model root ({})",
            root.display()
        )));
    }
    for dir in [root.join("stt").join("whisper"), root.join("stt")] {
        if let Some(found) = collect_files(&dir, 3)
            .into_iter()
            .find(|p| {
                p.extension().is_some_and(|e| e.eq_ignore_ascii_case("bin"))
                    && p.file_name()
                        .map(|n| n.to_string_lossy().to_ascii_lowercase().contains("ggml"))
                        .unwrap_or(false)
            })
            .or_else(|| {
                collect_files(&dir, 3)
                    .into_iter()
                    .find(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("bin")))
            })
        {
            return Ok(found);
        }
    }
    Err(AppError::Config(
        "no whisper.cpp model (*.bin) found under <modelRoot>/stt; set voice.sttModel or \
         SLATE_WHISPER_MODEL"
            .into(),
    ))
}

/// Resolve the local whisper.cpp executable (`SLATE_WHISPER_BIN`, `<modelRoot>/bin`, PATH).
pub fn resolve_whisper_binary(config: &VoiceConfig) -> Result<PathBuf, AppError> {
    find_executable(
        "SLATE_WHISPER_BIN",
        &["whisper-cli.exe", "whisper-cli", "main.exe", "main"],
        config.model_root.as_deref(),
    )
    .ok_or_else(|| {
        AppError::Config(
            "whisper.cpp executable not found; install `whisper-cli` on PATH, place it in \
             <modelRoot>/bin, or set SLATE_WHISPER_BIN"
                .into(),
        )
    })
}

/// Production STT backend backed by a local whisper.cpp CLI.
pub struct WhisperCppStt {
    binary: PathBuf,
    model: PathBuf,
    acceleration: AccelBackend,
    timeout: Duration,
}

impl WhisperCppStt {
    pub fn resolve(config: &VoiceConfig) -> Result<Self, AppError> {
        validate_engine(&config.stt_engine)?;
        let binary = resolve_whisper_binary(config)?;
        let model = resolve_whisper_model(config)?;
        let acceleration = AccelCapabilities::probe().preferred_stt();
        Ok(Self {
            binary,
            model,
            acceleration,
            timeout: WHISPER_TIMEOUT,
        })
    }

    pub fn from_paths(binary: PathBuf, model: PathBuf, acceleration: AccelBackend) -> Self {
        Self {
            binary,
            model,
            acceleration,
            timeout: WHISPER_TIMEOUT,
        }
    }

    fn run_once(&self, wav: &Path, use_gpu: bool) -> Result<String, AppError> {
        let mut args = vec![
            "-m".to_string(),
            self.model.to_string_lossy().into_owned(),
            "-f".to_string(),
            wav.to_string_lossy().into_owned(),
            "-nt".to_string(),
            "-l".to_string(),
            "en".to_string(),
        ];
        if !use_gpu {
            // whisper.cpp's explicit CPU-only switch; also the safe fallback path.
            args.push("-ng".to_string());
        }
        let output = run_process_capture(&self.binary, &args, self.timeout, "whisper.cpp")?;
        if !output.status_success {
            return Err(AppError::Internal(format!(
                "whisper.cpp exited with {}: {}",
                output.status,
                tail(&output.stderr, &output.stdout, 400)
            )));
        }
        Ok(parse_whisper_output(&output.stdout))
    }
}

impl SttBackend for WhisperCppStt {
    fn transcribe(&self, pcm_16k: &[f32]) -> Result<String, AppError> {
        if pcm_16k.is_empty() {
            return Ok(String::new());
        }
        // The whisper.cpp CLI takes a WAV path. Keep the scratch file in the OS temp dir and
        // delete it immediately after the process exits (never in app data/conversation dirs).
        let mut file = tempfile::Builder::new()
            .prefix("slate-voice-stt-")
            .suffix(".wav")
            .tempfile()
            .map_err(|e| AppError::Io(format!("create voice temp file: {e}")))?;
        write_wav_pcm16(&mut file, pcm_16k, SAMPLE_RATE_16K)?;
        file.flush()?;
        let path = file.path().to_path_buf();

        let use_gpu = !matches!(self.acceleration, AccelBackend::Cpu);
        let first = self.run_once(&path, use_gpu);
        let result = match first {
            Ok(text) => Ok(text),
            Err(err) if use_gpu => {
                log::warn!("whisper.cpp GPU attempt failed ({err}); retrying on CPU without GPU");
                self.run_once(&path, false)
            }
            Err(err) => Err(err),
        };
        drop(file);
        result
    }

    fn description(&self) -> String {
        format!(
            "whisper.cpp ({}, {})",
            self.acceleration.as_str(),
            self.model.display()
        )
    }
}

/// Write a 16-bit mono RIFF/WAVE file from float PCM.
pub fn write_wav_pcm16(
    writer: &mut impl Write,
    pcm: &[f32],
    sample_rate: u32,
) -> Result<(), AppError> {
    let data_len = (pcm.len() * 2) as u32;
    let riff_len = 36u32.saturating_add(data_len);
    writer.write_all(b"RIFF")?;
    writer.write_all(&riff_len.to_le_bytes())?;
    writer.write_all(b"WAVE")?;
    writer.write_all(b"fmt ")?;
    writer.write_all(&16u32.to_le_bytes())?;
    writer.write_all(&1u16.to_le_bytes())?; // PCM
    writer.write_all(&1u16.to_le_bytes())?; // mono
    writer.write_all(&sample_rate.to_le_bytes())?;
    writer.write_all(&(sample_rate * 2).to_le_bytes())?; // byte rate
    writer.write_all(&2u16.to_le_bytes())?; // block align
    writer.write_all(&16u16.to_le_bytes())?; // bits per sample
    writer.write_all(b"data")?;
    writer.write_all(&data_len.to_le_bytes())?;
    for &sample in pcm {
        let s = f32_to_i16(sample);
        writer.write_all(&s.to_le_bytes())?;
    }
    Ok(())
}

pub fn f32_to_i16(sample: f32) -> i16 {
    if !sample.is_finite() {
        return 0;
    }
    (sample.clamp(-1.0, 1.0) * i16::MAX as f32).round() as i16
}

/// Extract plain transcription text from whisper.cpp stdout, ignoring diagnostics and
/// timestamp brackets. Keeps order and collapses whitespace.
pub fn parse_whisper_output(stdout: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    for raw in stdout.lines() {
        let mut line = raw.trim();
        if line.is_empty() {
            continue;
        }
        // Timestamped segments: `[00:00:00.000 --> 00:00:02.000]   hello`.
        if line.starts_with('[') {
            if let Some(end) = line.find(']') {
                line = line[end + 1..].trim();
            } else {
                continue;
            }
        }
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("whisper_")
            || lower.starts_with("ggml_")
            || lower.starts_with("main:")
            || lower.starts_with("system_info")
            || lower.starts_with("load_backend")
            || lower.starts_with("error:")
            || lower.starts_with("warning:")
            || lower.starts_with("use ")
            || lower.starts_with("output_txt")
            || lower.starts_with("failed to")
        {
            continue;
        }
        if !line.is_empty() {
            parts.push(line.split_whitespace().collect::<Vec<_>>().join(" "));
        }
    }
    parts.join(" ").trim().to_string()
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
    speech_ms: u32,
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
            } else {
                self.above_ms = 0;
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
        } else {
            self.below_ms = self.below_ms.saturating_add(ms);
        }
        let hangover = self.below_ms >= self.hangover_ms;
        let capped = self.speech_ms >= self.max_segment_ms;
        if hangover || capped {
            let audio = std::mem::take(&mut self.buffer);
            let enough = self.speech_ms >= self.min_speech_ms;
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

// ---------------------------------------------------------------------------------------------
// Subprocess helper
// ---------------------------------------------------------------------------------------------

struct ProcessOutput {
    status_success: bool,
    status: String,
    stdout: String,
    stderr: String,
}

fn run_process_capture(
    program: &Path,
    args: &[String],
    timeout: Duration,
    label: &str,
) -> Result<ProcessOutput, AppError> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            AppError::Config(format!(
                "failed to launch {label} ({}): {e}",
                program.display()
            ))
        })?;
    let mut stdout_pipe = child
        .stdout
        .take()
        .ok_or_else(|| AppError::Internal(format!("{label}: no stdout pipe")))?;
    let mut stderr_pipe = child
        .stderr
        .take()
        .ok_or_else(|| AppError::Internal(format!("{label}: no stderr pipe")))?;
    let stdout_handle = thread::spawn(move || {
        let mut s = String::new();
        let _ = stdout_pipe.read_to_string(&mut s);
        s
    });
    let stderr_handle = thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr_pipe.read_to_string(&mut s);
        s
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(AppError::Internal(format!(
                        "{label} timed out after {}s",
                        timeout.as_secs()
                    )));
                }
                thread::sleep(Duration::from_millis(10));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(AppError::Internal(format!("{label} wait failed: {e}")));
            }
        }
    };
    let stdout = stdout_handle.join().unwrap_or_default();
    let stderr = stderr_handle.join().unwrap_or_default();
    Ok(ProcessOutput {
        status_success: status.success(),
        status: status.to_string(),
        stdout,
        stderr,
    })
}

fn tail(stderr: &str, stdout: &str, max: usize) -> String {
    let combined = if !stderr.trim().is_empty() {
        stderr.trim()
    } else {
        stdout.trim()
    };
    if combined.len() <= max {
        return combined.to_string();
    }
    let mut start = combined.len() - max;
    while !combined.is_char_boundary(start) && start < combined.len() {
        start += 1;
    }
    combined[start..].to_string()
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
        // 300 ms silence → no speech
        assert!(matches!(vad.feed(&silence), VadUpdate::Idle));
        // A couple of voiced frames start speech.
        let mut started = false;
        for _ in 0..3 {
            if matches!(vad.feed(&speech), VadUpdate::SpeechStarted) {
                started = true;
                break;
            }
        }
        assert!(started, "speech should start after debounce");
        assert!(vad.is_speaking());
        // Keep talking briefly, then 700 ms silence ends the segment.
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
    fn writes_valid_wav_header() {
        let mut bytes = Vec::new();
        write_wav_pcm16(&mut bytes, &[0.0, 0.5, -0.5], 16_000).unwrap();
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(&bytes[8..12], b"WAVE");
        assert_eq!(&bytes[36..40], b"data");
        assert_eq!(bytes.len(), 44 + 6);
        let data_len = u32::from_le_bytes(bytes[40..44].try_into().unwrap());
        assert_eq!(data_len, 6);
    }

    #[test]
    fn parses_whisper_cli_stdout() {
        let out = "whisper_init_from_file_with_params_no_state: loading\n\
                   [00:00:00.000 --> 00:00:01.200]   Hello   world.\n\
                   [00:00:01.200 --> 00:00:02.000] How are you?\n";
        assert_eq!(parse_whisper_output(out), "Hello world. How are you?");
        assert_eq!(parse_whisper_output("   \nwhisper_model_load: ok\n"), "");
    }

    #[test]
    fn validates_local_stt_engines_only() {
        assert!(validate_engine("whisper").is_ok());
        assert!(validate_engine("Whisper-CPP").is_ok());
        assert!(validate_engine("deepgram").is_err());
        assert!(validate_engine("openai-whisper").is_err());
    }

    #[test]
    fn safe_join_blocks_escape() {
        let root = Path::new("root");
        assert!(safe_join(root, Path::new("../secret.bin")).is_none());
        assert!(safe_join(root, Path::new("stt/model.bin")).is_some());
    }

    #[test]
    fn resolves_models_from_model_root() {
        let dir = tempfile::tempdir().unwrap();
        let whisper = dir.path().join("stt").join("whisper");
        fs::create_dir_all(&whisper).unwrap();
        let model = whisper.join("ggml-base.en.bin");
        fs::write(&model, b"not-a-real-model").unwrap();
        let cfg = VoiceConfig {
            model_root: Some(dir.path().to_path_buf()),
            ..VoiceConfig::default()
        };
        assert_eq!(resolve_whisper_model(&cfg).unwrap(), model);
        let explicit = VoiceConfig {
            stt_model: Some("stt/whisper/ggml-base.en.bin".into()),
            ..cfg
        };
        assert_eq!(resolve_whisper_model(&explicit).unwrap(), model);
    }
}
