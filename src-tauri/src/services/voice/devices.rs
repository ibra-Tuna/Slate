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
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample};
use tokio::sync::mpsc;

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
    join: Option<JoinHandle<()>>,
}

impl CaptureHandle {
    /// Shared stop flag so the session actor can end capture when it exits on its own.
    pub fn stop_flag(&self) -> Arc<AtomicBool> {
        self.stop.clone()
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
    gain: f32,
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
    let gain = gain.clamp(0.0, MIC_GAIN_MAX);
    device
        .build_input_stream(
            *config,
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                if data.is_empty() {
                    return;
                }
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

/// Start cpal capture on `device_id` (or the default input). Returns once the stream is
/// playing; errors surface synchronously as `AppError::Config`.
pub fn start_capture(
    device_id: Option<&str>,
    gain: f32,
    tx: mpsc::Sender<CaptureMessage>,
) -> Result<CaptureHandle, AppError> {
    let stop = Arc::new(AtomicBool::new(false));
    let stop_thread = stop.clone();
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
                    log::warn!("voice capture stream error: {err}");
                    let _ = err_tx.try_send(CaptureMessage::Error(format!(
                        "microphone stream error: {err}"
                    )));
                };
                match sample_format {
                    SampleFormat::F32 => build_input_stream_typed::<f32>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain,
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::I16 => build_input_stream_typed::<i16>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain,
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::U16 => build_input_stream_typed::<u16>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain,
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::I32 => build_input_stream_typed::<i32>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain,
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::U32 => build_input_stream_typed::<u32>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain,
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::I8 => build_input_stream_typed::<i8>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain,
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::U8 => build_input_stream_typed::<u8>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain,
                        tx.clone(),
                        err_fn,
                    ),
                    SampleFormat::F64 => build_input_stream_typed::<f64>(
                        &device,
                        &config,
                        channels,
                        sample_rate,
                        gain,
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
            if let Err(e) = stream.play() {
                let _ = ready_tx.send(Err(format!("failed to start microphone: {e}")));
                return;
            }
            let _ = ready_tx.send(Ok(()));
            while !stop_thread.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(20));
            }
            drop(stream);
        })
        .map_err(|e| AppError::Internal(format!("spawn capture thread: {e}")))?;

    match ready_rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(())) => Ok(CaptureHandle {
            stop,
            join: Some(join),
        }),
        Ok(Err(message)) => {
            stop.store(true, Ordering::SeqCst);
            let _ = join.join();
            Err(AppError::Config(message))
        }
        Err(_) => {
            stop.store(true, Ordering::SeqCst);
            let _ = join.join();
            Err(AppError::Config(
                "timed out opening the microphone audio stream".into(),
            ))
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------------------------

struct OutputState {
    queue: Arc<Mutex<VecDeque<f32>>>,
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
    device_rate: u32,
    resampler: Mutex<LinearResampler>,
}

/// cpal output player that accepts streamed 24 kHz mono PCM16. `clear()` drops queued audio
/// immediately (barge-in) while keeping the device stream open.
pub struct PcmPlayer {
    state: OutputState,
}

impl PcmPlayer {
    pub fn start(device_id: Option<&str>) -> Result<Self, AppError> {
        let queue: Arc<Mutex<VecDeque<f32>>> = Arc::new(Mutex::new(VecDeque::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let queue_thread = queue.clone();
        let stop_thread = stop.clone();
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
                        ),
                        SampleFormat::I16 => build_output_stream_typed::<i16>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                        ),
                        SampleFormat::U16 => build_output_stream_typed::<u16>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                        ),
                        SampleFormat::I32 => build_output_stream_typed::<i32>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                        ),
                        SampleFormat::U32 => build_output_stream_typed::<u32>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                        ),
                        SampleFormat::I8 => build_output_stream_typed::<i8>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                        ),
                        SampleFormat::U8 => build_output_stream_typed::<u8>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
                        ),
                        SampleFormat::F64 => build_output_stream_typed::<f64>(
                            &device,
                            &config,
                            channels,
                            queue_thread.clone(),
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
                if let Err(e) = stream.play() {
                    let _ = ready_tx.send(Err(format!("failed to start speaker: {e}")));
                    return;
                }
                let _ = ready_tx.send(Ok(device_rate));
                while !stop_thread.load(Ordering::Relaxed) {
                    thread::sleep(Duration::from_millis(20));
                }
                drop(stream);
            })
            .map_err(|e| AppError::Internal(format!("spawn playback thread: {e}")))?;

        match ready_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(device_rate)) => Ok(Self {
                state: OutputState {
                    queue,
                    stop,
                    join: Some(join),
                    device_rate,
                    resampler: Mutex::new(LinearResampler::new(SAMPLE_RATE_24K, device_rate)),
                },
            }),
            Ok(Err(message)) => {
                stop.store(true, Ordering::SeqCst);
                let _ = join.join();
                Err(AppError::Config(message))
            }
            Err(_) => {
                stop.store(true, Ordering::SeqCst);
                let _ = join.join();
                Err(AppError::Config(
                    "timed out opening the speaker audio stream".into(),
                ))
            }
        }
    }

    /// Enqueue 24 kHz mono PCM16; resampled to the device rate before hitting the callback
    /// queue. Keeps at most ~10 seconds queued to avoid unbounded memory on a slow device.
    pub fn push_pcm16(&self, pcm_24k: &[i16]) {
        if pcm_24k.is_empty() {
            return;
        }
        let input: Vec<f32> = pcm_24k.iter().map(|&s| s as f32 / 32768.0).collect();
        let mut resampled = Vec::new();
        {
            let mut resampler = match self.state.resampler.lock() {
                Ok(r) => r,
                Err(poisoned) => poisoned.into_inner(),
            };
            resampler.process(&input, |s| resampled.push(s));
        }
        let cap = self.state.device_rate as usize * 10;
        let mut queue = match self.state.queue.lock() {
            Ok(q) => q,
            Err(poisoned) => poisoned.into_inner(),
        };
        for sample in resampled {
            if queue.len() >= cap {
                queue.pop_front();
            }
            queue.push_back(sample.clamp(-1.0, 1.0));
        }
    }

    pub fn clear(&self) {
        if let Ok(mut queue) = self.state.queue.lock() {
            queue.clear();
        }
        if let Ok(mut resampler) = self.state.resampler.lock() {
            *resampler = LinearResampler::new(SAMPLE_RATE_24K, self.state.device_rate);
        }
    }

    pub fn queued_samples(&self) -> usize {
        self.state.queue.lock().map(|q| q.len()).unwrap_or_default()
    }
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
) -> Result<cpal::Stream, AppError>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = channels.max(1);
    device
        .build_output_stream(
            *config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                let Ok(mut queue) = queue.try_lock() else {
                    return;
                };
                for frame in data.chunks_mut(channels) {
                    // Buffer is pre-filled with silence; only overwrite frames we have audio for.
                    if let Some(sample) = queue.pop_front() {
                        let value = T::from_sample(sample);
                        for slot in frame.iter_mut() {
                            *slot = value;
                        }
                    }
                }
            },
            |err| log::warn!("voice playback stream error: {err}"),
            None,
        )
        .map_err(|e| AppError::Config(format!("failed to open speaker stream: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
