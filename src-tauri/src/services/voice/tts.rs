//! Text-to-speech backend (Session 7).
//!
//! Local-first ONNX/Piper-class pipeline:
//! - [`discover_voices`] scans `<modelRoot>/tts` for Piper `.onnx` voices + `.onnx.json` configs;
//! - [`PiperTts`] runs a local Piper executable as a streaming child process (`--output_raw`,
//!   capability-probed CUDA flag when available, CPU-safe fallback) and resamples its PCM16
//!   stream to the 24 kHz mono contract;
//! - [`AudioChunkEmitter`] turns that stream into `AudioChunk` frames ≤ 32 KB base64 payloads.
//!
//! No cloud TTS is reachable from this module. The backend is isolated behind [`TtsBackend`] so a
//! native ONNX runner (Kokoro/Chatterbox) can replace the subprocess adapter later.

use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine as _;
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use crate::models::{AudioChunk, VoiceOption};
use crate::services::voice::stt::{LinearResampler, f32_to_i16};
use crate::services::voice::{
    AccelBackend, AccelCapabilities, VoiceConfig, collect_files, env_override_path,
    find_executable, safe_join,
};

pub const SAMPLE_RATE_24K: u32 = 24_000;
/// 12,000 mono i16 samples = 24 KB raw = exactly 32,000 base64 characters (≤ 32 KB payload).
pub const MAX_CHUNK_SAMPLES: usize = 12_000;
const DSP_CALLBACK_FRAMES: usize = 2_400; // 100 ms at 24 kHz
const DEFAULT_PIPER_SAMPLE_RATE: u32 = 22_050;
const TTS_TIMEOUT_BASE: Duration = Duration::from_secs(45);

/// Local TTS backend. `speak` streams 24 kHz mono PCM16 to `on_pcm24` until complete or
/// `cancel` is triggered.
pub trait TtsBackend: Send + Sync {
    fn speak(
        &self,
        text: &str,
        cancel: &CancellationToken,
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError>;

    fn description(&self) -> String;
}

/// Accept only local Piper-class engine ids; cloud TTS engines are refused.
pub fn validate_engine(engine: &str) -> Result<(), AppError> {
    let normalized = engine.trim().to_ascii_lowercase();
    if matches!(
        normalized.as_str(),
        "piper" | "piper-onnx" | "onnx-piper" | "piper-cli" | "local-piper"
    ) {
        Ok(())
    } else {
        Err(AppError::Config(format!(
            "unsupported TTS engine `{engine}`; only local Piper ONNX voices are available"
        )))
    }
}

/// A streamed TTS chunker that guarantees the `AudioChunk` contract: 24 kHz mono PCM16LE,
/// monotonic `seq`, payload base64 ≤ 32 KB, and `is_last` on the final frame (including an
/// empty final frame when the engine produced no audio).
pub struct AudioChunkEmitter {
    seq: u32,
    pending: Vec<i16>,
    finished: bool,
}

impl AudioChunkEmitter {
    pub fn new() -> Self {
        Self {
            seq: 0,
            pending: Vec::with_capacity(MAX_CHUNK_SAMPLES + 1),
            finished: false,
        }
    }

    pub fn push(&mut self, pcm: &[i16], emit: &mut dyn FnMut(AudioChunk)) {
        if self.finished {
            return;
        }
        self.pending.extend_from_slice(pcm);
        // Hold at least one sample back so the eventually-final chunk can be marked `is_last`.
        while self.pending.len() > MAX_CHUNK_SAMPLES {
            let chunk: Vec<i16> = self.pending.drain(..MAX_CHUNK_SAMPLES).collect();
            let chunk = self.next_chunk(&chunk, false);
            emit(chunk);
        }
    }

    pub fn finish(&mut self, emit: &mut dyn FnMut(AudioChunk)) {
        if self.finished {
            return;
        }
        self.finished = true;
        let pending = std::mem::take(&mut self.pending);
        let chunk = self.next_chunk(&pending, true);
        emit(chunk);
    }

    fn next_chunk(&mut self, samples: &[i16], is_last: bool) -> AudioChunk {
        let mut bytes = Vec::with_capacity(samples.len() * 2);
        for &s in samples {
            bytes.extend_from_slice(&s.to_le_bytes());
        }
        let chunk = AudioChunk {
            seq: self.seq,
            pcm_base64: base64::engine::general_purpose::STANDARD.encode(bytes),
            sample_rate: SAMPLE_RATE_24K,
            channels: 1,
            is_last,
        };
        self.seq = self.seq.saturating_add(1);
        chunk
    }
}

impl Default for AudioChunkEmitter {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------------------------
// Voice discovery + path resolution
// ---------------------------------------------------------------------------------------------

fn adjacent_config(model: &Path) -> Option<PathBuf> {
    let mut os = model.as_os_str().to_os_string();
    os.push(".json");
    let with_json = PathBuf::from(os);
    if with_json.is_file() {
        return Some(with_json);
    }
    let replaced = model.with_extension("json");
    if replaced.is_file() {
        return Some(replaced);
    }
    None
}

fn read_voice_metadata(config_path: &Path) -> (u32, Option<String>) {
    let text = fs::read_to_string(config_path).unwrap_or_default();
    let value: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .unwrap_or(serde_json::Value::Null);
    let sample_rate = value
        .pointer("/audio/sample_rate")
        .and_then(|v| v.as_u64())
        .map(|v| v.clamp(8_000, 96_000) as u32)
        .unwrap_or(DEFAULT_PIPER_SAMPLE_RATE);
    let language = value
        .pointer("/language/code")
        .and_then(|v| v.as_str())
        .or_else(|| value.pointer("/espeak/voice").and_then(|v| v.as_str()))
        .or_else(|| value.pointer("/espeak/language").and_then(|v| v.as_str()))
        .map(str::to_string);
    (sample_rate, language)
}

/// Scan `<modelRoot>/tts` for local Piper voices (`.onnx` + adjacent `.json` config).
/// Deterministic order by id. An absent root yields an empty list, never an error.
pub fn discover_voices(root: Option<&Path>, engine_filter: Option<&str>) -> Vec<VoiceOption> {
    let Some(root) = root else {
        return Vec::new();
    };
    if let Some(filter) = engine_filter.map(str::trim).filter(|s| !s.is_empty())
        && validate_engine(filter).is_err()
    {
        return Vec::new();
    }
    let tts_root = root.join("tts");
    let mut found: BTreeMap<String, VoiceOption> = BTreeMap::new();
    for model in collect_files(&tts_root, 5) {
        if !model
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("onnx"))
        {
            continue;
        }
        let Some(config) = adjacent_config(&model) else {
            continue;
        };
        let Ok(rel) = model.strip_prefix(&tts_root) else {
            continue;
        };
        let id = rel.with_extension("").to_string_lossy().replace('\\', "/");
        let name = model
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| id.clone());
        let (sample_rate, language) = read_voice_metadata(&config);
        found.insert(
            id.clone(),
            VoiceOption {
                id,
                name,
                engine: "piper".into(),
                language,
                sample_rate,
            },
        );
    }
    found.into_values().collect()
}

/// Resolve the local piper executable (`SLATE_PIPER_BIN`, `<modelRoot>/bin`, PATH).
pub fn resolve_piper_binary(config: &VoiceConfig) -> Result<PathBuf, AppError> {
    find_executable(
        "SLATE_PIPER_BIN",
        &["piper.exe", "piper", "piper-cli.exe", "piper-cli"],
        config.model_root.as_deref(),
    )
    .ok_or_else(|| {
        AppError::Config(
            "piper executable not found; install `piper` on PATH, place it in \
             <modelRoot>/bin, or set SLATE_PIPER_BIN"
                .into(),
        )
    })
}

fn first_onnx_in_dir(dir: &Path) -> Option<PathBuf> {
    collect_files(dir, 1).into_iter().find(|p| {
        p.extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("onnx"))
    })
}

/// Resolve `(model.onnx, model.onnx.json)` for the selected voice. Never accepts absolute
/// paths from settings; env overrides (`SLATE_PIPER_MODEL`/`SLATE_PIPER_CONFIG`) may.
pub fn resolve_voice_files(config: &VoiceConfig) -> Result<(PathBuf, PathBuf), AppError> {
    let root = config.model_root.as_ref();
    let selected = config
        .voice_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let model = if let Some(voice) = selected {
        let root = root.ok_or_else(|| {
            AppError::Config(
                "no model root is configured; set Settings -> Models folder (modelRoot) or \
                 SLATE_MODEL_ROOT"
                    .into(),
            )
        })?;
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(p) = safe_join(root, &Path::new("tts").join(voice)) {
            candidates.push(p);
        }
        if let Some(p) = safe_join(root, Path::new(voice)) {
            candidates.push(p);
        }
        let mut expanded = Vec::new();
        for candidate in candidates {
            if candidate.is_file() {
                expanded.push(candidate.clone());
            }
            if !candidate
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("onnx"))
            {
                let with_ext = candidate.with_extension("onnx");
                if with_ext.is_file() {
                    expanded.push(with_ext);
                }
            }
            if candidate.is_dir()
                && let Some(inner) = first_onnx_in_dir(&candidate)
            {
                expanded.push(inner);
            }
        }
        expanded.into_iter().find(|p| p.is_file()).ok_or_else(|| {
            AppError::Config(format!(
                "TTS voice `{voice}` was not found under the configured model root ({})",
                root.display()
            ))
        })?
    } else if let Some(path) = env_override_path("SLATE_PIPER_MODEL") {
        if !path.is_file() {
            return Err(AppError::Config(format!(
                "SLATE_PIPER_MODEL does not point to a file: {}",
                path.display()
            )));
        }
        path
    } else {
        let root = root.ok_or_else(|| {
            AppError::Config(
                "no model root is configured; set Settings -> Models folder (modelRoot) or \
                 SLATE_MODEL_ROOT, or set SLATE_PIPER_MODEL"
                    .into(),
            )
        })?;
        discover_voices(Some(root), None)
            .into_iter()
            .find_map(|v| {
                let p = root.join("tts").join(format!("{}.onnx", v.id));
                if p.is_file() {
                    Some(p)
                } else {
                    let p2 = root.join("tts").join(&v.id);
                    p2.is_file().then_some(p2)
                }
            })
            .ok_or_else(|| {
                AppError::Config(
                    "no local Piper voice (*.onnx + .onnx.json) found under <modelRoot>/tts; \
                     add a voice or set SLATE_PIPER_MODEL"
                        .into(),
                )
            })?
    };

    let config_path = if let Some(explicit) = env_override_path("SLATE_PIPER_CONFIG") {
        if !explicit.is_file() {
            return Err(AppError::Config(format!(
                "SLATE_PIPER_CONFIG does not point to a file: {}",
                explicit.display()
            )));
        }
        explicit
    } else {
        adjacent_config(&model).ok_or_else(|| {
            AppError::Config(format!(
                "Piper voice config is missing for {} (expected <model>.onnx.json)",
                model.display()
            ))
        })?
    };
    Ok((model, config_path))
}

// ---------------------------------------------------------------------------------------------
// Piper adapter
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct PiperCli {
    output_raw_flag: String,
    cuda_flag: Option<String>,
}

pub struct PiperTts {
    binary: PathBuf,
    model: PathBuf,
    config: PathBuf,
    sample_rate: u32,
    acceleration: AccelBackend,
    cli: PiperCli,
}

impl PiperTts {
    pub fn resolve(config: &VoiceConfig) -> Result<Self, AppError> {
        validate_engine(&config.tts_engine)?;
        let binary = resolve_piper_binary(config)?;
        let (model, voice_config) = resolve_voice_files(config)?;
        let (sample_rate, _) = read_voice_metadata(&voice_config);
        let capabilities = AccelCapabilities::probe();
        let acceleration = capabilities.preferred_tts();
        if matches!(acceleration, AccelBackend::DirectMl) {
            // Piper's CLI exposes CUDA explicitly; DirectML is reported by the probe but the
            // safe path is CPU/no-flag rather than passing an unsupported flag.
            log::info!("voice: DirectML runtime detected; piper will use its default provider");
        }
        let cli = probe_piper_cli(&binary);
        Ok(Self {
            binary,
            model,
            config: voice_config,
            sample_rate,
            acceleration,
            cli,
        })
    }

    pub fn from_paths(
        binary: PathBuf,
        model: PathBuf,
        config: PathBuf,
        sample_rate: u32,
        acceleration: AccelBackend,
        cli: Option<(String, Option<String>)>,
    ) -> Self {
        let cli = match cli {
            Some((output_flag, cuda_flag)) => PiperCli {
                output_raw_flag: output_flag,
                cuda_flag,
            },
            None => PiperCli {
                output_raw_flag: "--output_raw".into(),
                cuda_flag: Some("--use_cuda".into()),
            },
        };
        Self {
            binary,
            model,
            config,
            sample_rate,
            acceleration,
            cli,
        }
    }

    fn args(&self, with_gpu: bool) -> Vec<String> {
        let mut args = vec![
            "--model".to_string(),
            self.model.to_string_lossy().into_owned(),
            "--config".to_string(),
            self.config.to_string_lossy().into_owned(),
            self.cli.output_raw_flag.clone(),
        ];
        if with_gpu && let Some(flag) = &self.cli.cuda_flag {
            args.push(flag.clone());
        }
        args
    }

    fn timeout_for(&self, text: &str) -> Duration {
        let extra = Duration::from_millis((text.chars().count() as u64).saturating_mul(80));
        (TTS_TIMEOUT_BASE + extra).min(Duration::from_secs(180))
    }
}

impl TtsBackend for PiperTts {
    fn speak(
        &self,
        text: &str,
        cancel: &CancellationToken,
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        if text.trim().is_empty() {
            return Ok(());
        }
        let timeout = self.timeout_for(text);
        let gpu_flag = if matches!(self.acceleration, AccelBackend::Cuda) {
            self.cli.cuda_flag.as_ref()
        } else {
            None
        };
        if gpu_flag.is_some() {
            let args = self.args(true);
            let run = run_piper_stream(
                &self.binary,
                &args,
                text,
                cancel,
                timeout,
                self.sample_rate,
                on_pcm24,
            )?;
            if run.success {
                return Ok(());
            }
            if cancel.is_cancelled() {
                return Err(AppError::StreamAborted("voice cancelled".into()));
            }
            if run.produced_audio {
                return Err(AppError::Internal(format!(
                    "piper failed after audio started ({}): {}",
                    run.status,
                    tail(&run.stderr, 400)
                )));
            }
            log::warn!(
                "piper GPU attempt failed ({}); retrying on CPU: {}",
                run.status,
                tail(&run.stderr, 200)
            );
        }
        let args = self.args(false);
        let run = run_piper_stream(
            &self.binary,
            &args,
            text,
            cancel,
            timeout,
            self.sample_rate,
            on_pcm24,
        )?;
        if run.success {
            Ok(())
        } else {
            Err(AppError::Internal(format!(
                "piper exited with {}: {}",
                run.status,
                tail(&run.stderr, 400)
            )))
        }
    }

    fn description(&self) -> String {
        format!(
            "piper ({}, {} Hz, {})",
            self.acceleration.as_str(),
            self.sample_rate,
            self.model.display()
        )
    }
}

fn tail(text: &str, max: usize) -> String {
    let trimmed = text.trim();
    if trimmed.len() <= max {
        return trimmed.to_string();
    }
    let mut start = trimmed.len() - max;
    while !trimmed.is_char_boundary(start) && start < trimmed.len() {
        start += 1;
    }
    trimmed[start..].to_string()
}

fn run_help_text(binary: &Path) -> String {
    let mut child = match Command::new(binary)
        .arg("--help")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(c) => c,
        Err(_) => return String::new(),
    };
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let out_handle = thread::spawn(move || {
        let mut s = String::new();
        if let Some(p) = out_pipe.as_mut() {
            let _ = p.read_to_string(&mut s);
        }
        s
    });
    let err_handle = thread::spawn(move || {
        let mut s = String::new();
        if let Some(p) = err_pipe.as_mut() {
            let _ = p.read_to_string(&mut s);
        }
        s
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if started.elapsed() > Duration::from_secs(2) {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                thread::sleep(Duration::from_millis(10));
            }
            Err(_) => break,
        }
    }
    let mut text = out_handle.join().unwrap_or_default();
    text.push('\n');
    text.push_str(&err_handle.join().unwrap_or_default());
    text
}

fn probe_piper_cli(binary: &Path) -> PiperCli {
    let help = run_help_text(binary).to_ascii_lowercase();
    let output_raw_flag = if help.contains("--output-raw") {
        "--output-raw".to_string()
    } else {
        // Classic rhasspy/piper flag; also the long-standing default when help is localized.
        "--output_raw".to_string()
    };
    let cuda_flag = if help.contains("--cuda") {
        Some("--cuda".to_string())
    } else if help.contains("--use-cuda") {
        Some("--use-cuda".to_string())
    } else if help.contains("--use_cuda") {
        Some("--use_cuda".to_string())
    } else {
        None
    };
    PiperCli {
        output_raw_flag,
        cuda_flag,
    }
}

struct PiperStreamRun {
    success: bool,
    status: String,
    stderr: String,
    produced_audio: bool,
}

struct PcmStreamDecoder {
    resampler: LinearResampler,
    pending_byte: Option<u8>,
    out: Vec<i16>,
    emitted_any: bool,
}

impl PcmStreamDecoder {
    fn new(source_rate: u32) -> Self {
        Self {
            resampler: LinearResampler::new(source_rate, SAMPLE_RATE_24K),
            pending_byte: None,
            out: Vec::with_capacity(DSP_CALLBACK_FRAMES * 2),
            emitted_any: false,
        }
    }

    fn push_bytes(
        &mut self,
        bytes: &[u8],
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        if bytes.is_empty() {
            return Ok(());
        }
        let mut data = Vec::with_capacity(bytes.len() + 1);
        if let Some(b) = self.pending_byte.take() {
            data.push(b);
        }
        data.extend_from_slice(bytes);
        if data.len() % 2 == 1 {
            self.pending_byte = data.pop();
        }
        if data.is_empty() {
            return Ok(());
        }
        let mut mono = Vec::with_capacity(data.len() / 2);
        for pair in data.as_chunks::<2>().0 {
            let s = i16::from_le_bytes([pair[0], pair[1]]);
            mono.push(s as f32 / 32768.0);
        }
        let mut resampled = Vec::with_capacity(
            mono.len() * SAMPLE_RATE_24K as usize / self.resampler.from_rate().max(1) as usize + 2,
        );
        self.resampler.process(&mono, |s| resampled.push(s));
        for s in resampled {
            self.out.push(f32_to_i16(s));
        }
        self.emit_full(on_pcm24)
    }

    fn emit_full(
        &mut self,
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        while self.out.len() >= DSP_CALLBACK_FRAMES {
            let chunk: Vec<i16> = self.out.drain(..DSP_CALLBACK_FRAMES).collect();
            self.emitted_any = true;
            on_pcm24(&chunk)?;
        }
        Ok(())
    }

    fn flush(
        &mut self,
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        let mut tail = Vec::new();
        self.resampler.flush(|s| tail.push(f32_to_i16(s)));
        self.out.extend(tail);
        if !self.out.is_empty() {
            let chunk = std::mem::take(&mut self.out);
            self.emitted_any = true;
            on_pcm24(&chunk)?;
        }
        Ok(())
    }

    fn produced_audio(&self) -> bool {
        self.emitted_any || !self.out.is_empty()
    }
}

fn run_piper_stream(
    binary: &Path,
    args: &[String],
    text: &str,
    cancel: &CancellationToken,
    timeout: Duration,
    source_rate: u32,
    on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
) -> Result<PiperStreamRun, AppError> {
    let mut child = Command::new(binary)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            AppError::Config(format!(
                "failed to launch piper ({}): {e}",
                binary.display()
            ))
        })?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(text.as_bytes());
        let _ = stdin.write_all(b"\n");
        // Dropping stdin closes the pipe so piper flushes and exits.
    }
    let mut stdout_pipe = child
        .stdout
        .take()
        .ok_or_else(|| AppError::Internal("piper: no stdout pipe".into()))?;
    let mut stderr_pipe = child
        .stderr
        .take()
        .ok_or_else(|| AppError::Internal("piper: no stderr pipe".into()))?;
    let (tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();
    let stdout_handle = thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match stdout_pipe.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if tx.send(Ok(buf[..n].to_vec())).is_err() {
                        break;
                    }
                }
                Err(e) => {
                    let _ = tx.send(Err(e.to_string()));
                    break;
                }
            }
        }
    });
    let stderr_handle = thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr_pipe.read_to_string(&mut s);
        s
    });

    let mut decoder = PcmStreamDecoder::new(source_rate);
    let started = Instant::now();
    let mut io_error: Option<String> = None;
    loop {
        if cancel.is_cancelled() {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stdout_handle.join();
            let _ = stderr_handle.join();
            return Err(AppError::StreamAborted("voice cancelled".into()));
        }
        if started.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stdout_handle.join();
            let _ = stderr_handle.join();
            return Err(AppError::Internal(format!(
                "piper timed out after {}s",
                timeout.as_secs()
            )));
        }
        match rx.recv_timeout(Duration::from_millis(40)) {
            Ok(Ok(bytes)) => {
                if let Err(e) = decoder.push_bytes(&bytes, on_pcm24) {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = stdout_handle.join();
                    let _ = stderr_handle.join();
                    return Err(e);
                }
            }
            Ok(Err(e)) => {
                io_error = Some(e);
                let _ = child.kill();
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if cancel.is_cancelled() || started.elapsed() > timeout {
                    let _ = child.kill();
                    break child.wait().ok();
                }
                thread::sleep(Duration::from_millis(10));
            }
            Err(_) => break None,
        }
    };
    let _ = stdout_handle.join();
    let stderr = stderr_handle.join().unwrap_or_default();
    if let Some(err) = io_error {
        return Err(AppError::Io(format!("piper output stream failed: {err}")));
    }
    if cancel.is_cancelled() {
        return Err(AppError::StreamAborted("voice cancelled".into()));
    }
    let produced_audio = decoder.produced_audio();
    let success = status.as_ref().is_some_and(|s| s.success());
    if success {
        decoder.flush(on_pcm24)?;
    }
    Ok(PiperStreamRun {
        success,
        status: status
            .map(|s| s.to_string())
            .unwrap_or_else(|| "unknown status".into()),
        stderr,
        produced_audio,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emitter_chunks_respect_contract_and_last_flag() {
        let mut emitter = AudioChunkEmitter::new();
        let mut chunks = Vec::new();
        let pcm: Vec<i16> = (0..MAX_CHUNK_SAMPLES * 2 + 17)
            .map(|i| (i % 3000) as i16)
            .collect();
        emitter.push(&pcm, &mut |c| chunks.push(c));
        emitter.finish(&mut |c| chunks.push(c));
        assert_eq!(chunks.len(), 3);
        for (i, chunk) in chunks.iter().enumerate() {
            assert_eq!(chunk.seq, i as u32);
            assert_eq!(chunk.sample_rate, 24_000);
            assert_eq!(chunk.channels, 1);
            assert_eq!(chunk.is_last, i == chunks.len() - 1);
            assert!(
                chunk.pcm_base64.len() <= 32_000,
                "base64 len {}",
                chunk.pcm_base64.len()
            );
        }
        let first = base64::engine::general_purpose::STANDARD
            .decode(&chunks[0].pcm_base64)
            .unwrap();
        assert_eq!(first.len(), MAX_CHUNK_SAMPLES * 2);
    }

    #[test]
    fn emitter_empty_finish_still_emits_last() {
        let mut emitter = AudioChunkEmitter::new();
        let mut chunks = Vec::new();
        emitter.finish(&mut |c| chunks.push(c));
        assert_eq!(chunks.len(), 1);
        assert!(chunks[0].is_last);
        assert!(chunks[0].pcm_base64.is_empty());
    }

    #[test]
    fn discovers_local_piper_voices() {
        let dir = tempfile::tempdir().unwrap();
        let tts = dir.path().join("tts").join("piper");
        fs::create_dir_all(&tts).unwrap();
        let model = tts.join("en_US-test.onnx");
        fs::write(&model, b"onnx").unwrap();
        fs::write(
            tts.join("en_US-test.onnx.json"),
            r#"{"audio":{"sample_rate":22050},"language":{"code":"en_US"}}"#,
        )
        .unwrap();
        let voices = discover_voices(Some(dir.path()), Some("piper"));
        assert_eq!(voices.len(), 1);
        assert_eq!(voices[0].id, "piper/en_US-test");
        assert_eq!(voices[0].name, "en_US-test");
        assert_eq!(voices[0].engine, "piper");
        assert_eq!(voices[0].language.as_deref(), Some("en_US"));
        assert_eq!(voices[0].sample_rate, 22_050);
        assert!(discover_voices(Some(dir.path()), Some("cloud")).is_empty());
        assert!(discover_voices(None, None).is_empty());
    }

    #[test]
    fn resolves_voice_files() {
        let dir = tempfile::tempdir().unwrap();
        let piper_dir = dir.path().join("tts").join("en_US-test.onnx");
        fs::create_dir_all(piper_dir.parent().unwrap()).unwrap();
        fs::write(&piper_dir, b"onnx").unwrap();
        fs::write(
            piper_dir.with_file_name("en_US-test.onnx.json"),
            r#"{"audio":{"sample_rate":22050}}"#,
        )
        .unwrap();
        let cfg = VoiceConfig {
            model_root: Some(dir.path().to_path_buf()),
            voice_id: Some("en_US-test".into()),
            ..VoiceConfig::default()
        };
        let (model, config) = resolve_voice_files(&cfg).unwrap();
        assert_eq!(model, piper_dir);
        assert_eq!(config, piper_dir.with_file_name("en_US-test.onnx.json"));
        let escape = VoiceConfig {
            voice_id: Some("../secret".into()),
            ..cfg
        };
        assert!(resolve_voice_files(&escape).is_err());
    }

    #[test]
    fn pcm_decoder_resamples_and_handles_odd_bytes() {
        let mut decoder = PcmStreamDecoder::new(22_050);
        let mut chunks = Vec::new();
        let mut on_pcm = |pcm: &[i16]| -> Result<(), AppError> {
            chunks.extend_from_slice(pcm);
            Ok(())
        };
        // 0.2 s of 22050 Hz PCM16, fed in awkward byte chunks.
        let samples: Vec<i16> = (0..4_410).map(|i| ((i * 37) % 20000) as i16).collect();
        let mut bytes = Vec::new();
        for s in samples {
            bytes.extend_from_slice(&s.to_le_bytes());
        }
        for chunk in bytes.chunks(333) {
            decoder.push_bytes(chunk, &mut on_pcm).unwrap();
        }
        decoder.flush(&mut on_pcm).unwrap();
        let expected = (0.2 * 24_000.0) as usize;
        let total = chunks.len();
        assert!((total as i64 - expected as i64).abs() <= 8, "got {total}");
        assert!(decoder.produced_audio());
    }

    #[test]
    fn rejects_cloud_tts_engines() {
        assert!(validate_engine("piper").is_ok());
        assert!(validate_engine("Piper-ONNX").is_ok());
        assert!(validate_engine("elevenlabs").is_err());
        assert!(validate_engine("openai").is_err());
    }
}
