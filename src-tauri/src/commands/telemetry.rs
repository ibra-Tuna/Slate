//! `gpu_status`: truthful adapter VRAM for the Session pane and runtime popover.
//!
//! The probe lives in `services::gpu` (DXGI + PDH on Windows, sysfs on Linux, optional NVML
//! enrichment, nvidia-smi fallback). Only dedicated adapter memory is reported — never host
//! RAM or the pagefile. A missing GPU or driver is not an error: the status reports
//! `source: "unavailable"` with zero VRAM so the UI shows "Unavailable", not a bogus budget.
//! Tenants are the models Ollama currently holds in memory; `last_spill` is the latest
//! placement offload warning (if any).

use tauri::State;

use crate::error::AppError;
use crate::models::{GpuStatus, SpillEvent};
use crate::services::gpu::GpuSample;
use crate::state::AppState;

/// Kept for callers/tests that parsed the legacy `nvidia-smi` CSV.
pub use crate::services::gpu::parse_nvidia_smi;

/// Pure mapping from an optional probe sample to the IPC status. Policy flags come from the
/// frozen product rules (`true` / `true` / `false`), never from the probe.
pub fn status_from_sample(
    sample: Option<GpuSample>,
    tenants: Vec<String>,
    last_spill: Option<SpillEvent>,
) -> GpuStatus {
    match sample {
        Some(sample) => sample.into_status(tenants, last_spill),
        None => {
            let mut status = GpuStatus::unavailable(tenants);
            status.last_spill = last_spill;
            status
        }
    }
}

#[tauri::command]
pub async fn gpu_status(state: State<'_, AppState>) -> Result<GpuStatus, AppError> {
    let tenants = state
        .ollama
        .list_running_models()
        .await
        .map(|m| m.into_iter().map(|r| r.name).collect())
        .unwrap_or_default();
    let sample = state.gpu.sample().await;
    Ok(status_from_sample(sample, tenants, state.last_spill()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> GpuSample {
        GpuSample {
            adapter_name: "Radeon RX 7800 XT".into(),
            vendor: "amd".into(),
            vram_total_bytes: 16 * 1024 * 1024 * 1024,
            vram_used_bytes: 3 * 1024 * 1024 * 1024,
            vram_free_bytes: 13 * 1024 * 1024 * 1024,
            shared_memory_bytes: Some(8 * 1024 * 1024 * 1024),
            source: "dxgi".into(),
        }
    }

    #[test]
    fn maps_sample_to_status_bytes_and_policy() {
        let spill = SpillEvent {
            tier: 2,
            model: "slate-chat".into(),
            at: "2026-12-23T10:00:00Z".into(),
            detail: "offload".into(),
        };
        let status = status_from_sample(
            Some(sample()),
            vec!["slate-chat".into()],
            Some(spill.clone()),
        );
        assert_eq!(status.adapter_name, "Radeon RX 7800 XT");
        assert_eq!(status.vendor, "amd");
        assert_eq!(status.vram_total_bytes, 16 * 1024 * 1024 * 1024);
        assert_eq!(status.vram_used_bytes, 3 * 1024 * 1024 * 1024);
        assert_eq!(status.vram_free_bytes, 13 * 1024 * 1024 * 1024);
        assert_eq!(status.shared_memory_bytes, Some(8 * 1024 * 1024 * 1024));
        assert_eq!(status.source, "dxgi");
        assert!(status.gpu_only && status.ram_fallback_allowed && !status.cpu_fallback_allowed);
        assert!(!status.sampled_at.is_empty());
        assert_eq!(status.tenants, vec!["slate-chat".to_string()]);
        assert_eq!(status.last_spill, Some(spill));
    }

    #[test]
    fn none_is_explicit_unavailable_with_no_fake_budget() {
        let spill = SpillEvent {
            tier: 2,
            model: "m".into(),
            at: "2026-12-23T10:00:00Z".into(),
            detail: "d".into(),
        };
        let status = status_from_sample(None, vec!["m".into()], Some(spill.clone()));
        assert_eq!(status.source, "unavailable");
        assert_eq!(status.vendor, "unknown");
        assert_eq!(status.adapter_name, "");
        assert_eq!(status.vram_total_bytes, 0);
        assert_eq!(status.vram_used_bytes, 0);
        assert_eq!(status.vram_free_bytes, 0);
        assert_eq!(status.shared_memory_bytes, None);
        assert!(status.gpu_only && status.ram_fallback_allowed && !status.cpu_fallback_allowed);
        assert_eq!(status.tenants, vec!["m".to_string()]);
        assert_eq!(status.last_spill, Some(spill));
        assert!(!status.sampled_at.is_empty());
    }
}
