//! Long-lived application state, managed by Tauri (`app.manage(AppState::default())`).
//!
//! Later tasks add fields here (Ollama client, stream registry, sandbox roots, PTYs, ...).
//! Rule (§ Architecture): long-lived state uses `Arc<tokio::sync::RwLock<_>>` or `DashMap`
//! so command handlers never hold a lock across an `.await` on another lock.

use std::ops::Deref;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use dashmap::DashMap;
use tokio_util::sync::CancellationToken;

use crate::models::{AppSettings, ModelCapabilities, SpillEvent};
use crate::services::agent::approvals::Approvals;
use crate::services::attachments::AttachmentStore;
use crate::services::gpu::GpuTelemetry;
use crate::services::http_egress::HttpEgress;
use crate::services::ollama_daemon::{DaemonConfig, OllamaDaemon};
use crate::services::ollama_meta::{FitProfile, OllamaMeta, fit_context_from_profile};
use crate::services::placement::same_model;
use crate::services::secrets::Secrets;
use crate::services::voice::VoiceService;

/// Shared state for every command handler.
pub struct AppState {
    /// Ollama metadata client; `reconfigure` it when `ollamaBaseUrl`/`allowRemoteOllama` change.
    pub ollama: OllamaMeta,
    /// Local daemon lifecycle (spawn-or-adopt at start, stop only an owned daemon at exit).
    pub daemon: Arc<OllamaDaemon>,
    /// Cross-vendor GPU telemetry (DXGI/sysfs + optional NVML; cached).
    pub gpu: GpuTelemetry,
    /// Last placement spill (GPU+RAM offload warning) shown in the Session pane.
    last_spill: Mutex<Option<SpillEvent>>,
    /// Active cancellable work keyed by an owner id (tab id for chat streams, run id for agent
    /// runs). Used by `abort_stream` (1.3) / `agent_abort` (3.2).
    cancellations: Arc<DashMap<String, (u64, CancellationToken)>>,
    next_generation: AtomicU64,
    /// `/api/show` results per model, so each chat turn does not re-query. Entries remember the
    /// `/api/tags` digest they were discovered for (when known) so catalog discovery refreshes
    /// only models whose digest changed. Cleared when the Ollama URL changes or a model is
    /// pulled / deleted / re-imported.
    model_caps: DashMap<String, CachedCapabilities>,
    fit_profiles: DashMap<String, FitProfile>,
    /// Attachment folder, set once persistence is up (`set_attachments`).
    attachments: OnceLock<Arc<AttachmentStore>>,
    /// `settings.keepAlive`, sent with every chat request.
    keep_alive: Mutex<String>,
    /// `settings.autoFitContext`: cap effective context to free VRAM when true.
    auto_fit_context: AtomicBool,
    /// `settings.memoryProfile`: low | balanced | keep.
    memory_profile: Mutex<String>,
    /// Pending agent approvals and session allowances (Task 3.1).
    pub approvals: Arc<Approvals>,
    /// Active agent run id per tab (one run per tab).
    agent_runs: DashMap<String, String>,
    /// API keys in the OS keychain (Task 5.3). Inert until first use.
    pub secrets: Secrets,
    /// Live local voice sessions (Session 7): capture/VAD/STT + TTS/playback.
    pub voice: Arc<VoiceService>,
    /// Single-flight launch model warm-up result, awaited across reloads/re-invocations.
    pub warmup: tokio::sync::Mutex<Option<Vec<String>>>,
    /// Serializes local LLM HTTP turns (across tabs, agent runs, router calls and compaction) so
    /// only one generation runs on the local GPU at a time. Voice STT stays outside this gate so
    /// barge-in can still transcribe while a reply is generating; TTS synthesis shares it.
    llm_gate: Arc<tokio::sync::Semaphore>,
}

impl Default for AppState {
    fn default() -> Self {
        Self::with_settings(&AppSettings::default())
    }
}

/// Cached `/api/show` result plus the `/api/tags` digest it belongs to (`None` when discovered
/// outside catalog discovery, e.g. by the chat bridge).
#[derive(Debug, Clone)]
pub struct CachedCapabilities {
    pub digest: Option<String>,
    pub caps: ModelCapabilities,
}

/// A cancellation token plus the generation that identifies this particular `begin` call.
#[derive(Clone, Debug)]
pub struct RunToken {
    generation: u64,
    token: CancellationToken,
}

impl Deref for RunToken {
    type Target = CancellationToken;
    fn deref(&self) -> &CancellationToken {
        &self.token
    }
}

impl AppState {
    /// State for `settings`. An Ollama URL that `HttpEgress` refuses (remote without
    /// `allowRemoteOllama`, malformed) falls back to the default loopback URL so the app still
    /// starts; Settings (Task 1.7) reports the error when the user saves it.
    pub fn with_settings(settings: &AppSettings) -> Self {
        let egress = HttpEgress::from_settings(settings).unwrap_or_else(|e| {
            log::warn!("Ollama URL rejected ({e}); using the default");
            HttpEgress::from_settings(&AppSettings::default())
                .expect("the default Ollama URL is loopback and valid")
        });
        let llm_gate = Arc::new(tokio::sync::Semaphore::new(1));
        Self {
            ollama: OllamaMeta::new(egress),
            daemon: Arc::new(OllamaDaemon::new(DaemonConfig::default())),
            gpu: GpuTelemetry::new(),
            last_spill: Mutex::new(None),
            cancellations: Arc::default(),
            next_generation: AtomicU64::new(0),
            model_caps: DashMap::new(),
            fit_profiles: DashMap::new(),
            attachments: OnceLock::new(),
            keep_alive: Mutex::new(settings.keep_alive.clone()),
            auto_fit_context: AtomicBool::new(settings.auto_fit_context),
            memory_profile: Mutex::new(settings.memory_profile.clone()),
            approvals: Arc::default(),
            agent_runs: DashMap::new(),
            secrets: Secrets::os(),
            voice: Arc::new(VoiceService::with_llm_gate(llm_gate.clone())),
            warmup: tokio::sync::Mutex::new(None),
            llm_gate,
        }
    }

    /// Shared single-permit gate for local LLM turns and TTS synthesis.
    pub fn llm_gate(&self) -> Arc<tokio::sync::Semaphore> {
        self.llm_gate.clone()
    }

    /// Replaces the secret store (tests use an in-memory one; production keeps the OS keychain).
    pub fn with_secrets(mut self, secrets: Secrets) -> Self {
        self.secrets = secrets;
        self
    }

    /// Replaces GPU telemetry (tests inject static providers; production uses OS probes).
    pub fn with_gpu(mut self, gpu: GpuTelemetry) -> Self {
        self.gpu = gpu;
        self
    }

    /// Records the latest placement spill; identical consecutive events are deduplicated so
    /// the 2 s telemetry poll does not flood the Session pane.
    pub fn record_spill(&self, event: SpillEvent) {
        let mut slot = self.last_spill.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(prev) = slot.as_ref()
            && prev.model == event.model
            && prev.tier == event.tier
            && prev.detail == event.detail
        {
            return;
        }
        *slot = Some(event);
    }

    pub fn last_spill(&self) -> Option<SpillEvent> {
        self.last_spill
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    /// Registers a fresh token for `key`, cancelling any previous one with the same key.
    pub fn begin(&self, key: impl Into<String>) -> RunToken {
        let token = CancellationToken::new();
        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed);
        if let Some((_, previous)) = self
            .cancellations
            .insert(key.into(), (generation, token.clone()))
        {
            previous.cancel();
        }
        RunToken { generation, token }
    }

    /// Removes `key` when the work owning `run` ends, unless a newer `begin` replaced it.
    pub fn finish(&self, key: &str, run: &RunToken) {
        self.cancellations
            .remove_if(key, |_, (generation, _)| *generation == run.generation);
    }

    /// Cancels and removes the token for `key`. Returns whether one existed.
    pub fn cancel(&self, key: &str) -> bool {
        match self.cancellations.remove(key) {
            Some((_, (_, token))) => {
                token.cancel();
                true
            }
            None => false,
        }
    }

    /// Cached capabilities for `model` when the cached entry matches `digest` (or any entry when
    /// `digest` is `None`).
    pub fn cached_model_capabilities(
        &self,
        model: &str,
        digest: Option<&str>,
    ) -> Option<ModelCapabilities> {
        let entry = self.model_caps.get(model)?;
        match (digest, entry.digest.as_deref()) {
            (Some(want), Some(have)) if want == have => Some(entry.caps.clone()),
            (Some(_), _) => None,
            (None, _) => Some(entry.caps.clone()),
        }
    }

    /// Stores a `/api/show` result together with the digest it was fetched for. Any previous
    /// fit profile is cleared so it cannot be paired with different model metadata.
    pub fn cache_model_capabilities(
        &self,
        model: &str,
        digest: Option<&str>,
        caps: ModelCapabilities,
    ) {
        self.model_caps.insert(
            model.to_string(),
            CachedCapabilities {
                digest: digest.map(str::to_string),
                caps,
            },
        );
        self.fit_profiles.remove(model);
    }

    /// Number of cached model metadata entries (diagnostics/tests).
    pub fn model_cache_len(&self) -> usize {
        self.model_caps.len()
    }

    /// VRAM budget usable by `model`: free VRAM from the local GPU probe, plus this model's
    /// resident VRAM when `/api/ps` reports it as loaded (so weights/KV are not double-counted
    /// on the next turn). Remote Ollama endpoints have no local VRAM budget.
    async fn fit_budget_vram(&self, model: &str) -> Option<u64> {
        if !self.ollama.ollama_is_loopback() {
            return None;
        }
        let sample = self.gpu.sample().await?;
        let mut budget = sample.vram_free_bytes;
        if let Ok(running) = self.ollama.list_running_models().await
            && let Some(active) = running.iter().find(|r| same_model(&r.name, model))
        {
            budget = budget.saturating_add(active.size_vram_bytes);
        }
        Some(budget)
    }

    /// Cached capabilities of `model`, fetching `/api/show` on a miss. Refreshes `fit_context`
    /// from the current local GPU VRAM budget when the cached KV/size profile is known.
    pub async fn model_capabilities(
        &self,
        model: &str,
    ) -> Result<ModelCapabilities, crate::error::AppError> {
        self.model_capabilities_with_digest(model, None).await
    }

    /// [`Self::model_capabilities`] for a catalog entry discovered for `digest` (so unchanged
    /// models reuse the cache while changed digests refresh caps and fit metadata together).
    pub async fn model_capabilities_with_digest(
        &self,
        model: &str,
        digest: Option<&str>,
    ) -> Result<ModelCapabilities, crate::error::AppError> {
        if let Some(mut caps) = self.cached_model_capabilities(model, digest) {
            if let Some(profile) = self.fit_profiles.get(model).map(|e| *e.value()) {
                let budget = self.fit_budget_vram(model).await;
                caps.fit_context =
                    fit_context_from_profile(&profile, budget, caps.max_context_length);
            } else if !self.ollama.ollama_is_loopback() {
                caps.fit_context = None;
            }
            return Ok(caps);
        }
        let budget = self.fit_budget_vram(model).await;
        let (caps, profile) = self.ollama.show_model_with_profile(model, budget).await?;
        self.cache_model_capabilities(model, digest, caps.clone());
        if let Some(profile) = profile {
            self.fit_profiles.insert(model.to_string(), profile);
        }
        Ok(caps)
    }

    /// Whether a chat stream or agent run is currently active (model pulls are not turns).
    pub fn has_active_turns(&self) -> bool {
        self.cancellations
            .iter()
            .any(|entry| !entry.key().starts_with("pull:") && !entry.value().1.is_cancelled())
    }

    /// Installs the attachment store (once, at startup).
    pub fn set_attachments(&self, store: Arc<AttachmentStore>) {
        let _ = self.attachments.set(store);
    }

    /// The attachment store, if persistence has started.
    pub fn attachments(&self) -> Option<Arc<AttachmentStore>> {
        self.attachments.get().cloned()
    }

    pub fn set_keep_alive(&self, value: &str) {
        if let Ok(mut k) = self.keep_alive.lock() {
            *k = value.to_string();
        }
    }

    pub fn keep_alive(&self) -> String {
        self.keep_alive
            .lock()
            .map(|k| k.clone())
            .unwrap_or_default()
    }

    pub fn set_auto_fit_context(&self, value: bool) {
        self.auto_fit_context.store(value, Ordering::Relaxed);
    }

    pub fn auto_fit_context(&self) -> bool {
        self.auto_fit_context.load(Ordering::Relaxed)
    }

    pub fn set_memory_profile(&self, value: &str) {
        if let Ok(mut p) = self.memory_profile.lock() {
            *p = value.to_string();
        }
    }

    pub fn memory_profile(&self) -> String {
        self.memory_profile
            .lock()
            .map(|p| p.clone())
            .unwrap_or_else(|_| "balanced".into())
    }

    /// Low and Balanced release idle voice engines before a local chat turn; Keep loaded leaves them cached.
    pub fn voice_evict_when_idle(&self) -> bool {
        self.memory_profile() != "keep"
    }

    /// Forget cached `/api/show` results (all models).
    pub fn clear_model_cache(&self) {
        self.model_caps.clear();
        self.fit_profiles.clear();
    }

    pub fn has_agent_run(&self, tab_id: &str) -> bool {
        self.agent_runs.contains_key(tab_id)
    }

    pub fn register_agent_run(&self, tab_id: &str, run_id: &str) {
        self.agent_runs
            .insert(tab_id.to_string(), run_id.to_string());
    }

    /// Atomically claims the tab's single agent slot. Returns false when a run is already
    /// registered, avoiding the check-then-insert race between concurrent `agent_run` calls.
    pub fn try_register_agent_run(&self, tab_id: &str, run_id: &str) -> bool {
        use dashmap::mapref::entry::Entry;
        match self.agent_runs.entry(tab_id.to_string()) {
            Entry::Occupied(_) => false,
            Entry::Vacant(slot) => {
                slot.insert(run_id.to_string());
                true
            }
        }
    }

    pub fn unregister_agent_run(&self, tab_id: &str, run_id: &str) {
        self.agent_runs.remove_if(tab_id, |_, r| r == run_id);
    }

    /// Aborts any agent run bound to `tab_id` (used when the tab is closed). Returns false
    /// when the tab had no active agent run.
    pub fn abort_agent_run_for_tab(&self, tab_id: &str) -> bool {
        if let Some((_, run_id)) = self.agent_runs.remove(tab_id) {
            return self.abort_agent_run(&run_id);
        }
        false
    }

    /// Aborts an agent run: cancels its stream/approval token and immediately frees the tab's
    /// agent slot so a new message sent after Stop is not rejected with `Busy` while the old
    /// run finishes winding down. Idempotent; the old run's cleanup cannot remove a newer run.
    pub fn abort_agent_run(&self, run_id: &str) -> bool {
        let cancelled = self.cancel(run_id);
        self.agent_runs.retain(|_, r| r != run_id);
        cancelled
    }

    /// Whether work is registered under `key`.
    pub fn is_active(&self, key: &str) -> bool {
        self.cancellations.contains_key(key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn begin_replaces_and_cancels_previous() {
        let state = AppState::default();
        let first = state.begin("tab-1");
        let second = state.begin("tab-1");
        assert!(first.is_cancelled());
        assert!(!second.is_cancelled());
        assert!(state.cancel("tab-1"));
        assert!(second.is_cancelled());
        assert!(!state.cancel("tab-1"));
    }

    #[test]
    fn finish_only_removes_its_own_generation() {
        let state = AppState::default();
        let first = state.begin("tab-1");
        let second = state.begin("tab-1");
        state.finish("tab-1", &first);
        assert!(
            state.is_active("tab-1"),
            "a stale finish must not drop the newer run"
        );
        state.finish("tab-1", &second);
        assert!(!state.is_active("tab-1"));
        assert!(!second.is_cancelled());
    }

    #[test]
    fn aborting_agent_run_frees_tab_slot_without_removing_a_newer_run() {
        let state = AppState::default();
        let token = state.begin("run-1");
        state.register_agent_run("tab-1", "run-1");
        assert!(state.has_agent_run("tab-1"));
        assert!(state.abort_agent_run("run-1"));
        assert!(token.is_cancelled());
        assert!(!state.has_agent_run("tab-1"), "Stop frees the tab at once");

        let next = state.begin("run-2");
        state.register_agent_run("tab-1", "run-2");
        // The old run's cleanup is still safe after a new run started.
        state.unregister_agent_run("tab-1", "run-1");
        assert!(state.has_agent_run("tab-1"));
        assert!(!next.is_cancelled());
        assert!(!state.abort_agent_run("unknown"));
    }

    #[test]
    fn llm_gate_serializes_local_inference() {
        let state = AppState::default();
        let gate = state.llm_gate();
        let first = gate.clone().try_acquire_owned().expect("first permit");
        assert!(
            gate.clone().try_acquire_owned().is_err(),
            "only one local turn may run"
        );
        drop(first);
        assert!(
            gate.clone().try_acquire_owned().is_ok(),
            "permit releases after the turn"
        );
    }

    #[test]
    fn memory_profile_controls_idle_voice_eviction() {
        let state = AppState::default();
        assert_eq!(state.memory_profile(), "balanced");
        assert!(state.voice_evict_when_idle());
        state.set_memory_profile("low");
        assert!(state.voice_evict_when_idle());
        state.set_memory_profile("keep");
        assert!(!state.voice_evict_when_idle());
        // Unknown values fall back rather than disabling eviction.
        state.set_memory_profile("bogus");
        assert!(state.voice_evict_when_idle());
    }
}
