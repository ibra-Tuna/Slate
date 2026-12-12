//! `diagnostics_bundle` (Task 1.1): a zip for bug reports with versions, the GPU probe,
//! `/api/ps`, settings (no secrets; URLs with credentials redacted) and the last log tail.
//! Never includes conversations, prompts, attachments or audio.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use tauri::State;

use crate::error::AppError;
use crate::models::{AppSettings, DiagnosticsBundle};
use crate::services::logging::{self, redact_block};
use crate::services::ollama_daemon::OllamaDaemon;
use crate::services::process_guard::ProcessGuard;
use crate::services::workspace::WorkspaceStore;
use crate::state::AppState;

const LOG_TAIL_BYTES: u64 = 256 * 1024;
const GPU_PROBE_TIMEOUT: Duration = Duration::from_secs(5);

/// Writes a diagnostics zip (versions, GPU probe, `/api/ps`, settings without secrets, last
/// log tail; never conversations, prompts or audio) under `$APPLOCALDATA/diagnostics/` and
/// returns its path.
#[tauri::command]
pub async fn diagnostics_bundle(
    state: State<'_, AppState>,
    store: State<'_, Arc<WorkspaceStore>>,
) -> Result<DiagnosticsBundle, AppError> {
    let persistence = store.persistence().clone();
    let mut entries: Vec<(&str, String)> = Vec::new();

    let ollama_version = match state.ollama.version().await {
        Ok(v) => v,
        Err(e) => format!("unavailable: {e}"),
    };
    entries.push((
        "versions.txt",
        versions_text(
            &ollama_version,
            state.daemon.ownership().await.map(|o| format!("{o:?}")),
        ),
    ));
    entries.push((
        "api-ps.json",
        match state.ollama.list_running_models().await {
            Ok(models) => serde_json::to_string_pretty(&models)?,
            Err(e) => format!(
                "{{\"error\": {}}}",
                serde_json::Value::String(e.to_string())
            ),
        },
    ));
    entries.push(("gpu.txt", gpu_probe().await));
    entries.push(("settings.json", settings_json(&store.settings())?));
    entries.push((
        "log-tail.txt",
        logging::log_tail(&persistence.logs_dir(), LOG_TAIL_BYTES)
            .unwrap_or_else(|| "(no log file found)".into()),
    ));

    let out_dir = persistence.data_dir().join("diagnostics");
    let path = tauri::async_runtime::spawn_blocking(move || write_bundle(&out_dir, &entries))
        .await
        .map_err(|e| AppError::Internal(format!("diagnostics_bundle: {e}")))??;
    Ok(DiagnosticsBundle {
        path: path.to_string_lossy().into_owned(),
    })
}

fn versions_text(ollama_version: &str, ownership: Option<String>) -> String {
    format!(
        "slate: {}\ntauri: {}\nwebview: {}\nos: {} {} ({})\nollama: {}\nollama daemon: {}\nrecommended daemon env: {}\n",
        env!("CARGO_PKG_VERSION"),
        tauri::VERSION,
        tauri::webview_version().unwrap_or_else(|e| format!("unknown ({e})")),
        std::env::consts::OS,
        std::env::consts::ARCH,
        std::env::consts::FAMILY,
        ollama_version,
        ownership.unwrap_or_else(|| "not started by Slate".into()),
        OllamaDaemon::recommended_env().join(" "),
    )
}

/// Settings without anything secret-shaped: credentials in URLs are redacted, and each line
/// passes the log redactor.
pub fn settings_json(settings: &AppSettings) -> Result<String, AppError> {
    let mut s = settings.clone();
    s.ollama_base_url = crate::error::redact_credentials(&s.ollama_base_url);
    Ok(redact_block(&serde_json::to_string_pretty(&s)?))
}

/// `nvidia-smi` summary through `ProcessGuard`; "not available" when missing.
async fn gpu_probe() -> String {
    let mut cmd = tokio::process::Command::new("nvidia-smi");
    cmd.args([
        "--query-gpu=name,driver_version,memory.total,memory.used,compute_cap",
        "--format=csv",
    ])
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::piped())
    .stdin(std::process::Stdio::null());
    let mut child = match ProcessGuard::spawn(cmd) {
        Ok(c) => c,
        Err(e) => return format!("nvidia-smi not available: {e}\n"),
    };
    let stdout = child.take_stdout();
    let read = async {
        let mut out = String::new();
        if let Some(mut so) = stdout {
            use tokio::io::AsyncReadExt;
            let _ = so.read_to_string(&mut out).await;
        }
        let status = child.wait().await;
        (out, status)
    };
    match tokio::time::timeout(GPU_PROBE_TIMEOUT, read).await {
        Ok((out, Ok(st))) if st.success() => out,
        Ok((out, st)) => format!("nvidia-smi failed ({st:?})\n{out}"),
        Err(_) => "nvidia-smi timed out\n".into(),
    }
}

/// Writes `entries` into `<dir>/slate-diagnostics-<ts>.zip` (atomically).
pub fn write_bundle(dir: &Path, entries: &[(&str, String)]) -> Result<PathBuf, AppError> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join(format!(
        "slate-diagnostics-{}.zip",
        chrono::Utc::now().format("%Y%m%dT%H%M%SZ")
    ));
    crate::services::persistence::write_atomic_with(&path, |file| {
        let mut zip = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, content) in entries {
            zip.start_file(*name, opts).map_err(std::io::Error::other)?;
            zip.write_all(content.as_bytes())?;
        }
        zip.finish().map_err(std::io::Error::other)?;
        Ok(())
    })?;
    Ok(path)
}
