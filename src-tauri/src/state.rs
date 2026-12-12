//! Long-lived application state, managed by Tauri (`app.manage(AppState::default())`).
//!
//! Later tasks add fields here (Ollama client, stream registry, sandbox roots, PTYs, ...).
//! Rule (§ Architecture): long-lived state uses `Arc<tokio::sync::RwLock<_>>` or `DashMap`
//! so command handlers never hold a lock across an `.await` on another lock.

use std::ops::Deref;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use dashmap::DashMap;
use tokio_util::sync::CancellationToken;

/// Shared state for every command handler.
#[derive(Default)]
pub struct AppState {
    /// Active cancellable work keyed by an owner id (tab id for chat streams, run id for agent
    /// runs). Used by `abort_stream` (1.3) / `agent_abort` (3.2).
    cancellations: Arc<DashMap<String, (u64, CancellationToken)>>,
    next_generation: AtomicU64,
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
