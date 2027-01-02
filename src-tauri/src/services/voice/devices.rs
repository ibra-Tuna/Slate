//! Host audio devices: cpal enumeration, microphone capture and output playback.
//!
//! Capture runs on a dedicated OS thread owning the `cpal::Stream` (WASAPI/CoreAudio/ALSA
//! streams are not assumed `Send` across async runtimes). The stream callback converts native
//! sample formats/channel counts to mono, applies `mic_gain`, resamples to 16 kHz and sends
//! fixed 30 ms frames over a bounded Tokio channel (`try_send`, never blocking audio).
//!
//! Playback (`PcmPlayer`) likewise owns its stream on a thread, resamples 24 kHz TTS PCM16 to
//! the device's output rate before enqueueing, and drains a bounded queue from the realtime
//! callback. `clear()` implements barge-in without dropping the device stream.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use crate::models::VoiceDevice;
use crate::services::voice::stt::{LinearResampler, SAMPLE_RATE_16K};
use crate::services::voice::tts::SAMPLE_RATE_24K;
use crate::services::voice::{FRAME_SAMPLES_16K, MIC_GAIN_MAX};

/// Message from the capture thread to the session actor.
#[derive(Debug, Clone)]
pub enum CaptureMessage {
    /// Mono 16 kHz float PCM, exactly `FRAME_SAMPLES_16K` samples (30 ms).
    Frame(Vec<f32>),
    /// Recoverable/fatal capture stream error to surface as `VoiceEvent::Error`.
    Error(String),
}

// ---------------------------------------------------------------------------------------------
// Enumeration
// ---------------------------------------------------------------------------------------------

fn device_id_string(device: &cpal::Device, fallback_prefix: &str, index: usize) -> String {
    device
        .id()
        .map(|id| id.to_string())
        .unwrap_or_else(|_| format!("{fallback_prefix}-{index}"))
}

fn device_name(device: &cpal::Device) -> String {
    device
        .description()
        .map(|d| d.name().to_string())
        .unwrap_or_else(|_| device.to_string())
}

/// Enumerate host capture devices. A host with no audio stack yields an empty list rather
/// than a hard error so the voice stage can show an honest "no microphone" state.
pub fn list_input_devices() -> Vec<VoiceDevice> {
    let host = cpal::default_host();
    let default_id = host
        .default_input_device()
        .map(|d| device_id_string(&d, "default-input", 0));
    let Ok(devices) = host.input_devices() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (index, device) in devices.enumerate() {
        let id = device_id_string(&device, "input", index);
        let name = device_name(&device);
        let is_default = default_id.as_deref() == Some(id.as_str());
        let (channels, sample_rate) = device
            .default_input_config()
            .map(|c| (c.channels(), c.sample_rate()))
            .unwrap_or((1, 16_000));
        out.push(VoiceDevice {
            id,
            name,
            kind: "input".into(),
            is_default,
            channels,
            sample_rate,
        });
    }
    // Put the default device first for stable pickers.
    out.sort_by_key(|d| !d.is_default);
    out
}

/// Enumerate host playback devices.
pub fn list_output_devices() -> Vec<VoiceDevice> {
    let host = cpal::default_host();
    let default_id = host
        .default_output_device()
        .map(|d| device_id_string(&d, "default-output", 0));
    let Ok(devices) = host.output_devices() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (index, device) in devices.enumerate() {
        let id = device_id_string(&device, "output", index);
        let name = device_name(&device);
        let is_default = default_id.as_deref() == Some(id.as_str());
        let (channels, sample_rate) = device
            .default_output_config()
            .map(|c| (c.channels(), c.sample_rate()))
            .unwrap_or((2, 48_000));
        out.push(VoiceDevice {
            id,
            name,
            kind: "output".into(),
            is_default,
            channels,
            sample_rate,
        });
    }
    out.sort_by_key(|d| !d.is_default);
    out
}

fn find_device(
    host: &cpal::Host,
    requested_id: Option<&str>,
    is_input: bool,
) -> Result<cpal::Device, AppError> {
    let requested = requested_id.map(str::trim).filter(|s| !s.is_empty());
    if let Some(id) = requested {
        let parsed = id
            .parse::<cpal::DeviceId>()
            .map_err(|e| AppError::Config(format!("invalid audio device id `{id}`: {e}")))?;
        if let Some(device) = host.device_by_id(&parsed) {
            let supports = if is_input {
                device.supports_input()
            } else {
                device.supports_output()
            };
            if supports {
                return Ok(device);
            }
            return Err(AppError::Config(format!(
                "audio device `{id}` does not support {}",
                if is_input { "input" } else { "output" }
            )));
        }
        return Err(AppError::Config(format!(
            "audio device `{id}` was not found"
        )));
    }
    let device = if is_input {
        host.default_input_device()
    } else {
        host.default_output_device()
    };
    device.ok_or_else(|| {
        AppError::Config(format!(
            "no {} audio device is available",
            if is_input { "input" } else { "output" }
        ))
    })
}

// ---------------------------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------------------------

/// Stop handle for a running capture thread. Dropping it stops the microphone.
pub struct CaptureHandle {
    stop: Arc<AtomicBool>,
    /// Live microphone gain (f32 bits) shared with the audio callback (CODE-42).
    gain: Arc<AtomicU32>,
    join: Option<JoinHandle<()>>,
}

impl CaptureHandle {
    /// Shared stop flag so the session actor can end capture when it exits on its own.
    pub fn stop_flag(&self) -> Arc<AtomicBool> {
        self.stop.clone()
    }

    /// Update the gain of the running capture stream; picked up by the next audio callback.
    pub fn set_gain(&self, gain: f32) {
        let sanitized = if gain.is_finite() {
            gain.clamp(0.0, MIC_GAIN_MAX)
        } else {
            1.0
        };
        self.gain.store(sanitized.to_bits(), Ordering::SeqCst);
    }

    pub fn stop(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.join.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for CaptureHandle {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.join.take() {
            let _ = handle.join();
        }
    }
}

fn build_input_stream_typed<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    channels: usize,
    sample_rate: u32,
    gain: Arc<AtomicU32>,
    tx: mpsc::Sender<CaptureMessage>,
    err_fn: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<cpal::Stream, AppError>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = channels.max(1);
    let mut resampler = LinearResampler::new(sample_rate, SAMPLE_RATE_16K);
    let mut pending: Vec<f32> = Vec::with_capacity(FRAME_SAMPLES_16K);
    device
        .build_input_stream(
            *config,
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                if data.is_empty() {
                    return;
                }
                // Read the shared gain on every callback so slider moves apply mid-session.
                let gain = f32::from_bits(gain.load(Ordering::Relaxed)).clamp(0.0, MIC_GAIN_MAX);
                let mut mono = Vec::with_capacity(data.len() / channels + 1);
                for frame in data.chunks(channels) {
                    let mut sum = 0.0f32;
                    for &sample in frame {
                        let value: f32 = f32::from_sample(sample);
                        sum += if value.is_finite() { value } else { 0.0 };
                    }
                    mono.push((sum / frame.len() as f32) * gain);
                }
                let mut frames: Vec<Vec<f32>> = Vec::new();
                resampler.process(&mono, |sample| {
                    pending.push(sample);
                    if pending.len() >= FRAME_SAMPLES_16K {
                        frames.push(pending.drain(..FRAME_SAMPLES_16K).collect());
                    }
                });
                for frame in frames {
                    if tx.try_send(CaptureMessage::Frame(frame)).is_err() {
                        // Receiver full or gone: drop the oldest-style frame without blocking.
                        break;
                    }
                }
            },
            err_fn,
            None,
        )
        .map_err(|e| AppError::Config(format!("failed to open microphone stream: {e}")))
}

/// Wait for the audio thread to report readiness. On failure or timeout the stop flag is raised
/// and the caller drops the thread handle instead of joining it, so a stuck driver cannot hang
/// the voice start forever (CODE-43).
fn await_ready<T>(
    ready_rx: std::sync::mpsc::Receiver<Result<T, String>>,
    stop: &Arc<AtomicBool>,
    timeout: Duration,
    timeout_message: &str,
) -> Result<T, AppError> {
    match ready_rx.recv_timeout(timeout) {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(message)) => {
            stop.store(true, Ordering::SeqCst);
            Err(AppError::Config(message))
        }
        Err(_) => {
            stop.store(true, Ordering::SeqCst);
            Err(AppError::Config(timeout_message.to_string()))
        }
    }
}

/// Start cpal capture on `device_id` (or the default input). Returns once the stream is
/// playing; errors surface synchronously as `AppError::Config`.
pub fn start_capture(
    device_id: Option<&str>,
    gain: f32,
    tx: mpsc::Sender<CaptureMessage>,
) -> Result<CaptureHandle, AppError> {
    let stop = Arc::new(AtomicBool::new(false));
    let stop_thread = stop.clone();
    let gain_bits = Arc::new(AtomicU32::new(
        if gain.is_finite() {
            gain.clamp(0.0, MIC_GAIN_MAX)
        } else {
            1.0
        }
        .to_bits(),
    ));
    let gain_thread = gain_bits.clone();
    let requested = device_id.map(str::to_string);
    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();
    let join = thread::Builder::new()
        .name("slate-voice-capture".into())
        .spawn(move || {
            let setup = (|| -> Result<cpal::Stream, AppError> {
                let host = cpal::default_host();
                let device = find_device(&host, requested.as_deref(), true)?;
                let supported = device.default_input_config().map_err(|e| {
                    AppError::Config(format!("microphone has no usable input format: {e}"))
                })?;
                let sample_format = supported.sample_format();
                let config: cpal::StreamConfig = supported.config();
                let channels = config.channels as usize;
                let sample_rate = config.sample_rate;
                let err_tx = tx.clone();
                let err_fn = move |err: cpal::Error| {
                    match err.kind() {
                        cpal::ErrorKind::Xrun
                        | cpal::ErrorKind::DeviceChanged
                        | cpal::ErrorKind::DeviceBusy
                        | cpal::ErrorKind::RealtimeDenied => {
                            // WASAPI/USB microphones commonly report an overrun/route change while
                            // the stream keeps delivering audio; killing the session here would
                            // drop the microphone on a single glitch.
                            log::warn!("voice capture stream transient error (continuing): {err}");
                        }
                        _ => {
                            log::warn!("voice capture stream error: {err}");
                            let _ = err_tx.try_send(CaptureMessage::Error(format!(
                                "microphone stream error: {err}"
                            )));
                        }
                    }
                };
                match sample_format {
                    SampleFormat::F32 => build_input_stream_typed::<f32>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain_thread.clone(),
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::I16 => build_input_stream_typed::<i16>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain_thread.clone(),
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::U16 => build_input_stream_typed::<u16>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain_thread.clone(),
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::I32 => build_input_stream_typed::<i32>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain_thread.clone(),
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::U32 => build_input_stream_typed::<u32>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain_thread.clone(),
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::I8 => build_input_stream_typed::<i8>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain_thread.clone(),
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::U8 => build_input_stream_typed::<u8>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain_thread.clone(),
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::F64 => build_input_stream_typed::<f64>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain_thread.clone(),
                        tx.clone(),
                        err_fn,
                    ),
                    other => Err(AppError::Config(format!(
                        "unsupported microphone sample format: {other:?}"
                    ))),
                }
            })();
            let stream = match setup {
                Ok(stream) => stream,
                Err(e) => {
                    let _ = ready_tx.send(Err(e.message().to_string()));
                    return;
                }
            };
            // The caller may have timed out while the device was opening: close it straight away.
            if stop_thread.load(Ordering::SeqCst) {
                drop(stream);
                return;
            }
            if let Err(e) = stream.play() {
                let _ = ready_tx.send(Err(format!("failed to start microphone: {e}")));
                return;
            }
            if ready_tx.send(Ok(())).is_err() || stop_thread.load(Ordering::SeqCst) {
                drop(stream);
                return;
            }
            while !stop_thread.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(20));
            }
            drop(stream);
        })
        .map_err(|e| AppError::Internal(format!("spawn capture thread: {e}")))?;

    await_ready(
        ready_rx,
        &stop,
        Duration::from_secs(5),
        "timed out opening the microphone audio stream",
    )?;
    Ok(CaptureHandle {
        stop,
        gain: gain_bits,
        join: Some(join),
    })
}

// ---------------------------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------------------------

struct OutputState {
    queue: Arc<Mutex<VecDeque<f32>>>,
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
    device_rate: u32,
    resampler: Mutex<LinearResampler>,
}

/// Maximum playback backlog kept in the device queue (about 10 seconds at the device rate).
pub const PLAYBACK_QUEUE_SECONDS: usize = 10;
/// How long the producer sleeps between room checks when the playback queue is full.
const QUEUE_WAIT_STEP: Duration = Duration::from_millis(5);

/// cpal output player that accepts streamed 24 kHz mono PCM16. `clear()` drops queued audio
/// immediately (barge-in) while keeping the device stream open.
pub struct PcmPlayer {
    state: OutputState,
}

impl PcmPlayer {
    /// Open the output stream. `on_error` is called if the device stream reports an error after
    /// it started so the voice window can tell the user replies cannot be heard (CODE-40).
    pub fn start(
        device_id: Option<&str>,
        on_error: impl Fn(String) + Send + Sync + 'static,
    ) -> Result<Self, AppError> {
        let on_error: Arc<dyn Fn(String) + Send + Sync> = Arc::new(on_error);
        let queue: Arc<Mutex<VecDeque<f32>>> = Arc::new(Mutex::new(VecDeque::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let paused = Arc::new(AtomicBool::new(false));
        let queue_thread = queue.clone();
        let stop_thread = stop.clone();
        let paused_thread = paused.clone();
        let requested = device_id.map(str::to_string);
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<u32, String>>();
        let join = thread::Builder::new()
            .name("slate-voice-playback".into())
            .spawn(move || {
                let setup = (|| -> Result<(cpal::Stream, u32), AppError> {
                    let host = cpal::default_host();
                    let device = find_device(&host, requested.as_deref(), false)?;
                    let supported = device.default_output_config().map_err(|e| {
                        AppError::Config(format!("speaker has no usable output format: {e}"))
                    })?;
                    let sample_format = supported.sample_format();
                    let config: cpal::StreamConfig = supported.config();
                    let channels = config.channels as usize;
                    let device_rate = config.sample_rate;
                    let stream = match sample_format {
                        SampleFormat::F32 => build_output_stream_typed::<f32>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                            paused_thread.clone(),
                            on_error.clone(),
                        ),
                        SampleFormat::I16 => build_output_stream_typed::<i16>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                            paused_thread.clone(),
                            on_error.clone(),
                        ),
                        SampleFormat::U16 => build_output_stream_typed::<u16>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                            paused_thread.clone(),
                            on_error.clone(),
                        ),
                        SampleFormat::I32 => build_output_stream_typed::<i32>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                            paused_thread.clone(),
                            on_error.clone(),
                        ),
                        SampleFormat::U32 => build_output_stream_typed::<u32>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                            paused_thread.clone(),
                            on_error.clone(),
                        ),
                        SampleFormat::I8 => build_output_stream_typed::<i8>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                            paused_thread.clone(),
                            on_error.clone(),
                        ),
                        SampleFormat::U8 => build_output_stream_typed::<u8>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                            paused_thread.clone(),
                            on_error.clone(),
                        ),
                        SampleFormat::F64 => build_output_stream_typed::<f64>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                            paused_thread.clone(),
                            on_error.clone(),
                        ),
                        other => Err(AppError::Config(format!(
                            "unsupported speaker sample format: {other:?}"
                        ))),
                    }?;
                    Ok((stream, device_rate))
                })();
                let (stream, device_rate) = match setup {
                    Ok(pair) => pair,
                    Err(e) => {
                        let _ = ready_tx.send(Err(e.message().to_string()));
                        return;
                    }
                };
                // Closed by a timed-out caller: release the device straight away (CODE-43).
                if stop_thread.load(Ordering::SeqCst) {
                    drop(stream);
                    return;
                }
                if let Err(e) = stream.play() {
                    let _ = ready_tx.send(Err(format!("failed to start speaker: {e}")));
                    return;
                }
                if ready_tx.send(Ok(device_rate)).is_err() || stop_thread.load(Ordering::SeqCst) {
                    drop(stream);
                    return;
                }
                while !stop_thread.load(Ordering::Relaxed) {
                    thread::sleep(Duration::from_millis(20));
                }
                drop(stream);
            })
            .map_err(|e| AppError::Internal(format!("spawn playback thread: {e}")))?;

        let device_rate = await_ready(
            ready_rx,
            &stop,
            Duration::from_secs(5),
            "timed out opening the speaker audio stream",
        )?;
        Ok(Self {
            state: OutputState {
                queue,
                stop,
                paused,
                join: Some(join),
                device_rate,
                resampler: Mutex::new(LinearResampler::new(SAMPLE_RATE_24K, device_rate)),
            },
        })
    }

    fn resample(&self, pcm_24k: &[i16]) -> Vec<f32> {
        let input: Vec<f32> = pcm_24k.iter().map(|&s| s as f32 / 32768.0).collect();
        let mut resampled = Vec::with_capacity(input.len() + 8);
        let mut resampler = match self.state.resampler.lock() {
            Ok(r) => r,
            Err(poisoned) => poisoned.into_inner(),
        };
        resampler.process(&input, |s| resampled.push(s));
        resampled
    }

    /// Enqueue 24 kHz mono PCM16, resampled to the device rate. Samples are never dropped:
    /// when the queue is full this waits in short steps for room and checks `cancel` at every
    /// step (CODE-34).
    pub fn push_pcm16(&self, pcm_24k: &[i16], cancel: &CancellationToken) -> Result<(), AppError> {
        if pcm_24k.is_empty() {
            return Ok(());
        }
        let resampled = self.resample(pcm_24k);
        let cap = self.state.device_rate as usize * PLAYBACK_QUEUE_SECONDS;
        push_samples_waiting(&self.state.queue, cap, &resampled, cancel)
    }

    pub fn clear(&self) {
        self.state.paused.store(false, Ordering::SeqCst);
        let mut queue = self
            .state
            .queue
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        queue.clear();
        drop(queue);
        let mut resampler = self
            .state
            .resampler
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *resampler = LinearResampler::new(SAMPLE_RATE_24K, self.state.device_rate);
    }

    /// Temporarily silence output without dropping queued samples (echo-probe barge-in check).
    pub fn pause(&self) {
        self.state.paused.store(true, Ordering::SeqCst);
    }

    /// Resume output after a false-alarm probe; queued audio continues where it paused.
    pub fn resume(&self) {
        self.state.paused.store(false, Ordering::SeqCst);
    }

    pub fn is_paused(&self) -> bool {
        self.state.paused.load(Ordering::SeqCst)
    }

    pub fn queued_samples(&self) -> usize {
        self.state.queue.lock().map(|q| q.len()).unwrap_or_default()
    }

    pub fn is_empty(&self) -> bool {
        self.queued_samples() == 0
    }
}

/// Push `samples` into the bounded playback queue without dropping any. When the queue is full
/// it sleeps briefly and retries; `cancel` aborts the wait with `StreamAborted`.
fn push_samples_waiting(
    queue: &Arc<Mutex<VecDeque<f32>>>,
    capacity: usize,
    samples: &[f32],
    cancel: &CancellationToken,
) -> Result<(), AppError> {
    let capacity = capacity.max(1);
    let mut offset = 0usize;
    while offset < samples.len() {
        if cancel.is_cancelled() {
            return Err(AppError::StreamAborted("voice cancelled".into()));
        }
        let mut guard = match queue.lock() {
            Ok(q) => q,
            Err(poisoned) => poisoned.into_inner(),
        };
        let free = capacity.saturating_sub(guard.len());
        // Re-check cancellation after taking the queue lock so a barge-in/clear that raced us
        // cannot be followed by one stale frame from the previous utterance.
        if cancel.is_cancelled() {
            return Err(AppError::StreamAborted("voice cancelled".into()));
        }
        if free > 0 {
            let take = free.min(samples.len() - offset);
            for &sample in &samples[offset..offset + take] {
                guard.push_back(sample.clamp(-1.0, 1.0));
            }
            offset += take;
            continue;
        }
        drop(guard);
        thread::sleep(QUEUE_WAIT_STEP);
    }
    Ok(())
}

impl Drop for PcmPlayer {
    fn drop(&mut self) {
        self.state.stop.store(true, Ordering::SeqCst);
        if let Some(join) = self.state.join.take() {
            let _ = join.join();
        }
    }
}

fn build_output_stream_typed<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    channels: usize,
    queue: Arc<Mutex<VecDeque<f32>>>,
    paused: Arc<AtomicBool>,
    on_error: Arc<dyn Fn(String) + Send + Sync>,
) -> Result<cpal::Stream, AppError>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = channels.max(1);
    device
        .build_output_stream(
            *config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                if paused.load(Ordering::Relaxed) {
                    let silence = T::from_sample(0.0);
                    for slot in data.iter_mut() {
                        *slot = silence;
                    }
                    return;
                }
                let Ok(mut queue) = queue.try_lock() else {
                    // Never reuse the previous buffer when the producer holds the lock briefly:
                    // write explicit silence so the device cannot replay stale audio.
                    let silence = T::from_sample(0.0);
                    for slot in data.iter_mut() {
                        *slot = silence;
                    }
                    return;
                };
                let silence = T::from_sample(0.0);
                for frame in data.chunks_mut(channels) {
                    let value = queue.pop_front().map(T::from_sample).unwrap_or(silence);
                    for slot in frame.iter_mut() {
                        *slot = value;
                    }
                }
            },
            move |err| match err.kind() {
                cpal::ErrorKind::Xrun
                | cpal::ErrorKind::DeviceChanged
                | cpal::ErrorKind::DeviceBusy
                | cpal::ErrorKind::RealtimeDenied => {
                    log::warn!("voice playback stream transient error (continuing): {err}");
                }
                _ => {
                    log::warn!("voice playback stream error: {err}");
                    on_error(format!("speaker stream error: {err}"));
                }
            },
            None,
        )
        .map_err(|e| AppError::Config(format!("failed to open speaker stream: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn device_lists_do_not_panic_without_audio_hardware() {
        // Headless CI may have zero devices; enumeration must still return a clean kind-typed list.
        for device in list_input_devices() {
            assert_eq!(device.kind, "input");
            assert!(!device.id.is_empty());
        }
        for device in list_output_devices() {
            assert_eq!(device.kind, "output");
            assert!(!device.id.is_empty());
        }
    }

    #[test]
    fn stuck_audio_opener_times_out_without_joining_the_thread() {
        let stop = Arc::new(AtomicBool::new(false));
        let (tx, rx) = std::sync::mpsc::channel::<Result<u32, String>>();
        let stop_thread = stop.clone();
        let _stuck = thread::spawn(move || {
            // A driver that hangs while opening the device.
            thread::sleep(Duration::from_secs(30));
            let _ = tx.send(Ok(48_000));
            while !stop_thread.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(5));
            }
        });
        let started = Instant::now();
        let err = await_ready(
            rx,
            &stop,
            Duration::from_millis(50),
            "timed out opening the speaker audio stream",
        )
        .unwrap_err();
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "timeout must not wait for the stuck device thread"
        );
        assert!(err.message().contains("timed out"));
        assert!(stop.load(Ordering::SeqCst));
    }

    #[test]
    fn fourteen_second_sentence_plays_every_sample_in_order() {
        // 14 s of audio at 24 kHz through a 100 ms queue with a slow reader: the start of the
        // sentence must not be dropped when the queue fills (CODE-34).
        let rate = 24_000usize;
        let capacity = rate / 10; // 100 ms of audio
        let total = rate * 14; // 14 s
        let samples: Vec<f32> = (0..total).map(|i| (i as f32) / (total as f32)).collect();
        let queue: Arc<Mutex<VecDeque<f32>>> = Arc::new(Mutex::new(VecDeque::new()));
        let played: Arc<Mutex<Vec<f32>>> = Arc::new(Mutex::new(Vec::new()));
        let reader_done = Arc::new(AtomicBool::new(false));
        let reader_stop = Arc::new(AtomicBool::new(false));
        let reader_queue = queue.clone();
        let reader_played = played.clone();
        let reader_done_flag = reader_done.clone();
        let reader_stop_flag = reader_stop.clone();
        let reader = thread::spawn(move || {
            // 480 samples per 0.5 ms: much faster than real time, still fills the queue while
            // the producer pushes a whole 14 s sentence.
            while !reader_stop_flag.load(Ordering::Relaxed) {
                let mut guard = reader_queue.lock().unwrap_or_else(|p| p.into_inner());
                let take = guard.len().min(480);
                let mut out = reader_played.lock().unwrap_or_else(|p| p.into_inner());
                for _ in 0..take {
                    if let Some(sample) = guard.pop_front() {
                        out.push(sample);
                    }
                }
                drop(out);
                drop(guard);
                thread::sleep(Duration::from_micros(500));
            }
            reader_done_flag.store(true, Ordering::SeqCst);
        });

        let cancel = CancellationToken::new();
        let mut pushed = 0usize;
        while pushed < samples.len() {
            let end = (pushed + rate / 5).min(samples.len()); // 200 ms chunks
            push_samples_waiting(&queue, capacity, &samples[pushed..end], &cancel).unwrap();
            pushed = end;
        }
        // Drain what is left in the queue.
        let drain_deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let queued = queue.lock().unwrap_or_else(|p| p.into_inner()).len();
            if queued == 0 || Instant::now() > drain_deadline {
                break;
            }
            thread::sleep(Duration::from_millis(1));
        }
        reader_stop.store(true, Ordering::SeqCst);
        let _ = reader.join();

        let played = played.lock().unwrap_or_else(|p| p.into_inner());
        assert_eq!(played.len(), samples.len(), "no sample may be lost");
        assert_eq!(
            played[0], samples[0],
            "the first sample must be played first"
        );
        assert_eq!(played.last(), samples.last());
        for (index, (a, b)) in played.iter().zip(samples.iter()).enumerate() {
            assert_eq!(a, b, "sample {index} out of order");
        }
    }

    #[test]
    fn waiting_for_room_stops_when_cancelled() {
        let queue: Arc<Mutex<VecDeque<f32>>> = Arc::new(Mutex::new(VecDeque::new()));
        let cancel = CancellationToken::new();
        {
            let mut guard = queue.lock().unwrap_or_else(|p| p.into_inner());
            for _ in 0..4 {
                guard.push_back(0.0);
            }
        }
        let cancel_after = cancel.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(20));
            cancel_after.cancel();
        });
        let started = Instant::now();
        let err = push_samples_waiting(&queue, 4, &[1.0; 8], &cancel).unwrap_err();
        assert!(matches!(err, AppError::StreamAborted(_)));
        assert!(started.elapsed() < Duration::from_secs(1));
        assert_eq!(queue.lock().unwrap_or_else(|p| p.into_inner()).len(), 4);
    }
}
