//! Long-lived application state, managed by Tauri (`app.manage(AppState::default())`).
//!
//! Later tasks add fields here (Ollama client, stream registry, sandbox roots, PTYs, ...).
//! Rule (§ Architecture): long-lived state uses `Arc<tokio::sync::RwLock<_>>` or `DashMap`
//! so command handlers never hold a lock across an `.await` on another lock.

use std::ops::Deref;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use dashmap::DashMap;
use tokio_util::sync::CancellationToken;

use crate::models::{AppSettings, ModelCapabilities};
use crate::services::agent::approvals::Approvals;
use crate::services::attachments::AttachmentStore;
use crate::services::http_egress::HttpEgress;
use crate::services::ollama_daemon::{DaemonConfig, OllamaDaemon};
use crate::services::ollama_meta::OllamaMeta;
use crate::services::secrets::Secrets;

/// Shared state for every command handler.
pub struct AppState {
    /// Ollama metadata client; `reconfigure` it when `ollamaBaseUrl`/`allowRemoteOllama` change.
    pub ollama: OllamaMeta,
    /// Local daemon lifecycle (spawn-or-adopt at start, stop only an owned daemon at exit).
    pub daemon: Arc<OllamaDaemon>,
    /// Active cancellable work keyed by an owner id (tab id for chat streams, run id for agent
    /// runs). Used by `abort_stream` (1.3) / `agent_abort` (3.2).
    cancellations: Arc<DashMap<String, (u64, CancellationToken)>>,
    next_generation: AtomicU64,
    /// `/api/show` results per model, so each chat turn does not re-query. Cleared when the
    /// Ollama URL changes or a model is pulled / deleted / re-imported.
    model_caps: DashMap<String, ModelCapabilities>,
    /// Attachment folder, set once persistence is up (`set_attachments`).
    attachments: OnceLock<Arc<AttachmentStore>>,
    /// `settings.keepAlive`, sent with every chat request.
    keep_alive: Mutex<String>,
    /// Pending agent approvals and session allowances (Task 3.1).
    pub approvals: Arc<Approvals>,
    /// Active agent run id per tab (one run per tab).
    agent_runs: DashMap<String, String>,
    /// API keys in the OS keychain (Task 5.3). Inert until first use.
    pub secrets: Secrets,
}

impl Default for AppState {
    fn default() -> Self {
        Self::with_settings(&AppSettings::default())
    }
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
        Self {
            ollama: OllamaMeta::new(egress),
            daemon: Arc::new(OllamaDaemon::new(DaemonConfig::default())),
            cancellations: Arc::default(),
            next_generation: AtomicU64::new(0),
            model_caps: DashMap::new(),
            attachments: OnceLock::new(),
            keep_alive: Mutex::new(settings.keep_alive.clone()),
            approvals: Arc::default(),
            agent_runs: DashMap::new(),
            secrets: Secrets::os(),
        }
    }

    /// Replaces the secret store (tests use an in-memory one; production keeps the OS keychain).
    pub fn with_secrets(mut self, secrets: Secrets) -> Self {
        self.secrets = secrets;
        self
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

    /// Cached capabilities of `model`, fetching `/api/show` on a miss.
    pub async fn model_capabilities(
        &self,
        model: &str,
    ) -> Result<ModelCapabilities, crate::error::AppError> {
        if let Some(c) = self.model_caps.get(model) {
            return Ok(c.clone());
        }
        let caps = self.ollama.show_model(model).await?;
        self.model_caps.insert(model.to_string(), caps.clone());
        Ok(caps)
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

    /// Forget cached `/api/show` results (all models).
    pub fn clear_model_cache(&self) {
        self.model_caps.clear();
    }

    pub fn has_agent_run(&self, tab_id: &str) -> bool {
        self.agent_runs.contains_key(tab_id)
    }

    pub fn register_agent_run(&self, tab_id: &str, run_id: &str) {
        self.agent_runs
            .insert(tab_id.to_string(), run_id.to_string());
    }

    pub fn unregister_agent_run(&self, tab_id: &str, run_id: &str) {
        self.agent_runs.remove_if(tab_id, |_, r| r == run_id);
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
}
