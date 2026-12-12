//! Long-lived application state, managed by Tauri (`app.manage(AppState::default())`).
//!
//! Later tasks add fields here (Ollama client, stream registry, sandbox roots, PTYs, …).
//! Rule (§ Architecture): long-lived state uses `Arc<tokio::sync::RwLock<_>>` or `DashMap`
//! so command handlers never hold a lock across an `.await` on another lock.

use std::sync::Arc;

use dashmap::DashMap;
use tokio_util::sync::CancellationToken;

/// Shared state for every command handler.
#[derive(Default)]
pub struct AppState {
    /// Active cancellable work keyed by an owner id (tab id for chat streams, run id for agent
    /// runs). Task 1.3 / 3.2 use it for `abort_stream` / `agent_abort`.
    pub cancellations: Arc<DashMap<String, CancellationToken>>,
}

impl AppState {
    /// Registers a fresh token for `key`, cancelling any previous one with the same key.
    pub fn begin(&self, key: impl Into<String>) -> CancellationToken {
        let token = CancellationToken::new();
        if let Some(previous) = self.cancellations.insert(key.into(), token.clone()) {
            previous.cancel();
        }
        token
    }

    /// Cancels and removes the token for `key`. Returns whether one existed.
    pub fn cancel(&self, key: &str) -> bool {
        match self.cancellations.remove(key) {
            Some((_, token)) => {
                token.cancel();
                true
            }
            None => false,
        }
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
}
