//! Execution placement preflight: GPU-only policy enforcement.
//!
//! Product rules (frozen in `GpuStatus`):
//! - inference executes on the GPU only (`GPU_ONLY`);
//! - host RAM may extend VRAM as partial GPU+RAM offload (`RAM_FALLBACK_ALLOWED`), slower but
//!   still GPU execution;
//! - CPU-only inference is never allowed (`CPU_FALLBACK_ALLOWED == false`).
//!
//! The preflight reads `/api/ps` before a local chat/agent turn:
//! - loaded `full_gpu` → allow;
//! - loaded `gpu+ram offload` → allow with a warning (and a recorded spill event);
//! - loaded `cpu_only` → block with `AppError::GpuBudget` and an actionable message;
//! - not loaded on a local daemon → require a verified GPU adapter, otherwise the model
//!   would be a CPU-only load; block with `AppError::GpuBudget`.
//!
//! If `/api/ps` itself is unreachable (daemon down / old metadata surface), the preflight
//! deliberately fails open: the request error path reports the daemon problem instead of a
//! misleading policy block. Remote Ollama endpoints only use the residency facts `/api/ps`
//! reports; the local GPU probe cannot describe a remote host.

use chrono::Utc;

use crate::error::AppError;
use crate::models::{ChatRequest, ContextCap, ContextCapReason, RunningModel, SpillEvent};
use crate::services::gpu::GpuSample;
use crate::services::request_builder::context_cap_warning;
use crate::state::AppState;

pub use crate::services::gpu::{CPU_FALLBACK_ALLOWED, GPU_ONLY, RAM_FALLBACK_ALLOWED};

/// Fit/context risk tier for the runtime indicator and warnings.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContextTier {
    /// Requested context survived and the model is on a usable GPU (or cloud).
    Safe,
    /// Context was capped or sits at/near the reserve.
    Tight,
    /// GPU+RAM offload: slower, explicitly allowed by policy.
    SpillRam,
    /// CPU-only execution is prohibited by the GPU-only policy.
    BlockedCpuOnly,
}

impl ContextTier {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Safe => "safe",
            Self::Tight => "tight",
            Self::SpillRam => "spill_ram",
            Self::BlockedCpuOnly => "blocked_cpu_only",
        }
    }
}

/// Residency of one `/api/ps` entry, derived from `size` / `size_vram` bytes only.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Residency {
    /// Whole model in VRAM (`size_vram >= size`, `size > 0`).
    FullGpu,
    /// Some layers on GPU, remainder in host RAM (`0 < size_vram < size`).
    GpuRamOffload { offload_bytes: u64 },
    /// Nothing in VRAM (`size_vram == 0`, `size > 0`) — prohibited.
    CpuOnly,
    /// Daemon reported no size/residency data; do not invent a placement.
    Unknown,
}

/// Placement decision for a request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Placement {
    /// Cloud target: runs on the provider's servers; local GPU policy does not apply.
    Cloud,
    FullGpu,
    GpuRamOffload {
        offload_bytes: u64,
    },
    /// Model not loaded yet; `gpu_verified` says a usable local GPU adapter was probed.
    Unloaded {
        gpu_verified: bool,
    },
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlacementDecision {
    pub placement: Placement,
    pub warnings: Vec<String>,
}

impl PlacementDecision {
    pub fn cloud() -> Self {
        Self {
            placement: Placement::Cloud,
            warnings: Vec::new(),
        }
    }
}

/// Ollama treats `name` and `name:latest` as the same model.
pub fn same_model(a: &str, b: &str) -> bool {
    fn canonical(name: &str) -> &str {
        let name = name.trim();
        name.strip_suffix(":latest").unwrap_or(name)
    }
    canonical(a) == canonical(b)
}

/// Classify an `/api/ps` entry using the reported bytes, not UI flags.
pub fn residency_of(model: &RunningModel) -> Residency {
    if model.size_bytes == 0 {
        return Residency::Unknown;
    }
    if model.size_vram_bytes >= model.size_bytes {
        return Residency::FullGpu;
    }
    if model.size_vram_bytes == 0 {
        return Residency::CpuOnly;
    }
    Residency::GpuRamOffload {
        offload_bytes: model.size_bytes.saturating_sub(model.size_vram_bytes),
    }
}

fn cpu_only_error(model: &str, running: &RunningModel) -> AppError {
    AppError::GpuBudget(format!(
        "GPU-only mode blocked `{model}`: it is loaded CPU-only (0 of {} bytes in VRAM). \
         Free GPU memory or lower the context length, unload it with `ollama stop {model}`, \
         and retry with a model that fits VRAM (GPU+RAM offload is allowed).",
        running.size_bytes
    ))
}

fn no_gpu_error(model: &str, source: &str, detail: &str) -> AppError {
    AppError::GpuBudget(format!(
        "GPU-only mode blocked `{model}`: {detail} (probe source: {source}). \
         Slate does not run local models on CPU. Check the GPU driver or close GPU-heavy \
         apps, or use a cloud model."
    ))
}

fn context_tier_for(cap: &ContextCap) -> ContextTier {
    if cap.capped_by != ContextCapReason::None || cap.tight {
        ContextTier::Tight
    } else {
        ContextTier::Safe
    }
}

/// Classify the fit/context risk tier from the resolved cap and real residency/GPU signals.
/// Placement risk wins over context pressure; GPU+RAM offload is allowed (slower), while
/// CPU-only execution (loaded or would-be local load without a verified GPU) is blocked.
pub fn context_tier(
    cap: &ContextCap,
    running: Option<&RunningModel>,
    gpu: Option<&GpuSample>,
    verify_gpu: bool,
    cloud: bool,
) -> ContextTier {
    if cloud {
        return context_tier_for(cap);
    }
    if let Some(active) = running {
        return match residency_of(active) {
            Residency::CpuOnly => ContextTier::BlockedCpuOnly,
            Residency::GpuRamOffload { .. } => ContextTier::SpillRam,
            Residency::FullGpu | Residency::Unknown => context_tier_for(cap),
        };
    }
    if verify_gpu && gpu.is_none_or(|sample| !sample.is_usable_gpu()) {
        return ContextTier::BlockedCpuOnly;
    }
    context_tier_for(cap)
}

/// User-facing warnings matching [`context_tier`]. Uses only reported bytes and cap values.
pub fn context_warnings(
    model: &str,
    cap: &ContextCap,
    running: Option<&RunningModel>,
    gpu: Option<&GpuSample>,
    verify_gpu: bool,
    cloud: bool,
) -> Vec<String> {
    let mut warnings = Vec::new();
    if let Some(warning) = context_cap_warning(cap) {
        warnings.push(warning);
    }
    if cloud {
        return warnings;
    }
    if let Some(active) = running {
        match residency_of(active) {
            Residency::CpuOnly => warnings.push(format!(
                "`{model}` is loaded CPU-only; CPU inference is disabled (GPU-only policy)."
            )),
            Residency::GpuRamOffload { offload_bytes } => warnings.push(format!(
                "{model}: GPU+RAM offload (slower) — {:.1} GB in system RAM; GPU+RAM execution \
                 is allowed",
                offload_bytes as f64 / 1_000_000_000.0
            )),
            Residency::FullGpu => {}
            Residency::Unknown => warnings.push(format!(
                "{model}: /api/ps did not report enough residency data to verify GPU execution"
            )),
        }
        return warnings;
    }
    if verify_gpu && gpu.is_none_or(|sample| !sample.is_usable_gpu()) {
        warnings.push(format!(
            "{model}: no verified GPU adapter was detected; local execution is blocked \
             (GPU-only policy)"
        ));
    }
    warnings
}

/// Pure placement decision for one local model request.
///
/// `verify_gpu` is false for remote Ollama endpoints (local hardware cannot describe the
/// remote daemon). `gpu` is only consulted when the model is not already in `/api/ps`.
pub fn evaluate(
    model: &str,
    running: &[RunningModel],
    gpu: Option<&GpuSample>,
    verify_gpu: bool,
) -> Result<PlacementDecision, AppError> {
    if let Some(active) = running.iter().find(|r| same_model(&r.name, model)) {
        return match residency_of(active) {
            Residency::FullGpu => Ok(PlacementDecision {
                placement: Placement::FullGpu,
                warnings: Vec::new(),
            }),
            Residency::GpuRamOffload { offload_bytes } => Ok(PlacementDecision {
                placement: Placement::GpuRamOffload { offload_bytes },
                warnings: vec![format!(
                    "{model}: GPU+RAM offload (slower) — {offload_bytes} of {} model bytes are \
                     in system RAM",
                    active.size_bytes
                )],
            }),
            Residency::CpuOnly => Err(cpu_only_error(model, active)),
            Residency::Unknown => Ok(PlacementDecision {
                placement: Placement::Unknown,
                warnings: vec![format!(
                    "{model}: /api/ps did not report enough residency data to verify GPU execution"
                )],
            }),
        };
    }
    if !verify_gpu {
        return Ok(PlacementDecision {
            placement: Placement::Unloaded {
                gpu_verified: false,
            },
            warnings: Vec::new(),
        });
    }
    match gpu {
        Some(sample) if sample.is_usable_gpu() => Ok(PlacementDecision {
            placement: Placement::Unloaded { gpu_verified: true },
            warnings: Vec::new(),
        }),
        Some(sample) => Err(no_gpu_error(
            model,
            &sample.source,
            "the adapter reports no usable GPU memory",
        )),
        None => Err(no_gpu_error(
            model,
            "unavailable",
            "no verified GPU adapter was detected",
        )),
    }
}

/// Live preflight used by chat and agent turns (both go through `ollama_bridge::run_turn`).
pub async fn preflight(
    state: &AppState,
    request: &ChatRequest,
) -> Result<PlacementDecision, AppError> {
    if request.cloud.is_some() {
        return Ok(PlacementDecision::cloud());
    }
    let running = match state.ollama.list_running_models().await {
        Ok(models) => models,
        Err(e) => {
            // Failing open here avoids masking the real daemon error with a policy block.
            tracing::debug!("placement preflight skipped: /api/ps unavailable ({e})");
            return Ok(PlacementDecision {
                placement: Placement::Unknown,
                warnings: Vec::new(),
            });
        }
    };
    let verify_gpu = state.ollama.ollama_is_loopback();
    let loaded = running.iter().any(|r| same_model(&r.name, &request.model));
    let gpu = if loaded || !verify_gpu {
        None
    } else {
        state.gpu.sample().await
    };
    let decision = evaluate(&request.model, &running, gpu.as_ref(), verify_gpu)?;
    for warning in &decision.warnings {
        tracing::warn!("{warning}");
    }
    if let Placement::GpuRamOffload { offload_bytes } = decision.placement {
        let detail = format!(
            "{:.1} GB offloaded to system RAM; GPU+RAM execution is slower",
            offload_bytes as f64 / 1_000_000_000.0
        );
        state.record_spill(SpillEvent {
            tier: 2,
            model: request.model.clone(),
            at: Utc::now().to_rfc3339(),
            detail,
        });
    }
    Ok(decision)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::gpu::GpuTelemetry;
    use axum::routing::get;
    use axum::{Json, Router};
    use serde_json::{Value, json};
    use std::sync::Arc;

    fn running(name: &str, size_bytes: u64, size_vram_bytes: u64) -> RunningModel {
        RunningModel {
            name: name.into(),
            size_bytes,
            size_vram_bytes,
            context_length: 4096,
            expires_at: String::new(),
            fully_on_gpu: size_bytes > 0 && size_vram_bytes >= size_bytes,
            offload_bytes: size_bytes.saturating_sub(size_vram_bytes),
            fits_vram: size_bytes > 0 && size_vram_bytes >= size_bytes,
        }
    }

    fn gpu(total: u64, used: u64) -> GpuSample {
        GpuSample {
            adapter_name: "Test GPU".into(),
            vendor: "amd".into(),
            vram_total_bytes: total,
            vram_used_bytes: used,
            vram_free_bytes: total.saturating_sub(used),
            shared_memory_bytes: None,
            source: "dxgi".into(),
        }
    }

    #[test]
    fn residency_uses_size_and_size_vram_bytes() {
        assert_eq!(residency_of(&running("a", 100, 100)), Residency::FullGpu);
        assert_eq!(residency_of(&running("a", 100, 120)), Residency::FullGpu);
        assert_eq!(
            residency_of(&running("a", 100, 40)),
            Residency::GpuRamOffload { offload_bytes: 60 }
        );
        assert_eq!(residency_of(&running("a", 100, 0)), Residency::CpuOnly);
        assert_eq!(residency_of(&running("a", 0, 0)), Residency::Unknown);
    }

    #[test]
    fn full_gpu_is_allowed_without_warning() {
        let d = evaluate(
            "slate-chat",
            &[running("slate-chat:latest", 100, 100)],
            None,
            true,
        )
        .unwrap();
        assert_eq!(d.placement, Placement::FullGpu);
        assert!(d.warnings.is_empty());
        assert!(same_model("slate-chat", "slate-chat:latest"));
    }

    #[test]
    fn partial_offload_is_allowed_with_warning() {
        let d = evaluate("slate-chat", &[running("slate-chat", 100, 40)], None, true).unwrap();
        assert_eq!(d.placement, Placement::GpuRamOffload { offload_bytes: 60 });
        assert_eq!(d.warnings.len(), 1);
        assert!(d.warnings[0].contains("GPU+RAM offload (slower)"));
    }

    #[test]
    fn cpu_only_loaded_model_is_blocked_with_actionable_error() {
        let err = evaluate("slate-chat", &[running("slate-chat", 100, 0)], None, true).unwrap_err();
        assert!(matches!(err, AppError::GpuBudget(_)), "{err:?}");
        assert!(err.message().contains("CPU-only"));
        assert!(err.message().contains("ollama stop slate-chat"));
    }

    #[test]
    fn unloaded_model_requires_a_verified_gpu() {
        let ok = evaluate("slate-chat", &[], Some(&gpu(6_000, 1_000)), true).unwrap();
        assert_eq!(ok.placement, Placement::Unloaded { gpu_verified: true });

        let err = evaluate("slate-chat", &[], None, true).unwrap_err();
        assert!(matches!(err, AppError::GpuBudget(_)), "{err:?}");
        assert!(err.message().contains("no verified GPU adapter"));

        let empty = gpu(0, 0);
        assert!(evaluate("slate-chat", &[], Some(&empty), true).is_err());
    }

    #[test]
    fn shared_memory_counts_as_a_usable_gpu() {
        let mut integrated = gpu(0, 0);
        integrated.shared_memory_bytes = Some(8_000);
        integrated.vendor = "intel".into();
        let ok = evaluate("slate-chat", &[], Some(&integrated), true).unwrap();
        assert_eq!(ok.placement, Placement::Unloaded { gpu_verified: true });
    }

    #[test]
    fn remote_daemon_skips_local_gpu_probe() {
        let ok = evaluate("slate-chat", &[], None, false).unwrap();
        assert_eq!(
            ok.placement,
            Placement::Unloaded {
                gpu_verified: false
            }
        );
        // But factual CPU-only residency from /api/ps still blocks.
        assert!(evaluate("slate-chat", &[running("slate-chat", 100, 0)], None, false).is_err());
    }

    #[test]
    fn cloud_targets_are_not_subject_to_local_gpu_policy() {
        let d = PlacementDecision::cloud();
        assert_eq!(d.placement, Placement::Cloud);
        assert!(d.warnings.is_empty());
    }

    fn cap(effective: u32, capped_by: ContextCapReason) -> ContextCap {
        ContextCap {
            requested: 32768,
            model_max: Some(131072),
            provider_max: None,
            fit: None,
            reserved: 2048,
            effective,
            capped_by,
            tight: capped_by != ContextCapReason::None,
        }
    }

    #[test]
    fn context_tiers_cover_safe_tight_spill_and_blocked() {
        let safe_cap = cap(32768, ContextCapReason::None);
        let tight_cap = cap(8192, ContextCapReason::FitCap);
        let full = running("m", 100, 100);
        let offload = running("m", 100, 60);
        let cpu = running("m", 100, 0);
        let gpu_ok = gpu(6_000, 1_000);

        assert_eq!(ContextTier::Safe.as_str(), "safe");
        assert_eq!(ContextTier::Tight.as_str(), "tight");
        assert_eq!(ContextTier::SpillRam.as_str(), "spill_ram");
        assert_eq!(ContextTier::BlockedCpuOnly.as_str(), "blocked_cpu_only");

        assert_eq!(
            context_tier(&safe_cap, Some(&full), Some(&gpu_ok), true, false),
            ContextTier::Safe
        );
        assert_eq!(
            context_tier(&safe_cap, None, Some(&gpu_ok), true, false),
            ContextTier::Safe
        );
        assert_eq!(
            context_tier(&tight_cap, Some(&full), Some(&gpu_ok), true, false),
            ContextTier::Tight
        );
        assert_eq!(
            context_tier(&safe_cap, Some(&offload), Some(&gpu_ok), true, false),
            ContextTier::SpillRam
        );
        assert_eq!(
            context_tier(&safe_cap, Some(&cpu), Some(&gpu_ok), true, false),
            ContextTier::BlockedCpuOnly
        );
        // Would-be local load without a verified GPU is blocked; remote daemons and cloud are not.
        assert_eq!(
            context_tier(&safe_cap, None, None, true, false),
            ContextTier::BlockedCpuOnly
        );
        assert_eq!(
            context_tier(&safe_cap, None, None, false, false),
            ContextTier::Safe
        );
        assert_eq!(
            context_tier(&tight_cap, None, None, true, true),
            ContextTier::Tight
        );

        let spill_warnings =
            context_warnings("m", &safe_cap, Some(&offload), Some(&gpu_ok), true, false);
        assert!(
            spill_warnings
                .iter()
                .any(|w| w.contains("GPU+RAM offload (slower)"))
        );
        let blocked_warnings =
            context_warnings("m", &safe_cap, Some(&cpu), Some(&gpu_ok), true, false);
        assert!(
            blocked_warnings
                .iter()
                .any(|w| w.contains("GPU-only policy"))
        );
        let no_gpu = context_warnings("m", &safe_cap, None, None, true, false);
        assert!(no_gpu.iter().any(|w| w.contains("no verified GPU")));
        let tight_warnings =
            context_warnings("m", &tight_cap, Some(&full), Some(&gpu_ok), true, false);
        assert!(tight_warnings.iter().any(|w| w.contains("VRAM fit")));
    }

    struct Static(Option<GpuSample>);
    impl crate::services::gpu::GpuProvider for Static {
        fn sample(&self) -> Option<GpuSample> {
            self.0.clone()
        }
    }

    async fn run_preflight(
        ps: Value,
        gpu_sample: Option<GpuSample>,
    ) -> (Result<PlacementDecision, AppError>, AppState) {
        let app = Router::new().route("/api/ps", get(move || async move { Json(ps) }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        // Run the preflight against the mock daemon's byte sizes and the injected GPU.
        let settings = crate::models::AppSettings {
            ollama_base_url: format!("http://{addr}"),
            ..crate::models::AppSettings::default()
        };
        let state = AppState::with_settings(&settings).with_gpu(GpuTelemetry::from_providers(
            Some(Arc::new(Static(gpu_sample))),
            None,
        ));
        let req = ChatRequest {
            tab_id: "t".into(),
            conversation_id: "c".into(),
            model: "slate-chat".into(),
            messages: Vec::new(),
            context_length: 8192,
            think: None,
            cloud: None,
            compaction: None,
        };
        let result = preflight(&state, &req).await;
        server.abort();
        (result, state)
    }

    #[tokio::test]
    async fn preflight_reads_ps_and_records_partial_offload_spill() {
        let ps = json!({"models": [{
            "name": "slate-chat",
            "size": 3_100_000_000u64,
            "size_vram": 1_000_000_000u64,
            "context_length": 8192
        }]});
        let (result, state) = run_preflight(ps, Some(gpu(6_000, 100))).await;
        let decision = result.unwrap();
        assert_eq!(
            decision.placement,
            Placement::GpuRamOffload {
                offload_bytes: 2_100_000_000
            }
        );
        let spill = state.last_spill().expect("spill recorded");
        assert_eq!(spill.tier, 2);
        assert_eq!(spill.model, "slate-chat");
    }

    #[tokio::test]
    async fn preflight_blocks_cpu_only_entry_from_ps() {
        let ps = json!({"models": [{
            "name": "slate-chat:latest",
            "size": 3_100_000_000u64,
            "size_vram": 0u64,
            "context_length": 8192
        }]});
        let (result, _) = run_preflight(ps, Some(gpu(6_000, 100))).await;
        let err = result.unwrap_err();
        assert!(matches!(err, AppError::GpuBudget(_)), "{err:?}");
        assert!(err.message().contains("CPU-only"));
    }

    #[tokio::test]
    async fn preflight_blocks_would_be_cpu_only_without_gpu() {
        let ps = json!({"models": []});
        let (result, _) = run_preflight(ps, None).await;
        let err = result.unwrap_err();
        assert!(matches!(err, AppError::GpuBudget(_)), "{err:?}");
    }

    #[tokio::test]
    async fn preflight_allows_unloaded_model_with_gpu() {
        let ps = json!({"models": []});
        let (result, _) = run_preflight(ps, Some(gpu(6_000, 100))).await;
        assert_eq!(
            result.unwrap().placement,
            Placement::Unloaded { gpu_verified: true }
        );
    }

    #[tokio::test]
    async fn bridge_delivers_cpu_only_block_as_gpu_budget_error_chunk() {
        use crate::models::OllamaStreamChunk;
        use crate::services::ollama_bridge::stream_chat_turn;
        use tokio_util::sync::CancellationToken;

        let ps = json!({"models": [{
            "name": "slate-chat",
            "size": 3_100_000_000u64,
            "size_vram": 0u64,
            "context_length": 8192
        }]});
        let app = Router::new().route(
            "/api/ps",
            get(move || {
                let ps = ps.clone();
                async move { Json(ps) }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let settings = crate::models::AppSettings {
            ollama_base_url: format!("http://{addr}"),
            ..crate::models::AppSettings::default()
        };
        let state = AppState::with_settings(&settings).with_gpu(GpuTelemetry::from_providers(
            Some(Arc::new(Static(Some(gpu(6_000, 100))))),
            None,
        ));
        let req = ChatRequest {
            tab_id: "t".into(),
            conversation_id: "c".into(),
            model: "slate-chat".into(),
            messages: Vec::new(),
            context_length: 8192,
            think: None,
            cloud: None,
            compaction: None,
        };
        let mut chunks: Vec<OllamaStreamChunk> = Vec::new();
        let result = stream_chat_turn(&state, &req, &CancellationToken::new(), &mut |c| {
            chunks.push(c);
            Ok(())
        })
        .await;
        server.abort();
        assert!(result.is_ok(), "{result:?}");
        assert!(
            matches!(
                chunks.as_slice(),
                [OllamaStreamChunk::Error(view)] if view.kind == "GpuBudget"
            ),
            "{chunks:?}"
        );
    }
}
