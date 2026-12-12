//! `gpu_status` (Task 1.5): GPU memory for the Session pane and runtime popover.
//!
//! Reads `nvidia-smi` through `ProcessGuard` (5 s cap). No GPU or no driver is not an error:
//! the status reports a zero budget so the UI shows "GPU memory unavailable". Tenants are the
//! models Ollama currently holds in memory. Spill events (`GPU_SPILL`) come from the budget
//! service when it lands; until then `last_spill` is `None`.

use std::time::Duration;

use tauri::State;

use crate::error::AppError;
use crate::models::GpuStatus;
use crate::services::process_guard::ProcessGuard;
use crate::state::AppState;

const PROBE_TIMEOUT: Duration = Duration::from_secs(5);

/// Parses one `memory.total,memory.used` CSV row (`nounits`, MiB). Multi-GPU output sums rows.
pub fn parse_memory_csv(out: &str) -> Option<(u32, u32)> {
    let mut total = 0u32;
    let mut used = 0u32;
    let mut rows = 0;
    for line in out.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let mut it = line.split(',').map(str::trim);
        let t: u32 = it.next()?.parse().ok()?;
        let u: u32 = it.next()?.parse().ok()?;
        total = total.saturating_add(t);
        used = used.saturating_add(u);
        rows += 1;
    }
    (rows > 0).then_some((total, used))
}

async fn probe_memory() -> Option<(u32, u32)> {
    let mut cmd = tokio::process::Command::new("nvidia-smi");
    cmd.args([
        "--query-gpu=memory.total,memory.used",
        "--format=csv,noheader,nounits",
    ])
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::null())
    .stdin(std::process::Stdio::null());
    let mut child = ProcessGuard::spawn(cmd).ok()?;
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
    match tokio::time::timeout(PROBE_TIMEOUT, read).await {
        Ok((out, Ok(st))) if st.success() => parse_memory_csv(&out),
        _ => None,
    }
}

#[tauri::command]
pub async fn gpu_status(state: State<'_, AppState>) -> Result<GpuStatus, AppError> {
    let (budget_mib, used_mib) = probe_memory().await.unwrap_or((0, 0));
    let tenants = state
        .ollama
        .list_running_models()
        .await
        .map(|m| m.into_iter().map(|r| r.name).collect())
        .unwrap_or_default();
    Ok(GpuStatus {
        budget_mib,
        used_mib,
        tenants,
        last_spill: None,
        ep: None,
    })
}

#[cfg(test)]
mod tests {
    use super::parse_memory_csv;

    #[test]
    fn parses_single_and_multi_gpu() {
        assert_eq!(parse_memory_csv("8192, 1024\n"), Some((8192, 1024)));
        assert_eq!(
            parse_memory_csv("8192, 1024\n8192, 2\n"),
            Some((16384, 1026))
        );
    }

    #[test]
    fn rejects_garbage_and_empty() {
        assert_eq!(parse_memory_csv(""), None);
        assert_eq!(parse_memory_csv("N/A, N/A"), None);
    }
}
