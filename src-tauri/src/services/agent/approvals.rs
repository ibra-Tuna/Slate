//! Pending approvals (Task 3.1). The authoritative record lives here, in Rust: each pending
//! call is a one-shot sender keyed by `(runId, callId)`. The webview only holds a view model and
//! can resolve a call it was shown, never invent one. Unknown ids and ids of another run are
//! `PermissionDenied`.

use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

use dashmap::DashMap;
use tokio::sync::oneshot;

use crate::error::AppError;
use crate::models::{ApprovalDecision, ToolCategory};

/// How long a pending approval waits before it counts as denied.
pub const APPROVAL_TIMEOUT: Duration = Duration::from_secs(10 * 60);

#[derive(Default)]
pub struct Approvals {
    pending: DashMap<(String, String), oneshot::Sender<ApprovalDecision>>,
    /// `(tab id, tool name, category)` the user allowed for the rest of the session.
    session: Mutex<HashSet<(String, String, ToolCategory)>>,
}

impl std::fmt::Debug for Approvals {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Approvals")
            .field("pending", &self.pending.len())
            .finish()
    }
}

impl Approvals {
    /// Registers a pending approval. Register **before** emitting `ApprovalRequired`.
    pub fn register(&self, run_id: &str, call_id: &str) -> oneshot::Receiver<ApprovalDecision> {
        let (tx, rx) = oneshot::channel();
        self.pending
            .insert((run_id.to_string(), call_id.to_string()), tx);
        rx
    }

    /// Resolves a pending call exactly once.
    pub fn resolve(
        &self,
        run_id: &str,
        call_id: &str,
        decision: ApprovalDecision,
    ) -> Result<(), AppError> {
        match self
            .pending
            .remove(&(run_id.to_string(), call_id.to_string()))
        {
            Some((_, tx)) => {
                // A closed receiver means the run already ended; nothing to deliver.
                let _ = tx.send(decision);
                Ok(())
            }
            None => Err(AppError::PermissionDenied(
                "no pending approval for this call".into(),
            )),
        }
    }

    /// Drops one pending call (timeout / cancellation).
    pub fn forget(&self, run_id: &str, call_id: &str) {
        self.pending
            .remove(&(run_id.to_string(), call_id.to_string()));
    }

    /// Drops every pending call of a run.
    pub fn clear_run(&self, run_id: &str) {
        self.pending.retain(|(r, _), _| r != run_id);
    }

    pub fn pending_count(&self) -> usize {
        self.pending.len()
    }

    pub fn allow_session(&self, tab_id: &str, tool: &str, category: ToolCategory) {
        if let Ok(mut s) = self.session.lock() {
            s.insert((tab_id.to_string(), tool.to_string(), category));
        }
    }

    pub fn is_session_allowed(&self, tab_id: &str, tool: &str, category: ToolCategory) -> bool {
        self.session
            .lock()
            .map(|s| s.contains(&(tab_id.to_string(), tool.to_string(), category)))
            .unwrap_or(false)
    }

    /// Forgets session allowances of a tab (tab closed).
    pub fn clear_tab(&self, tab_id: &str) {
        if let Ok(mut s) = self.session.lock() {
            s.retain(|(t, _, _)| t != tab_id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn resolves_once_and_rejects_unknown_or_foreign() {
        let a = Approvals::default();
        let rx = a.register("r1", "c1");
        assert!(a.resolve("r2", "c1", ApprovalDecision::AllowOnce).is_err());
        assert!(
            a.resolve("r1", "nope", ApprovalDecision::AllowOnce)
                .is_err()
        );
        a.resolve("r1", "c1", ApprovalDecision::Deny).unwrap();
        assert_eq!(rx.await.unwrap(), ApprovalDecision::Deny);
        assert!(a.resolve("r1", "c1", ApprovalDecision::AllowOnce).is_err());
    }

    #[test]
    fn session_allow_is_per_tab_and_tool() {
        let a = Approvals::default();
        a.allow_session("t", "write_file", ToolCategory::Edit);
        assert!(a.is_session_allowed("t", "write_file", ToolCategory::Edit));
        assert!(!a.is_session_allowed("t", "edit_file", ToolCategory::Edit));
        assert!(!a.is_session_allowed("u", "write_file", ToolCategory::Edit));
        a.clear_tab("t");
        assert!(!a.is_session_allowed("t", "write_file", ToolCategory::Edit));
    }
}
