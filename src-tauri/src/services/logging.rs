//! Logging with redaction (Task 1.1, roadmap §1 "Logging").
//!
//! - `log` facade → `tauri-plugin-log` (stdout + `LogDir/karen.log`, rotate at 10 MB, keep 7).
//!   `tracing` events reach the same sink through tracing's `log` feature.
//! - Every line passes [`redact`] in the plugin's formatter, so nothing written to disk carries
//!   prompts, file contents, audio, secrets or `Authorization` values — even if a call site
//!   forgot. Call sites still must not log such data (defence in depth).
//! - [`install_panic_hook`] writes a redacted `crash-<ts>.log` next to the logs.

use std::borrow::Cow;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use regex::{Captures, Regex};

pub const LOG_FILE_STEM: &str = "karen";
/// Rotate at 10 MB, keep 7 files.
pub const LOG_MAX_FILE_BYTES: u128 = 10 * 1024 * 1024;
pub const LOG_KEEP_FILES: usize = 7;

pub const REDACTED: &str = "[redacted]";

/// `Authorization: <anything up to end of line / quote / comma>` and `Bearer <token>`.
static AUTH_HEADER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\b((?:proxy-)?authorization|x-api-key|api-key|cookie|set-cookie)(\s*[:=]\s*)("?)[^"\r\n,;}]*"#)
        .expect("valid regex")
});
static BEARER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(bearer|basic|token)\s+[A-Za-z0-9._~+/=\-]{4,}").expect("valid regex")
});
/// Well-known API key shapes (OpenAI/Anthropic `sk-`, GitHub, AWS, Google, Slack, HF, JWTs).
static API_KEYS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"\b(?:",
        r"sk-[A-Za-z0-9_\-]{16,}",
        r"|gh[pousr]_[A-Za-z0-9]{20,}",
        r"|github_pat_[A-Za-z0-9_]{20,}",
        r"|AKIA[0-9A-Z]{16}",
        r"|AIza[0-9A-Za-z_\-]{30,}",
        r"|xox[abposr]-[A-Za-z0-9\-]{10,}",
        r"|hf_[A-Za-z0-9]{20,}",
        r"|eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}",
        r")"
    ))
    .expect("valid regex")
});
/// `key=value` / `key: value` / `"key": "value"` for sensitive keys: secrets and user content.
static SENSITIVE_FIELDS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r#"(?i)("?)\b(prompt|content|thinking|system|messages|message_text|text|transcript|"#,
        r#"arguments|arguments_json|output|audio|pcm|pcm_base64|images|secret|password|passwd|"#,
        r#"api_?key|access_?token|refresh_?token|client_secret|private_?key)\b("?)(\s*[:=]\s*)"#,
        r#"("(?:[^"\\]|\\.)*"|\[[^\]]*\]|[^\s,;}]+)"#
    ))
    .expect("valid regex")
});

/// Redacts secrets and user content from one log line. Cheap when nothing matches.
pub fn redact(line: &str) -> Cow<'_, str> {
    let mut out = Cow::Borrowed(line);
    if out.contains("://") && out.contains('@') {
        out = Cow::Owned(crate::error::redact_credentials(&out));
    }
    out = replace(out, &AUTH_HEADER, |c| {
        format!("{}{}{}{REDACTED}", &c[1], &c[2], &c[3])
    });
    out = replace(out, &BEARER, |c| format!("{} {REDACTED}", &c[1]));
    out = replace(out, &API_KEYS, |_| REDACTED.to_string());
    out = replace(out, &SENSITIVE_FIELDS, |c| {
        let quoted = c[5].starts_with('"');
        let value = if quoted {
            format!("\"{REDACTED}\"")
        } else {
            REDACTED.to_string()
        };
        format!("{}{}{}{}{value}", &c[1], &c[2], &c[3], &c[4])
    });
    out
}

fn replace<'a>(
    input: Cow<'a, str>,
    re: &Regex,
    f: impl Fn(&Captures<'_>) -> String,
) -> Cow<'a, str> {
    if !re.is_match(&input) {
        return input;
    }
    Cow::Owned(re.replace_all(&input, |c: &Captures<'_>| f(c)).into_owned())
}

/// The `tauri-plugin-log` plugin: stdout + LogDir, rotation, redacting formatter.
pub fn log_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .targets([
            Target::new(TargetKind::Stdout),
            Target::new(TargetKind::LogDir {
                file_name: Some(LOG_FILE_STEM.into()),
            }),
        ])
        .level(if cfg!(debug_assertions) {
            log::LevelFilter::Debug
        } else {
            log::LevelFilter::Info
        })
        // Chatty dependencies stay at warn.
        .level_for("hyper", log::LevelFilter::Warn)
        .level_for("hyper_util", log::LevelFilter::Warn)
        .level_for("reqwest", log::LevelFilter::Warn)
        .level_for("tao", log::LevelFilter::Warn)
        .level_for("wry", log::LevelFilter::Warn)
        .format(|out, message, record| {
            let msg = message.to_string();
            out.finish(format_args!(
                "{} [{}] [{}] {}",
                chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ"),
                record.level(),
                record.target(),
                redact(&msg)
            ))
        })
        .max_file_size(LOG_MAX_FILE_BYTES)
        .rotation_strategy(RotationStrategy::KeepSome(LOG_KEEP_FILES))
        .build()
}

/// Installs a panic hook (chained before the default one) that writes a redacted crash file
/// into `log_dir`. Panics stay `unwind` (C-14).
pub fn install_panic_hook(log_dir: PathBuf) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let _ = write_crash_file(&log_dir, &crash_report(info));
        previous(info);
    }));
}

fn crash_report(info: &std::panic::PanicHookInfo<'_>) -> String {
    let payload = info
        .payload()
        .downcast_ref::<&str>()
        .map(|s| (*s).to_string())
        .or_else(|| info.payload().downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "<non-string panic payload>".into());
    let location = info
        .location()
        .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
        .unwrap_or_else(|| "<unknown>".into());
    let thread = std::thread::current();
    let backtrace = std::backtrace::Backtrace::force_capture();
    format!(
        "Karen {} crash at {}\nthread: {}\nlocation: {location}\nmessage: {}\n\nbacktrace:\n{backtrace}\n",
        env!("CARGO_PKG_VERSION"),
        chrono::Utc::now().to_rfc3339(),
        thread.name().unwrap_or("<unnamed>"),
        redact_block(&payload),
    )
}

/// Redact a multi-line block line by line.
pub fn redact_block(text: &str) -> String {
    text.lines()
        .map(|l| redact(l).into_owned())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Writes `report` (already redacted) to `crash-<ts>.log` in `log_dir`.
pub fn write_crash_file(log_dir: &Path, report: &str) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(log_dir)?;
    let path = log_dir.join(format!(
        "crash-{}.log",
        chrono::Utc::now().format("%Y%m%dT%H%M%S%.3fZ")
    ));
    std::fs::write(&path, report)?;
    Ok(path)
}

/// Last `max_bytes` of the newest log file in `log_dir` (redacted again on the way out).
pub fn log_tail(log_dir: &Path, max_bytes: u64) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let newest = std::fs::read_dir(log_dir)
        .ok()?
        .flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.starts_with(LOG_FILE_STEM) && name.ends_with(".log")
        })
        .max_by_key(|e| e.metadata().and_then(|m| m.modified()).ok())?;
    let mut f = std::fs::File::open(newest.path()).ok()?;
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(max_bytes)))
        .ok()?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    Some(redact_block(&String::from_utf8_lossy(&buf)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_lines_are_borrowed() {
        assert!(matches!(
            redact("stream finished in 12 ms"),
            Cow::Borrowed(_)
        ));
    }
}
