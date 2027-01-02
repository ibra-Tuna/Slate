//! Shared ONNX Runtime environment + DirectML session helpers for the local voice engines.
//!
//! On Windows Slate compiles `ort` with the DirectML execution provider only (no CUDA 13
//! prebuilt, which has no Pascal kernels). Both `parakeet-rs` and `chatterbox-rs` share one
//! process-wide ORT environment; ONNX Runtime only allows one per process. DirectML registration
//! failures are typed errors; ORT may still place a few control/pre-post nodes on its default
//! CPU EP. Linux/macOS builds compile without DirectML and voice stays gated with a typed error.

use chatterbox_rs::ort::environment::Environment;
#[cfg(windows)]
use chatterbox_rs::ort::ep::DirectML;
#[cfg(windows)]
use chatterbox_rs::ort::session::Session;
#[cfg(windows)]
use chatterbox_rs::ort::session::builder::GraphOptimizationLevel;
use chatterbox_rs::ort::session::builder::SessionBuilder;

use crate::error::AppError;

/// The single shared ONNX Runtime environment (created lazily by `chatterbox-rs` and reused by
/// `parakeet-rs`).
pub(crate) fn environment() -> Result<Environment, AppError> {
    chatterbox_rs::default_environment()
        .map_err(|e| AppError::Config(format!("ONNX Runtime (DirectML) is unavailable: {e}")))
}

/// Session builder requiring the DirectML GPU execution provider. Registration failures are a
/// typed error (`error_on_failure`) instead of a silent fallback. ORT may still place a few
/// shape/control or unsupported nodes on its default CPU EP; Slate registers no explicit CPU
/// execution provider for TTS and keeps all model weights/inference on DirectML.
#[cfg(windows)]
pub(crate) fn dml_session_builder(env: &Environment) -> Result<SessionBuilder, AppError> {
    let builder = Session::builder(env)
        .map_err(|e| AppError::Config(format!("could not create a DirectML ONNX session: {e}")))?;
    // Full graph optimization (Level3) fuses layers/ops for the DirectML speech graphs and
    // measurably reduces per-chunk decoder latency; cold load remains dominated by reading and
    // compiling the large graphs on first use (hidden by boot/session warm-up).
    builder
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| AppError::Config(format!("could not configure ONNX graph optimization: {e}")))?
        .with_execution_providers([DirectML::default()
            .with_device_id(0)
            .build()
            .error_on_failure()])
        .map_err(|e| AppError::Config(format!("DirectML execution provider failed: {e}")))
}

#[cfg(not(windows))]
pub(crate) fn dml_session_builder(_env: &Environment) -> Result<SessionBuilder, AppError> {
    Err(AppError::Config(
        "local ONNX voice requires the DirectML execution provider, which is only available in the Windows build".into(),
    ))
}

/// Human-readable label for telemetry/description strings.
#[cfg(windows)]
pub(crate) const ACCELERATION_LABEL: &str = "directml";
#[cfg(not(windows))]
pub(crate) const ACCELERATION_LABEL: &str = "unavailable";
