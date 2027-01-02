//! Local text-to-speech (Chatterbox Nano v2 ONNX, Rust `ort` + DirectML).
//!
//! - [`discover_voices`] lists ready Chatterbox model folders under `<modelRoot>/tts` as
//!   selectable voice/model options (catalog ids `tts-<folder>`);
//! - [`ChatterboxTts`] loads the four FP32 graphs (`speech_encoder`, `embed_tokens`,
//!   `language_model`, `conditional_decoder`) + `tokenizer.json` with `chatterbox-rs`; the large
//!   convolutional speech encoder/decoder run on the DirectML GPU while the autoregressive
//!   language model and token embedder use the ORT CPU EP (faster per-token on this hardware and
//!   keeps their weights out of the 6 GB VRAM budget shared with Ollama), conditioned with the
//!   built-in default reference voice;
//! - Markdown/code/emoji are stripped into clean spoken text before synthesis, then the text is
//!   synthesized sentence-by-sentence so audio starts earlier and cancellation is checked between
//!   and during sentences;
//! - [`AudioChunkEmitter`] turns the 24 kHz mono PCM stream into `AudioChunk` frames (≤ 32 KB
//!   base64 payloads).
//!
//! No cloud TTS, Piper executable, Python runtime, or downloaded replacement model exists here.

use std::collections::BTreeMap;
use std::fs;
use std::num::NonZeroU32;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine as _;
use chatterbox_rs::ort::environment::Environment;
use chatterbox_rs::{
    ChatterboxTurbo, GenerateOptions, LoadOptions, VoiceConditioning, conditional_decoder,
    language_model, model, speech_encoder, token_embedder,
};
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use crate::models::{AudioChunk, VoiceOption};
use crate::services::voice::ort_env;
use crate::services::voice::stt::{LinearResampler, f32_to_i16};
use crate::services::voice::{VoiceConfig, safe_join};

pub const SAMPLE_RATE_24K: u32 = 24_000;
/// 12,000 mono i16 samples = 24 KB raw = exactly 32,000 base64 characters (≤ 32 KB payload).
pub const MAX_CHUNK_SAMPLES: usize = 12_000;
const DSP_CALLBACK_FRAMES: usize = 2_400; // 100 ms at 24 kHz
const MAX_TTS_CHARS: usize = 220;
/// Soft limiter knee/ceiling: values below the knee pass unchanged so loudness stays consistent
/// between chunks instead of applying a per-chunk peak-normalisation gain; peaks above it are
/// smoothly saturated below full scale (no hard clipping, no volume pumping).
const LIMITER_KNEE: f32 = 0.90;
const LIMITER_CEIL: f32 = 0.985;

fn soft_limit_sample(sample: f32) -> f32 {
    if !sample.is_finite() {
        return 0.0;
    }
    let level = sample.abs();
    if level <= LIMITER_KNEE {
        return sample;
    }
    let room = LIMITER_CEIL - LIMITER_KNEE;
    let limited = LIMITER_KNEE + room * ((level - LIMITER_KNEE) / room).tanh();
    sample.signum() * limited.min(LIMITER_CEIL)
}
/// Upper bound on spoken text per reply; longer replies are cut at a sentence boundary.
pub const MAX_SPEECH_CHARS: usize = 1000;

/// Built-in default reference voice (MIT, onnx-community/chatterbox-ONNX); see
/// `src-tauri/assets/voice/NOTICE.md`. Voice cloning is not implemented in this build.
const DEFAULT_VOICE_WAV: &[u8] = include_bytes!("../../../assets/voice/default_voice.wav");

/// Serializes the process-global `chatterbox-rs` graph/tokenizer path configuration during load.
static LOAD_LOCK: Mutex<()> = Mutex::new(());

/// Local TTS backend. `speak` streams 24 kHz mono PCM16 to `on_pcm24` until complete or
/// `cancel` is triggered.
pub trait TtsBackend: Send + Sync {
    fn speak(
        &self,
        text: &str,
        cancel: &CancellationToken,
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError>;

    /// Synthesize one already-split, already-sanitized speech chunk without splitting it again.
    /// Backends that split internally override this; simple/fake backends can reuse `speak`.
    fn speak_prepared(
        &self,
        chunk: &str,
        cancel: &CancellationToken,
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        self.speak(chunk, cancel, on_pcm24)
    }

    /// Loads/caches the synthesis graphs ahead of the first reply (best effort).
    fn warm(&self) -> Result<(), AppError> {
        Ok(())
    }

    fn description(&self) -> String;
}

/// Accept only local Chatterbox ONNX engine ids; cloud and retired CLI engines are refused.
pub fn validate_engine(engine: &str) -> Result<(), AppError> {
    let normalized = engine.trim().to_ascii_lowercase();
    if matches!(
        normalized.as_str(),
        "chatterbox"
            | "chatterbox-nano"
            | "chatterbox-onnx"
            | "chatterbox_onnx"
            | "local-chatterbox"
            | "onnx-chatterbox"
    ) {
        Ok(())
    } else {
        Err(AppError::Config(format!(
            "unsupported TTS engine `{engine}`; only local Chatterbox ONNX (Rust/ort) is available"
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
// Model folder discovery + path resolution
// ---------------------------------------------------------------------------------------------

fn chatterbox_onnx_dir(folder: &Path) -> PathBuf {
    let onnx = folder.join("onnx");
    if onnx.is_dir() {
        onnx
    } else {
        folder.to_path_buf()
    }
}

/// Structural check for a Chatterbox 4-graph ONNX model folder.
pub fn chatterbox_folder_problems(folder: &Path) -> Vec<String> {
    let mut problems = Vec::new();
    if !folder.is_dir() {
        return vec![format!("model folder is missing: {}", folder.display())];
    }
    let onnx = chatterbox_onnx_dir(folder);
    let graphs = [
        "speech_encoder.onnx",
        "embed_tokens.onnx",
        "language_model.onnx",
        "conditional_decoder.onnx",
    ];
    for name in graphs {
        if !onnx.join(name).is_file() {
            problems.push(format!("missing {name}"));
        }
    }
    if !onnx.join("conditional_decoder.onnx_data").is_file() {
        problems.push("missing conditional_decoder.onnx_data".into());
    }
    if !folder.join("tokenizer.json").is_file() {
        problems.push("missing tokenizer.json".into());
    }
    problems
}

fn is_chatterbox_dir(folder: &Path) -> bool {
    folder.is_dir() && chatterbox_folder_problems(folder).is_empty()
}

fn list_tts_dirs(root: &Path) -> Vec<PathBuf> {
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
    walk(root, 0, 2, &mut out);
    out
}

/// Scan `<modelRoot>/tts` for ready Chatterbox ONNX folders. Deterministic order by id. An
/// absent root yields an empty list, never an error.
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
    for folder in list_tts_dirs(&tts_root) {
        if !is_chatterbox_dir(&folder) {
            continue;
        }
        let Some(name) = folder.file_name().map(|n| n.to_string_lossy().into_owned()) else {
            continue;
        };
        let id = format!("tts-{name}");
        found.insert(
            id.clone(),
            VoiceOption {
                id,
                name,
                engine: "chatterbox".into(),
                language: Some("en".into()),
                sample_rate: SAMPLE_RATE_24K,
            },
        );
    }
    found.into_values().collect()
}

/// Resolve the Chatterbox model folder under `modelRoot`.
///
/// Precedence: explicit `voice.voiceId` (catalog id `tts-<folder>`, folder name, or path
/// relative to `modelRoot` / `modelRoot/tts`), otherwise the first valid Chatterbox folder under
/// `<modelRoot>/tts`. Paths are confined to `modelRoot`; nothing is ever written into it.
pub fn resolve_chatterbox_model_dir(config: &VoiceConfig) -> Result<PathBuf, AppError> {
    let root = config.model_root.as_ref().ok_or_else(|| {
        AppError::Config(
            "no model root is configured; set Settings → Models → Model folder (modelRoot) or \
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
        .voice_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if let Some(id) = selected {
        let folder = id.strip_prefix("tts-").unwrap_or(id);
        let rel = Path::new(folder);
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(p) = safe_join(root, &Path::new("tts").join(rel)) {
            candidates.push(p);
        }
        if let Some(p) = safe_join(root, rel) {
            candidates.push(p);
        }
        for candidate in &candidates {
            if is_chatterbox_dir(candidate) {
                return Ok(candidate.clone());
            }
        }
        let wanted = rel.file_name().and_then(|n| n.to_str()).unwrap_or(folder);
        let mut nested = list_tts_dirs(&root.join("tts"));
        nested.sort();
        if let Some(found) = nested.into_iter().find(|d| {
            d.file_name().and_then(|n| n.to_str()) == Some(wanted) && is_chatterbox_dir(d)
        }) {
            return Ok(found);
        }
        if let Some(candidate) = candidates.iter().find(|p| p.is_dir()) {
            return Err(AppError::Config(format!(
                "Chatterbox model `{id}` at {} is not ready: {}",
                candidate.display(),
                chatterbox_folder_problems(candidate).join("; ")
            )));
        }
        return Err(AppError::Config(format!(
            "Chatterbox ONNX model `{id}` was not found under {}\\tts",
            root.display()
        )));
    }
    let tts_root = root.join("tts");
    let mut dirs = list_tts_dirs(&tts_root);
    dirs.sort();
    dirs.sort_by_key(|d| {
        let name = d
            .file_name()
            .map(|n| n.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        !name.contains("chatterbox")
    });
    if let Some(found) = dirs.into_iter().find(|d| is_chatterbox_dir(d)) {
        return Ok(found);
    }
    Err(AppError::Config(format!(
        "no Chatterbox ONNX model (4 graphs + tokenizer.json) found under {}; add one or pick it \
         in Settings -> Voice",
        tts_root.display()
    )))
}

fn find_char(chars: &[char], from: usize, needle: char) -> Option<usize> {
    (from..chars.len()).find(|&i| chars[i] == needle)
}

fn strip_code_blocks(input: &str) -> String {
    let mut out = String::new();
    let mut fence: Option<&'static str> = None;
    for line in input.lines() {
        let trimmed = line.trim_start();
        if let Some(marker) = fence {
            if trimmed.starts_with(marker) {
                fence = None;
            }
            out.push('\n');
            continue;
        }
        if trimmed.starts_with("```") {
            fence = Some("```");
            out.push('\n');
            continue;
        }
        if trimmed.starts_with("~~~") {
            fence = Some("~~~");
            out.push('\n');
            continue;
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}

fn strip_links_and_urls(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::new();
    let mut i = 0usize;
    while i < chars.len() {
        let img = chars[i] == '!' && chars.get(i + 1) == Some(&'[');
        let bracket = if img { i + 1 } else { i };
        if chars.get(bracket) == Some(&'[')
            && let Some(close) = find_char(&chars, bracket + 1, ']')
            && chars.get(close + 1) == Some(&'(')
            && let Some(paren) = find_char(&chars, close + 2, ')')
        {
            let label: String = chars[bracket + 1..close].iter().collect();
            let label = label.trim();
            if !label.is_empty() {
                out.push(' ');
                out.push_str(label);
                out.push(' ');
            }
            i = paren + 1;
            continue;
        }
        if chars[i] == '<'
            && let Some(gt) = find_char(&chars, i + 1, '>')
        {
            let inner: String = chars[i + 1..gt].iter().collect();
            let t = inner.trim_start();
            let looks_like_tag =
                t.starts_with('/') || t.chars().next().is_some_and(|c| c.is_ascii_alphabetic());
            if looks_like_tag && !inner.contains('\n') && inner.len() <= 200 {
                out.push(' ');
                i = gt + 1;
                continue;
            }
        }
        if (chars[i] == 'h' || chars[i] == 'H') && i + 8 <= chars.len() {
            let head: String = chars[i..i + 8]
                .iter()
                .collect::<String>()
                .to_ascii_lowercase();
            if head.starts_with("http://") || head.starts_with("https:/") {
                let boundary = i == 0
                    || chars[i - 1].is_whitespace()
                    || matches!(chars[i - 1], '(' | '[' | '<' | '"' | '\'');
                if boundary {
                    while i < chars.len() && !chars[i].is_whitespace() {
                        i += 1;
                    }
                    out.push(' ');
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn strip_line_markers(line: &str) -> String {
    let mut l = line.trim();
    if l.is_empty() {
        return String::new();
    }
    // Horizontal rules and table separator rows.
    if l.chars()
        .all(|c| matches!(c, '-' | '*' | '_' | ' ' | ':' | '|'))
        && l.chars().filter(|c| matches!(c, '-' | '*' | '_')).count() >= 3
    {
        return String::new();
    }
    if let Some(rest) = l.strip_prefix('#') {
        let had_heading = rest.starts_with(char::is_whitespace);
        let stripped = rest.trim_start_matches('#');
        if had_heading || stripped.starts_with(char::is_whitespace) {
            l = stripped.trim_start();
        }
    }
    if let Some(rest) = l.strip_prefix('>') {
        l = rest.trim_start();
    }
    for marker in ["- ", "* ", "+ "] {
        if let Some(rest) = l.strip_prefix(marker) {
            l = rest;
            break;
        }
    }
    let digits = l.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 {
        let rest = &l[digits..];
        if let Some(next) = rest.strip_prefix(". ").or_else(|| rest.strip_prefix(") ")) {
            l = next;
        }
    }
    l.trim().to_string()
}

fn strip_inline_markup(input: &str) -> String {
    let replaced = input.replace("**", "").replace("__", "").replace("~~", "");
    replaced
        .chars()
        .filter(|c| !matches!(c, '`' | '*'))
        .collect()
}

fn is_emoji_like(c: char) -> bool {
    let u = c as u32;
    matches!(
        u,
        0x1F000..=0x1FAFF // pictographs, emoticons, transport, flags, skin tones
            | 0x2600..=0x27BF // misc symbols and dingbats
            | 0x2B00..=0x2BFF // stars and arrows emoji
            | 0xFE0E
            | 0xFE0F
            | 0x200D
            | 0x20E3
            | 0xE0020..=0xE007F
    )
}

fn cap_speech_text(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= MAX_SPEECH_CHARS {
        return text.to_string();
    }
    let slice = &chars[..MAX_SPEECH_CHARS];
    let mut sentence_end = 0usize;
    for i in 0..slice.len() {
        if matches!(slice[i], '.' | '!' | '?')
            && (i + 1 == slice.len() || slice[i + 1].is_whitespace())
            && i + 1 >= 200
        {
            sentence_end = i + 1;
        }
    }
    if sentence_end >= 200 {
        return slice[..sentence_end].iter().collect();
    }
    let word_end = slice
        .iter()
        .rposition(|c| c.is_whitespace())
        .unwrap_or(slice.len());
    let cut = if word_end >= 200 {
        &slice[..word_end]
    } else {
        slice
    };
    let mut out: String = cut.iter().collect();
    while out.ends_with(|c: char| c.is_whitespace() || matches!(c, ',' | ';' | ':')) {
        out.pop();
    }
    if !out.ends_with(['.', '!', '?']) {
        out.push('.');
    }
    out
}

/// Turns a Markdown assistant reply into clean spoken text: fenced code blocks are omitted,
/// Markdown/HTML syntax, bare URLs and emojis are stripped, whitespace is collapsed and the
/// result is capped at [`MAX_SPEECH_CHARS`] at a sentence boundary where possible.
pub fn prepare_speech_text(text: &str) -> String {
    if text.trim().is_empty() {
        return String::new();
    }
    let no_code = strip_code_blocks(text);
    let no_links = strip_links_and_urls(&no_code);
    let lines: Vec<String> = no_links
        .lines()
        .map(strip_line_markers)
        .filter(|l| !l.is_empty())
        .collect();
    let inline = strip_inline_markup(&lines.join(" "));
    let no_emoji: String = inline.chars().filter(|c| !is_emoji_like(*c)).collect();
    let collapsed = no_emoji.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut normalized = String::with_capacity(collapsed.len());
    for ch in collapsed.chars() {
        if matches!(ch, ',' | '.' | ';' | ':' | '!' | '?') && normalized.ends_with(' ') {
            normalized.pop();
        }
        normalized.push(ch);
    }
    cap_speech_text(normalized.trim())
}

/// Split text into speech synthesis chunks (≤ [`MAX_TTS_CHARS`]) without breaking words where
/// avoidable. Sentences are the primary unit (prosody stays continuous and adjacent short
/// sentences combine after the first chunk); a short first chunk keeps time-to-first-audio low,
/// and longer sentences split at clause punctuation or word boundaries. Spoken text is sanitized
/// first.
pub fn split_text_for_tts(text: &str) -> Vec<String> {
    // Sentence-level chunks preserve natural prosody and avoid resetting the model context on
    // every comma. The first chunk is capped shorter so first audio arrives promptly; later
    // chunks may combine adjacent short sentences up to a larger cap to keep decoder invocations
    // (and boundary gaps) low. Longer sentences split at clause punctuation or word boundaries.
    const FIRST_CHUNK_MAX_CHARS: usize = 110;
    const NEXT_CHUNK_MAX_CHARS: usize = 200;

    fn push_words(out: &mut Vec<String>, piece: &str, max_chars: usize) {
        let mut chunk = String::new();
        for word in piece.split_whitespace() {
            if !chunk.is_empty() && chunk.chars().count() + word.chars().count() + 1 > max_chars {
                out.push(std::mem::take(&mut chunk));
            }
            if !chunk.is_empty() {
                chunk.push(' ');
            }
            chunk.push_str(word);
        }
        if !chunk.is_empty() {
            out.push(chunk);
        }
    }
    fn push_piece(out: &mut Vec<String>, piece: &str, max_chars: usize) {
        let piece = piece.trim();
        if piece.is_empty() {
            return;
        }
        let chars: Vec<char> = piece.chars().collect();
        if chars.len() <= max_chars {
            out.push(piece.to_string());
            return;
        }
        // Split at natural clause punctuation while keeping the punctuation with its clause.
        let mut start = 0usize;
        for i in 0..chars.len() {
            let c = chars[i];
            let at_clause = matches!(c, ',' | ';' | ':' | '—');
            let at_dash = c == '-' && i > 0 && chars[i - 1] == ' ';
            if !(at_clause || at_dash) {
                continue;
            }
            let end = if at_dash { i.saturating_sub(1) } else { i + 1 };
            if end <= start {
                continue;
            }
            let candidate: String = chars[start..end].iter().collect();
            let candidate = candidate.trim();
            if candidate.chars().count() > max_chars {
                push_words(out, candidate, max_chars);
            } else if !candidate.is_empty() {
                out.push(candidate.to_string());
            }
            start = end;
        }
        if start < chars.len() {
            let rest: String = chars[start..].iter().collect();
            if !rest.trim().is_empty() {
                push_words(out, &rest, max_chars);
            }
        }
    }
    let prepared = prepare_speech_text(text);
    let trimmed = prepared.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let mut sentences: Vec<String> = Vec::new();
    for paragraph in trimmed.split('\n') {
        let mut buf = String::new();
        let mut chars = paragraph.chars().peekable();
        while let Some(c) = chars.next() {
            buf.push(c);
            if matches!(c, '.' | '!' | '?') && chars.peek().is_none_or(|n| n.is_whitespace()) {
                let piece = buf.trim();
                if !piece.is_empty() {
                    sentences.push(piece.to_string());
                }
                buf.clear();
            }
        }
        let piece = buf.trim();
        if !piece.is_empty() {
            sentences.push(piece.to_string());
        }
    }
    let first_cap = FIRST_CHUNK_MAX_CHARS.min(MAX_TTS_CHARS);
    let next_cap = NEXT_CHUNK_MAX_CHARS.min(MAX_TTS_CHARS);
    let mut pieces: Vec<String> = Vec::new();
    for sentence in sentences {
        let cap = if pieces.is_empty() {
            first_cap
        } else {
            next_cap
        };
        push_piece(&mut pieces, &sentence, cap);
    }
    let mut merged: Vec<String> = Vec::new();
    for piece in pieces {
        let piece = piece.trim().to_string();
        if piece.is_empty() {
            continue;
        }
        let is_first_chunk = merged.len() == 1;
        if let Some(last) = merged.last_mut() {
            let combined_len = last.chars().count() + 1 + piece.chars().count();
            // Keep the first chunk short for time-to-first-audio; combine later short
            // sentences while they stay under the larger cap.
            let can_merge = if is_first_chunk {
                last.chars().count() < 18 && combined_len <= first_cap
            } else {
                combined_len <= next_cap
            };
            if can_merge {
                last.push(' ');
                last.push_str(&piece);
                continue;
            }
        }
        merged.push(piece);
    }
    merged
}

// ---------------------------------------------------------------------------------------------
// Chatterbox Nano v2 ONNX adapter
// ---------------------------------------------------------------------------------------------

struct LoadedTts {
    model: ChatterboxTurbo<f32, f32, f32, f32>,
    voice: VoiceConditioning,
}

/// Production TTS backend backed by the four Chatterbox ONNX graphs on DirectML.
pub struct ChatterboxTts {
    model_dir: PathBuf,
    state: Mutex<Option<LoadedTts>>,
}

impl ChatterboxTts {
    pub fn resolve(config: &VoiceConfig) -> Result<Self, AppError> {
        validate_engine(&config.tts_engine)?;
        let model_dir = resolve_chatterbox_model_dir(config)?;
        Ok(Self {
            model_dir,
            state: Mutex::new(None),
        })
    }

    pub fn model_dir(&self) -> &Path {
        &self.model_dir
    }

    fn load_options(env: &Environment) -> Result<LoadOptions<f32, f32, f32, f32>, AppError> {
        use chatterbox_rs::ort::session::Session;
        use chatterbox_rs::ort::session::builder::GraphOptimizationLevel;
        // The two small token/text graphs run far faster on the ORT CPU EP for single-token
        // autoregressive steps than through DirectML's per-node dispatch overhead on this class
        // of GPU (measured ~13 ms vs ~38 ms per speech token on a GTX 1060), and keep their
        // weights out of the 6 GB VRAM budget shared with Ollama. The encoder/decoder stay on
        // DirectML, where their convolutional workloads are much faster.
        let cpu_builder = |label: &str| -> Result<
            chatterbox_rs::ort::session::builder::SessionBuilder,
            AppError,
        > {
            let s = Session::builder(env)
                .map_err(|e| AppError::Config(format!("Chatterbox {label}: {e}")))?;
            s.with_optimization_level(GraphOptimizationLevel::Level3)
                .map_err(|e| AppError::Config(format!("Chatterbox {label}: {e}")))
        };
        let dml_builder = |label: &str| -> Result<
            chatterbox_rs::ort::session::builder::SessionBuilder,
            AppError,
        > {
            ort_env::dml_session_builder(env)
                .map_err(|e| AppError::Config(format!("Chatterbox {label}: {}", e.message())))
        };
        Ok(LoadOptions {
            speech_encoder: speech_encoder::Metadata {
                variant: model::Variant::<f32>::FP32,
            },
            speech_encoder_session_builder: Some(dml_builder("speech_encoder")?),
            token_embedder: token_embedder::Metadata {
                variant: model::Variant::<f32>::FP32,
            },
            token_embedder_session_builder: Some(cpu_builder("token_embedder")?),
            language_model: language_model::Metadata {
                variant: model::Variant::<f32>::FP32,
            },
            language_model_session_builder: Some(cpu_builder("language_model")?),
            // Chatterbox Nano v2 has 12 layers with 12 KV heads and head_dim 64; the CPU EP
            // keeps the KV cache in host memory alongside the language model.
            language_model_kv_device: language_model::KvCacheDevice::Cpu,
            conditional_decoder: conditional_decoder::Metadata {
                variant: model::Variant::<f32>::FP32,
            },
            conditional_decoder_session_builder: Some(dml_builder("conditional_decoder")?),
            sample_rate: SAMPLE_RATE_24K,
            num_kv_heads: 12,
            head_dim: 64,
        })
    }

    fn load(&self) -> Result<LoadedTts, AppError> {
        let problems = chatterbox_folder_problems(&self.model_dir);
        if !problems.is_empty() {
            return Err(AppError::Config(format!(
                "Chatterbox model at {} is not ready: {}",
                self.model_dir.display(),
                problems.join("; ")
            )));
        }
        let onnx_dir = chatterbox_onnx_dir(&self.model_dir);
        let tokenizer = self.model_dir.join("tokenizer.json");
        let _guard = LOAD_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        {
            let mut dir_lock = chatterbox_rs::config::ONNX_DIR
                .write()
                .unwrap_or_else(|p| p.into_inner());
            *dir_lock = onnx_dir;
            let mut tok_lock = chatterbox_rs::config::TOKENIZER_PATH
                .write()
                .unwrap_or_else(|p| p.into_inner());
            *tok_lock = tokenizer;
        }
        let env = ort_env::environment()?;
        let options = Self::load_options(&env)?;
        let mut model =
            ChatterboxTurbo::load_with_environment_and_options(&env, options).map_err(|e| {
                AppError::Config(format!(
                    "failed to load Chatterbox ONNX from {} on the DirectML GPU: {e}",
                    self.model_dir.display()
                ))
            })?;
        let reference_path = self.model_dir.join("default_voice.wav");
        let reference = if reference_path.is_file() {
            fs::read(&reference_path).map_err(|e| {
                AppError::Config(format!(
                    "could not read voice reference {}: {e}",
                    reference_path.display()
                ))
            })?
        } else {
            DEFAULT_VOICE_WAV.to_vec()
        };
        let voice = model.prepare_voice(reference).map_err(|e| {
            AppError::Internal(format!(
                "could not prepare the default Chatterbox voice: {e}"
            ))
        })?;
        Ok(LoadedTts { model, voice })
    }

    fn ensure_loaded<'a>(
        &self,
        guard: &'a mut Option<LoadedTts>,
    ) -> Result<&'a mut LoadedTts, AppError> {
        if guard.is_none() {
            *guard = Some(self.load()?);
        }
        Ok(guard.as_mut().expect("loaded above"))
    }
}

impl ChatterboxTts {
    fn speak_chunks(
        &self,
        chunks: &[String],
        cancel: &CancellationToken,
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        if chunks.is_empty() {
            return Ok(());
        }
        if cancel.is_cancelled() {
            return Err(AppError::StreamAborted("voice cancelled".into()));
        }
        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        let loaded = self.ensure_loaded(&mut guard)?;
        let sample_rate = loaded.model.sample_rate;
        // One resampler across all chunks keeps boundary phases continuous (and is a no-op for
        // the 24 kHz model output).
        let mut resampler = LinearResampler::new(sample_rate, SAMPLE_RATE_24K);
        for chunk in chunks {
            if cancel.is_cancelled() {
                return Err(AppError::StreamAborted("voice cancelled".into()));
            }
            let options = GenerateOptions {
                max_new_tokens: NonZeroU32::new(1024).expect("non-zero"),
                ..GenerateOptions::default()
            };
            let cancelled = || cancel.is_cancelled();
            let samples = match loaded.model.generate_with_voice_cancellable(
                chunk,
                &loaded.voice,
                options,
                &cancelled,
            ) {
                Ok(samples) => samples,
                Err(chatterbox_rs::ChatterboxError::Cancelled) => {
                    return Err(AppError::StreamAborted("voice cancelled".into()));
                }
                Err(e) => {
                    return Err(AppError::Internal(format!(
                        "Chatterbox synthesis failed: {e}"
                    )));
                }
            };
            if cancel.is_cancelled() {
                return Err(AppError::StreamAborted("voice cancelled".into()));
            }
            if samples.is_empty() {
                continue;
            }
            let mut pcm: Vec<i16> = Vec::with_capacity(
                samples.len() * SAMPLE_RATE_24K as usize / sample_rate.max(1) as usize + 8,
            );
            resampler.process(&samples, |s| {
                pcm.push(f32_to_i16(soft_limit_sample(s)));
            });
            for frame in pcm.chunks(DSP_CALLBACK_FRAMES) {
                if cancel.is_cancelled() {
                    return Err(AppError::StreamAborted("voice cancelled".into()));
                }
                on_pcm24(frame)?;
            }
        }
        let mut tail: Vec<i16> = Vec::new();
        resampler.flush(|s| tail.push(f32_to_i16(soft_limit_sample(s))));
        for frame in tail.chunks(DSP_CALLBACK_FRAMES) {
            if cancel.is_cancelled() {
                return Err(AppError::StreamAborted("voice cancelled".into()));
            }
            on_pcm24(frame)?;
        }
        Ok(())
    }
}

impl TtsBackend for ChatterboxTts {
    fn warm(&self) -> Result<(), AppError> {
        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        self.ensure_loaded(&mut guard).map(|_| ())
    }

    fn speak(
        &self,
        text: &str,
        cancel: &CancellationToken,
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        if text.trim().is_empty() {
            return Ok(());
        }
        if cancel.is_cancelled() {
            return Err(AppError::StreamAborted("voice cancelled".into()));
        }
        let chunks = split_text_for_tts(text);
        if chunks.is_empty() {
            return Ok(());
        }
        self.speak_chunks(&chunks, cancel, on_pcm24)
    }

    fn speak_prepared(
        &self,
        chunk: &str,
        cancel: &CancellationToken,
        on_pcm24: &mut dyn FnMut(&[i16]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        if chunk.trim().is_empty() {
            return Ok(());
        }
        self.speak_chunks(&[chunk.to_string()], cancel, on_pcm24)
    }

    fn description(&self) -> String {
        format!(
            "Chatterbox Nano v2 ONNX (CPU language model, {} encoder/decoder, {} Hz, {})",
            ort_env::ACCELERATION_LABEL,
            SAMPLE_RATE_24K,
            self.model_dir.display()
        )
    }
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

    fn write_fake_chatterbox(folder: &Path) {
        let onnx = folder.join("onnx");
        fs::create_dir_all(&onnx).unwrap();
        for name in [
            "speech_encoder.onnx",
            "embed_tokens.onnx",
            "language_model.onnx",
            "conditional_decoder.onnx",
            "conditional_decoder.onnx_data",
        ] {
            fs::write(onnx.join(name), b"fixture").unwrap();
        }
        fs::write(folder.join("tokenizer.json"), b"{}").unwrap();
    }

    #[test]
    fn discovers_local_chatterbox_models() {
        let dir = tempfile::tempdir().unwrap();
        let model = dir.path().join("tts").join("chatterbox-nano-v2");
        write_fake_chatterbox(&model);
        let voices = discover_voices(Some(dir.path()), Some("chatterbox"));
        assert_eq!(voices.len(), 1);
        assert_eq!(voices[0].id, "tts-chatterbox-nano-v2");
        assert_eq!(voices[0].name, "chatterbox-nano-v2");
        assert_eq!(voices[0].engine, "chatterbox");
        assert_eq!(voices[0].sample_rate, 24_000);
        assert!(discover_voices(Some(dir.path()), Some("cloud")).is_empty());
        assert!(discover_voices(Some(dir.path()), Some("piper")).is_empty());
        assert!(discover_voices(None, None).is_empty());
    }

    #[test]
    fn resolves_chatterbox_model_folder() {
        let dir = tempfile::tempdir().unwrap();
        let model = dir.path().join("tts").join("chatterbox-nano-v2");
        write_fake_chatterbox(&model);
        let cfg = VoiceConfig {
            model_root: Some(dir.path().to_path_buf()),
            voice_id: Some("tts-chatterbox-nano-v2".into()),
            ..VoiceConfig::default()
        };
        assert_eq!(resolve_chatterbox_model_dir(&cfg).unwrap(), model);
        let auto = VoiceConfig {
            model_root: Some(dir.path().to_path_buf()),
            ..VoiceConfig::default()
        };
        assert_eq!(resolve_chatterbox_model_dir(&auto).unwrap(), model);
        let escape = VoiceConfig {
            voice_id: Some("../secret".into()),
            ..cfg
        };
        assert!(resolve_chatterbox_model_dir(&escape).is_err());
    }

    #[test]
    fn splits_text_into_sentence_sized_chunks() {
        assert!(split_text_for_tts("   ").is_empty());
        let chunks = split_text_for_tts("Hello there. This is a second sentence! And a third?");
        assert!(chunks.len() >= 2, "chunks {chunks:?}");
        assert!(chunks.iter().all(|c| c.chars().count() <= MAX_TTS_CHARS));
        let long = "word ".repeat(120);
        let chunks = split_text_for_tts(&long);
        assert!(chunks.len() >= 2);
        assert!(chunks.iter().all(|c| c.chars().count() <= MAX_TTS_CHARS));
    }

    #[test]
    fn speech_text_strips_markdown_code_links_and_emojis() {
        let raw = "## Summary\n\n- Fixed **the bug** in [App.tsx](https://example.com/app) 🎉\n- See `npm test` 😀\n\n```ts\nconst secret = 1;\n```\nDone.";
        let spoken = prepare_speech_text(raw);
        assert!(spoken.contains("Summary"));
        assert!(spoken.contains("Fixed the bug in App.tsx"));
        assert!(spoken.contains("See npm test"));
        assert!(spoken.contains("Done."));
        assert!(!spoken.contains("const secret"));
        assert!(!spoken.contains("http"));
        assert!(!spoken.contains("**"));
        assert!(!spoken.contains('🎉'));
        assert!(!spoken.contains('😀'));
        assert!(!spoken.contains('\n'));
    }

    #[test]
    fn speech_text_caps_long_replies_at_sentence_boundary() {
        let long = "This is a useful sentence. ".repeat(80);
        let spoken = prepare_speech_text(&long);
        assert!(spoken.chars().count() <= MAX_SPEECH_CHARS);
        assert!(spoken.ends_with('.'));
        assert!(
            split_text_for_tts(&long)
                .iter()
                .all(|c| c.chars().count() <= MAX_TTS_CHARS)
        );
    }

    #[test]
    fn split_text_for_tts_returns_nothing_for_emoji_only_text() {
        assert!(split_text_for_tts("🎉 🎉").is_empty());
        assert_eq!(prepare_speech_text("  "), "");
    }

    #[test]
    fn split_text_for_tts_keeps_sentence_prosody_and_short_first_chunk() {
        let reply = "I found the parser issue and updated the tokenizer, so long chats keep their context. The regression test passes now, and the full history stays in the thread.";
        let chunks = split_text_for_tts(reply);
        assert_eq!(
            chunks.len(),
            2,
            "two sentences should not be split at commas: {chunks:?}"
        );
        assert!(chunks[0].chars().count() <= 110, "first chunk {chunks:?}");
        assert!(
            chunks[0].ends_with("context."),
            "sentence boundary kept: {chunks:?}"
        );
        assert!(chunks.iter().all(|c| c.chars().count() <= MAX_TTS_CHARS));

        let long = "First, Slate checks the context window carefully. Second, it summarizes the older messages while keeping the complete history. Third, the local model answers the newest question, and speech continues without pausing the rest of the conversation.";
        let chunks = split_text_for_tts(long);
        assert_eq!(
            chunks.len(),
            2,
            "later short sentences combine under the larger cap: {chunks:?}"
        );
        assert!(chunks[0].chars().count() <= 110);
        assert!(chunks.iter().all(|c| c.chars().count() <= MAX_TTS_CHARS));
    }

    #[test]
    fn soft_limiter_preserves_quiet_audio_and_bounds_peaks() {
        for sample in [-0.8, -0.2, 0.0, 0.2, 0.8, 0.9] {
            assert!((soft_limit_sample(sample) - sample).abs() < 1e-6);
        }
        for sample in [-10.0, -1.5, 1.5, 10.0] {
            let out = soft_limit_sample(sample);
            assert!(out.is_finite());
            assert!(out.abs() <= LIMITER_CEIL);
            assert_eq!(out.signum(), sample.signum());
        }
        assert_eq!(soft_limit_sample(f32::NAN), 0.0);
    }

    #[test]
    fn rejects_cloud_and_retired_tts_engines() {
        assert!(validate_engine("chatterbox").is_ok());
        assert!(validate_engine("Chatterbox-ONNX").is_ok());
        assert!(validate_engine("piper").is_err());
        assert!(validate_engine("elevenlabs").is_err());
        assert!(validate_engine("openai").is_err());
    }
}
