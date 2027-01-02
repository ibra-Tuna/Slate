//! Owner-machine hardware smoke for the real local voice stack.
//!
//! Run with (needs the real models and physical/specified audio devices):
//!   $env:SLATE_HW_LIVE = "1"; $env:SLATE_MODEL_ROOT = "E:\Local Models\models"
//!   cargo test --manifest-path src-tauri/Cargo.toml --locked --test voice_hardware_live -- --nocapture
//!
//! Optional `SLATE_HW_MIC` / `SLATE_HW_OUT` choose devices by name substring (default `fifine SC3`).
//! The test captures real microphone levels, speaks through the real output device and verifies
//! that Slate's own voice does not trigger hands-free barge-in. It cannot verify subjective audio
//! quality or human speech into the microphone; those remain manual checks.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use slate_lib::models::{VoiceError, VoiceEvent, VoicePrefs, VoiceSessionRequest};
use slate_lib::services::voice::{EventSink, LocalEngineProvider, VoiceConfig, VoiceService};

fn find_device(kind: &str, needle: &str) -> Option<String> {
    let list = if kind == "input" {
        slate_lib::services::voice::list_input_devices()
    } else {
        slate_lib::services::voice::list_output_devices()
    };
    list.into_iter()
        .find(|d| d.name.contains(needle))
        .map(|d| d.id)
}

fn max_level(event: &VoiceEvent) -> Option<f32> {
    match event {
        VoiceEvent::AudioLevel(values) => Some(
            values
                .iter()
                .copied()
                .filter(|v| v.is_finite())
                .fold(0.0, f32::max),
        ),
        _ => None,
    }
}

#[tokio::test]
async fn real_microphone_and_speakers_voice_smoke() {
    if std::env::var("SLATE_HW_LIVE").as_deref() != Ok("1") {
        eprintln!("SKIP: set SLATE_HW_LIVE=1 to run the hardware voice smoke");
        return;
    }
    let Some(root) = std::env::var_os("SLATE_MODEL_ROOT").map(PathBuf::from) else {
        eprintln!("SKIP: SLATE_MODEL_ROOT missing");
        return;
    };
    let mic_name = std::env::var("SLATE_HW_MIC").unwrap_or_else(|_| "fifine SC3".into());
    let out_name = std::env::var("SLATE_HW_OUT").unwrap_or_else(|_| "fifine SC3".into());
    let input = find_device("input", &mic_name);
    let output = find_device("output", &out_name);
    eprintln!("HW devices input={input:?} output={output:?}");
    let (Some(input), Some(output)) = (input, output) else {
        eprintln!("SKIP: matching input/output device not found");
        return;
    };
    let events: Arc<Mutex<Vec<VoiceEvent>>> = Arc::new(Mutex::new(Vec::new()));
    let sink_events = events.clone();
    let sink: EventSink = Arc::new(move |ev| {
        sink_events
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .push(ev)
    });
    let prefs = VoicePrefs {
        input_device_id: Some(input),
        output_device_id: Some(output),
        auto_speak: true,
        push_to_talk: false,
        ..VoicePrefs::default()
    };
    let request = VoiceSessionRequest {
        stt_engine: "parakeet".into(),
        stt_model: None,
        tts_engine: "chatterbox".into(),
        voice_id: None,
        input_device_id: prefs.input_device_id.clone(),
        output_device_id: prefs.output_device_id.clone(),
        mic_gain: 1.0,
        vad_enabled: true,
        vad_sensitivity: 0.5,
        auto_speak: true,
    };
    let cfg = VoiceConfig::from_parts(&request, &prefs, Some(root));
    let service = Arc::new(VoiceService::with_provider(Arc::new(
        LocalEngineProvider::new(),
    )));
    let start_service = service.clone();
    let started = Instant::now();
    let session_id = tokio::task::spawn_blocking(move || start_service.start(cfg, sink))
        .await
        .expect("join start")
        .expect("voice start on hardware");
    eprintln!(
        "HW started session={session_id} in {} ms",
        started.elapsed().as_millis()
    );

    // Capture real microphone frames for ~1.2 s and summarize the ambient level.
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let (capture_frames, ambient_max) = {
        let guard = events.lock().unwrap_or_else(|p| p.into_inner());
        let mut frames = 0usize;
        let mut max = 0.0f32;
        for event in guard.iter() {
            if let Some(level) = max_level(event) {
                frames += 1;
                max = max.max(level);
            }
        }
        (frames, max)
    };
    eprintln!("HW capture level_frames={capture_frames} max_level={ambient_max:.3}");

    // Speak through the real output device; scan only events emitted after this point.
    let cursor = events.lock().unwrap_or_else(|p| p.into_inner()).len();
    let speak_start = Instant::now();
    service
        .speak(
            &session_id,
            "Hello, this is Slate testing the local voice stack on the physical speakers.".into(),
            None,
        )
        .await
        .expect("voice speak");
    let deadline = Instant::now() + Duration::from_secs(45);
    let mut seen = cursor;
    let mut first_audio = None;
    let mut talking_at = None;
    let mut listening_again = None;
    while Instant::now() < deadline {
        {
            let guard = events.lock().unwrap_or_else(|p| p.into_inner());
            for event in &guard[seen..] {
                match event {
                    VoiceEvent::SpeechAudioChunk(_) if first_audio.is_none() => {
                        first_audio = Some(speak_start.elapsed().as_millis());
                    }
                    VoiceEvent::State(s) if s == "talking" && talking_at.is_none() => {
                        talking_at = Some(speak_start.elapsed().as_millis());
                    }
                    VoiceEvent::State(s)
                        if s == "listening"
                            && first_audio.is_some()
                            && listening_again.is_none() =>
                    {
                        listening_again = Some(speak_start.elapsed().as_millis());
                    }
                    _ => {}
                }
            }
            seen = guard.len();
        }
        if listening_again.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    tokio::time::sleep(Duration::from_millis(400)).await;
    let (chunks, barge_ins, errors, play_max) = {
        let guard = events.lock().unwrap_or_else(|p| p.into_inner());
        let chunks = guard[cursor..]
            .iter()
            .filter(|e| matches!(e, VoiceEvent::SpeechAudioChunk(_)))
            .count();
        let barge_ins = guard
            .iter()
            .filter(|e| matches!(e, VoiceEvent::BargeIn))
            .count();
        let errors: Vec<String> = guard
            .iter()
            .filter_map(|e| match e {
                VoiceEvent::Error(VoiceError { message, fatal, .. }) => {
                    Some(format!("fatal={fatal}: {message}"))
                }
                VoiceEvent::Notice(message) => Some(format!("notice: {message}")),
                _ => None,
            })
            .collect();
        let play_max = guard[cursor..]
            .iter()
            .filter_map(max_level)
            .fold(0.0f32, f32::max);
        (chunks, barge_ins, errors, play_max)
    };
    eprintln!(
        "HW speak first_audio_ms={first_audio:?} talking_ms={talking_at:?} listening_again_ms={listening_again:?} chunks={chunks} barge_ins={barge_ins} errors={errors:?} max_level_during_playback={play_max:.3}"
    );
    assert!(capture_frames > 0, "real microphone produced no frames");
    assert!(chunks > 0, "TTS produced no streamed audio chunks");
    assert_eq!(
        barge_ins, 0,
        "Slate's own playback must not trigger barge-in"
    );
    assert!(errors.is_empty(), "hardware errors: {errors:?}");
    assert!(
        listening_again.is_some(),
        "playback never returned to listening"
    );
    service.stop(&session_id).await.expect("stop");
    eprintln!("HW stopped");
}
