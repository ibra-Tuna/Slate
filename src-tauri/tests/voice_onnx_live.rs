//! Owner-machine live proof that Slate's real Parakeet Ultra STT and Chatterbox Nano v2 TTS
//! backends load and run through Rust `ort` on the DirectML GPU execution provider.
//!
//! Run with:
//!   $env:SLATE_LIVE = "1"; $env:SLATE_MODEL_ROOT = "E:\Local Models\models"
//!   cargo test --manifest-path src-tauri/Cargo.toml --test voice_onnx_live -- --nocapture

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

use slate_lib::services::voice::{LocalEngineProvider, VoiceConfig, VoiceEngineProvider};
use tokio_util::sync::CancellationToken;

fn live_root() -> Option<PathBuf> {
    if std::env::var("SLATE_LIVE").as_deref() != Ok("1") {
        return None;
    }
    let root = std::env::var("SLATE_MODEL_ROOT").ok()?;
    let root = PathBuf::from(root);
    root.is_dir().then_some(root)
}

fn read_wav_mono_16k(path: &Path) -> (Vec<f32>, u32) {
    let mut reader = hound::WavReader::open(path).expect("open wav");
    let spec = reader.spec();
    let samples: Vec<f32> = match (spec.sample_format, spec.bits_per_sample) {
        (hound::SampleFormat::Float, 32) => reader
            .samples::<f32>()
            .map(|s| s.expect("sample"))
            .collect(),
        (hound::SampleFormat::Int, 16) => reader
            .samples::<i16>()
            .map(|s| s.expect("sample") as f32 / 32768.0)
            .collect(),
        (hound::SampleFormat::Int, 32) => reader
            .samples::<i32>()
            .map(|s| s.expect("sample") as f32 / 2147483648.0)
            .collect(),
        (fmt, bits) => panic!("unsupported wav format {fmt:?} {bits}"),
    };
    let channels = spec.channels.max(1) as usize;
    let mono: Vec<f32> = samples
        .chunks_exact(channels)
        .map(|frame| frame.iter().sum::<f32>() / channels as f32)
        .collect();
    if spec.sample_rate == 16_000 {
        return (mono, 16_000);
    }
    // Linear resample is plenty for a live smoke fixture.
    let ratio = spec.sample_rate as f64 / 16_000.0;
    let out_len = (mono.len() as f64 / ratio).floor() as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let src = i as f64 * ratio;
        let idx = src.floor() as usize;
        let frac = (src - idx as f64) as f32;
        let a = mono.get(idx).copied().unwrap_or(0.0);
        let b = mono.get(idx + 1).copied().unwrap_or(a);
        out.push(a + (b - a) * frac);
    }
    (out, 16_000)
}

#[test]
fn real_voice_engines_roundtrip_on_directml() {
    let Some(root) = live_root() else {
        eprintln!("SKIP: set SLATE_LIVE=1 and SLATE_MODEL_ROOT to run the ONNX voice smoke");
        return;
    };
    // The adapter catalog must discover the real Parakeet/Chatterbox folders on disk.
    let configured = root.to_string_lossy().into_owned();
    let (catalog_root, exists, models, errors) =
        slate_lib::services::model_catalog::scan_model_root(&configured, false);
    let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
    eprintln!("SLATE_VOICE catalog_root={catalog_root} models={ids:?} errors={errors:?}");
    assert!(exists);
    assert!(ids.contains(&"stt-parakeet-ultra"), "{ids:?}");
    assert!(ids.contains(&"tts-chatterbox-nano-v2"), "{ids:?}");
    assert!(
        models
            .iter()
            .filter(|m| m.id.starts_with("stt-") || m.id.starts_with("tts-"))
            .all(|m| m.status == "ready"),
        "{:?}",
        models
            .iter()
            .map(|m| (&m.id, &m.status, &m.detail))
            .collect::<Vec<_>>()
    );

    let provider = Arc::new(LocalEngineProvider::new());
    let config = VoiceConfig {
        model_root: Some(root),
        ..VoiceConfig::default()
    };

    let tts = provider.tts(&config).expect("resolve Chatterbox TTS");
    eprintln!("SLATE_VOICE tts={}", tts.description());
    let cancel = CancellationToken::new();
    let started = Instant::now();
    let mut pcm: Vec<i16> = Vec::new();
    let mut first_chunk_ms: Option<u128> = None;
    tts.speak(
        "Hello. This is Slate speaking locally with Chatterbox Nano on the GPU.",
        &cancel,
        &mut |chunk| {
            if first_chunk_ms.is_none() {
                first_chunk_ms = Some(started.elapsed().as_millis());
            }
            pcm.extend_from_slice(chunk);
            Ok(())
        },
    )
    .expect("synthesize");
    let total_ms = started.elapsed().as_millis();
    let seconds = pcm.len() as f32 / 24_000.0;
    eprintln!(
        "SLATE_VOICE tts_first_chunk_ms={} tts_total_ms={total_ms} samples={} audio_s={seconds:.2} rtf={:.2}",
        first_chunk_ms.unwrap_or(0),
        pcm.len(),
        total_ms as f32 / 1000.0 / seconds.max(0.01)
    );
    assert!(pcm.len() > 8_000, "TTS produced too little audio");
    {
        // Warm path: model graphs and default-voice conditioning are already cached.
        let started = Instant::now();
        let mut warm_pcm: Vec<i16> = Vec::new();
        let mut warm_first: Option<u128> = None;
        tts.speak(
            "This is a warm reply from the built-in voice.",
            &cancel,
            &mut |chunk| {
                if warm_first.is_none() {
                    warm_first = Some(started.elapsed().as_millis());
                }
                warm_pcm.extend_from_slice(chunk);
                Ok(())
            },
        )
        .expect("warm synthesize");
        let warm_total = started.elapsed().as_millis();
        let warm_seconds = warm_pcm.len() as f32 / 24_000.0;
        eprintln!(
            "SLATE_VOICE tts_warm_first_chunk_ms={} tts_warm_total_ms={warm_total} samples={} audio_s={warm_seconds:.2} rtf={:.2}",
            warm_first.unwrap_or(0),
            warm_pcm.len(),
            warm_total as f32 / 1000.0 / warm_seconds.max(0.01)
        );
    }
    {
        // Realistic two-sentence voice reply (with clause punctuation) for time-to-first-audio.
        let reply = "I found the parser issue and updated the tokenizer, so long chats keep their context. The regression test passes now, and the full history stays in the thread.";
        let started = Instant::now();
        let mut pcm: Vec<i16> = Vec::new();
        let mut first_chunk_ms: Option<u128> = None;
        tts.speak(reply, &cancel, &mut |chunk| {
            if first_chunk_ms.is_none() {
                first_chunk_ms = Some(started.elapsed().as_millis());
            }
            pcm.extend_from_slice(chunk);
            Ok(())
        })
        .expect("reply synthesize");
        let total_ms = started.elapsed().as_millis();
        let seconds = pcm.len() as f32 / 24_000.0;
        eprintln!(
            "SLATE_VOICE tts_reply_first_chunk_ms={} tts_reply_total_ms={total_ms} samples={} audio_s={seconds:.2} rtf={:.2}",
            first_chunk_ms.unwrap_or(0),
            pcm.len(),
            total_ms as f32 / 1000.0 / seconds.max(0.01)
        );
    }
    {
        // Interruption latency with a long multi-clause reply: cancel shortly after starting.
        let cancel_live = CancellationToken::new();
        let started = Instant::now();
        let cancel_time: Arc<std::sync::Mutex<Option<Instant>>> =
            Arc::new(std::sync::Mutex::new(None));
        let cancel_time_thread = cancel_time.clone();
        let cancel_token = cancel_live.clone();
        let canceller = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(600));
            *cancel_time_thread.lock().unwrap() = Some(Instant::now());
            cancel_token.cancel();
        });
        let long = "First, Slate checks the context window carefully. Second, it summarizes the older messages while keeping the complete history. Third, the local model answers the newest question, and speech continues without pausing the rest of the conversation.";
        let long_chunks = slate_lib::services::voice::tts::split_text_for_tts(long);
        let reply_chunks = slate_lib::services::voice::tts::split_text_for_tts(
            "I found the parser issue and updated the tokenizer, so long chats keep their context. The regression test passes now, and the full history stays in the thread.",
        );
        eprintln!(
            "SLATE_VOICE tts_chunks long={:?} reply={:?}",
            long_chunks
                .iter()
                .map(|c| c.chars().count())
                .collect::<Vec<_>>(),
            reply_chunks
                .iter()
                .map(|c| c.chars().count())
                .collect::<Vec<_>>()
        );
        let result = tts.speak(long, &cancel_live, &mut |_chunk| Ok(()));
        let response_ms = started.elapsed().as_millis();
        let _ = canceller.join();
        let cancel_latency_ms = cancel_time
            .lock()
            .ok()
            .and_then(|at| *at)
            .map(|at| at.elapsed().as_millis())
            .unwrap_or(response_ms);
        eprintln!(
            "SLATE_VOICE tts_cancel_response_ms={response_ms} tts_cancel_latency_ms={cancel_latency_ms} outcome={:?}",
            result.as_ref().err().map(|e| e.kind())
        );
    }
    {
        // Cancel triggered from the first audio callback (mid-utterance streaming/playback phase).
        let cancel_audio = CancellationToken::new();
        let started = Instant::now();
        let cancel_time: Arc<std::sync::Mutex<Option<Instant>>> =
            Arc::new(std::sync::Mutex::new(None));
        let mut first = true;
        let result = tts.speak(
            "This is a longer streaming reply that continues after the first audio frame, so cancel marks the rest as superseded.",
            &cancel_audio,
            &mut |_chunk| {
                if first {
                    first = false;
                    *cancel_time.lock().unwrap() = Some(Instant::now());
                    cancel_audio.cancel();
                }
                Ok(())
            },
        );
        let response_ms = started.elapsed().as_millis();
        let cancel_latency_ms = cancel_time
            .lock()
            .ok()
            .and_then(|at| *at)
            .map(|at| at.elapsed().as_millis())
            .unwrap_or(response_ms);
        eprintln!(
            "SLATE_VOICE tts_cancel_after_audio_total_ms={response_ms} tts_cancel_after_audio_latency_ms={cancel_latency_ms} outcome={:?}",
            result.as_ref().err().map(|e| e.kind())
        );
    }

    let out_dir = std::env::temp_dir().join("opencode");
    let _ = std::fs::create_dir_all(&out_dir);
    let out_wav = out_dir.join("slate_voice_roundtrip.wav");
    {
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: 24_000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut w = hound::WavWriter::create(&out_wav, spec).expect("create wav");
        for s in &pcm {
            w.write_sample(*s).expect("write sample");
        }
        w.finalize().expect("finalize wav");
    }
    eprintln!("SLATE_VOICE wav={}", out_wav.display());
    drop(tts);

    let stt = provider.stt(&config).expect("resolve Parakeet STT");
    eprintln!("SLATE_VOICE stt={}", stt.description());
    let (audio, sr) = read_wav_mono_16k(&out_wav);
    let started = Instant::now();
    let text = stt.transcribe(&audio).expect("transcribe");
    let ms = started.elapsed().as_millis();
    let audio_seconds = audio.len() as f32 / sr as f32;
    eprintln!(
        "SLATE_VOICE stt_ms={ms} audio_s={audio_seconds:.2} rtf={:.2} text={text:?}",
        ms as f32 / 1000.0 / audio_seconds.max(0.01)
    );
    assert!(
        text.to_lowercase().contains("slate"),
        "expected transcript to mention Slate, got {text:?}"
    );

    if std::env::var("SLATE_MEASURE_LLM").as_deref() == Ok("1") {
        let llm = "slate-unified";
        eprintln!("SLATE_VOICE vram_before_llm={}", nvidia_vram());
        measure_ollama(llm, "Reply with one short sentence about local models.");
        measure_ollama(
            llm,
            "Reply with one short sentence about context compaction.",
        );
        // Active together: synthesize a long reply on the CPU language model + DirectML decoder
        // while an Ollama turn runs, then compare with the idle-voice LLM numbers above.
        {
            let tts_busy = provider.tts(&config).expect("tts for concurrency test");
            let cancel = CancellationToken::new();
            let long_reply = "When the local model answers, Slate keeps the complete conversation history while sending a compacted summary and recent turns to fit the context window. Speech is synthesized sentence by sentence on the local voice pipeline so playback stays responsive. This paragraph is intentionally long enough that synthesis continues while the language model is asked for a short reply at the same time.";
            let started = Instant::now();
            let worker = std::thread::spawn(move || {
                let mut samples = 0usize;
                let result = tts_busy.speak(long_reply, &cancel, &mut |chunk| {
                    samples += chunk.len();
                    Ok(())
                });
                (result.is_ok(), samples, started.elapsed().as_millis())
            });
            std::thread::sleep(std::time::Duration::from_millis(350));
            eprintln!("SLATE_VOICE concurrent_tts_start vram={}", nvidia_vram());
            measure_ollama(llm, "Reply with one short sentence about speech playback.");
            let (ok, samples, tts_ms) = worker.join().expect("tts worker");
            eprintln!(
                "SLATE_VOICE concurrent_tts_done ok={ok} samples={samples} tts_ms={tts_ms} vram={}",
                nvidia_vram()
            );
        }
        // Evict cached voice graphs, then compare LLM speed with the voice stack released.
        VoiceEngineProvider::evict(&*provider);
        std::thread::sleep(std::time::Duration::from_millis(500));
        eprintln!("SLATE_VOICE vram_after_evict={}", nvidia_vram());
        measure_ollama(llm, "Reply with one short sentence about warm models.");
        measure_ollama(llm, "Reply with one short sentence about local inference.");
    }
}

fn nvidia_vram() -> String {
    let output = std::process::Command::new("nvidia-smi")
        .args([
            "--query-gpu=memory.used,memory.total",
            "--format=csv,noheader,nounits",
        ])
        .output();
    match output {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout)
            .lines()
            .next()
            .unwrap_or("")
            .trim()
            .to_string(),
        _ => "unavailable".into(),
    }
}

fn measure_ollama(model: &str, prompt: &str) {
    let body = serde_json::json!({
        "model": model,
        "messages": [{ "role": "user", "content": prompt }],
        "stream": false,
        "keep_alive": "30m",
        "think": false,
        "options": { "num_ctx": 8192 }
    });
    let started = Instant::now();
    let output = std::process::Command::new("curl")
        .args([
            "-s",
            "--max-time",
            "180",
            "http://127.0.0.1:11434/api/chat",
            "-H",
            "Content-Type: application/json",
            "-d",
            &body.to_string(),
        ])
        .output();
    let elapsed_ms = started.elapsed().as_millis();
    let Ok(out) = output else {
        eprintln!("SLATE_VOICE llm_error=curl unavailable");
        return;
    };
    if !out.status.success() {
        eprintln!("SLATE_VOICE llm_error=curl status {}", out.status);
        return;
    }
    match serde_json::from_slice::<serde_json::Value>(&out.stdout) {
        Ok(v) => {
            let eval_count = v.get("eval_count").and_then(|x| x.as_u64()).unwrap_or(0);
            let eval_ns = v.get("eval_duration").and_then(|x| x.as_u64()).unwrap_or(0);
            let prompt_tokens = v
                .get("prompt_eval_count")
                .and_then(|x| x.as_u64())
                .unwrap_or(0);
            let tps = if eval_ns > 0 {
                eval_count as f64 / (eval_ns as f64 / 1e9)
            } else {
                0.0
            };
            eprintln!(
                "SLATE_VOICE llm_ms={elapsed_ms} prompt_tokens={prompt_tokens} eval_tokens={eval_count} tokens_per_s={tps:.1} vram={}",
                nvidia_vram()
            );
        }
        Err(e) => {
            let preview: String = String::from_utf8_lossy(&out.stdout)
                .chars()
                .take(200)
                .collect();
            eprintln!("SLATE_VOICE llm_parse_error={e} body={preview}");
        }
    }
}
