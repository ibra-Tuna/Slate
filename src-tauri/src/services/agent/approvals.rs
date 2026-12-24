//! Pending approvals (Task 3.1). The authoritative record lives here, in Rust: each pending
//! call is a one-shot sender keyed by `(runId, callId)`. The webview only holds a view model and
//! can resolve a call it was shown, never invent one. Unknown ids and ids of another run are
//! `PermissionDenied`.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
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
    /// `(tab id, tool name, category, normalized action+target)` for System tools so one
    /// approval never covers a different app/argv/path.
    session_target: Mutex<HashSet<(String, String, ToolCategory, String)>>,
    /// `(tool name, normalized target + args)` the user allowed persistently for safe OS actions.
    always: Mutex<HashSet<(String, String)>>,
    /// Optional JSON file under app data for persistent "Always" decisions.
    store_path: Mutex<Option<PathBuf>>,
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

    pub fn allow_session_target(
        &self,
        tab_id: &str,
        tool: &str,
        category: ToolCategory,
        target: &str,
    ) {
        if let Ok(mut s) = self.session_target.lock() {
            s.insert((
                tab_id.to_string(),
                tool.to_string(),
                category,
                target.to_string(),
            ));
        }
    }

    pub fn is_session_allowed_target(
        &self,
        tab_id: &str,
        tool: &str,
        category: ToolCategory,
        target: &str,
    ) -> bool {
        self.session_target
            .lock()
            .map(|s| {
                s.contains(&(
                    tab_id.to_string(),
                    tool.to_string(),
                    category,
                    target.to_string(),
                ))
            })
            .unwrap_or(false)
    }

    /// Loads persistent "Always" decisions from `path` and saves future decisions there.
    /// A missing or corrupt file starts empty (it is only a convenience allow-list).
    pub fn load_store(&self, path: &Path) {
        if let Ok(text) = fs::read_to_string(path)
            && let Ok(rows) = serde_json::from_str::<Vec<(String, String)>>(&text)
            && let Ok(mut s) = self.always.lock()
        {
            for row in rows {
                s.insert(row);
            }
        }
        if let Ok(mut slot) = self.store_path.lock() {
            *slot = Some(path.to_path_buf());
        }
    }

    fn persist_always(&self, rows: &HashSet<(String, String)>) {
        let Ok(path) = self.store_path.lock().map(|g| g.clone()) else {
            return;
        };
        let Some(path) = path else { return };
        let mut list: Vec<(String, String)> = rows.iter().cloned().collect();
        list.sort();
        if let Ok(bytes) = serde_json::to_vec_pretty(&list) {
            if let Some(parent) = path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = crate::services::persistence::write_atomic(&path, &bytes);
        }
    }

    pub fn allow_always(&self, tool: &str, target: &str) {
        if let Ok(mut s) = self.always.lock() {
            s.insert((tool.to_string(), target.to_string()));
            self.persist_always(&s);
        }
    }

    pub fn is_always_allowed(&self, tool: &str, target: &str) -> bool {
        self.always
            .lock()
            .map(|s| s.contains(&(tool.to_string(), target.to_string())))
            .unwrap_or(false)
    }

    /// Forgets session allowances of a tab (tab closed).
    pub fn clear_tab(&self, tab_id: &str) {
        if let Ok(mut s) = self.session.lock() {
            s.retain(|(t, _, _)| t != tab_id);
        }
        if let Ok(mut s) = self.session_target.lock() {
            s.retain(|(t, _, _, _)| t != tab_id);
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
    fn always_allow_is_exact_tool_and_target() {
        let a = Approvals::default();
        a.allow_always("open_path", r"c:\users\test\docs");
        assert!(a.is_always_allowed("open_path", r"c:\users\test\docs"));
        assert!(!a.is_always_allowed("open_path", r"C:\Users\Test\Other"));
        assert!(!a.is_always_allowed("create_folder", r"c:\users\test\docs"));
    }

    #[test]
    fn always_allow_persists_and_reloads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("approvals.json");
        let a = Approvals::default();
        a.load_store(&path);
        let no_args = serde_json::to_string(&vec![r"c:\windows\notepad.exe"]).unwrap();
        let with_args =
            serde_json::to_string(&vec![r"c:\windows\notepad.exe", "-Command", "hi"]).unwrap();
        a.allow_always("open_app", &no_args);
        let b = Approvals::default();
        b.load_store(&path);
        assert!(b.is_always_allowed("open_app", &no_args));
        assert!(!b.is_always_allowed("open_app", &with_args));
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

    #[test]
    fn system_session_allow_is_scoped_to_exact_target() {
        let a = Approvals::default();
        a.allow_session_target("t", "open_app", ToolCategory::System, r#"["notepad.exe"]"#);
        assert!(a.is_session_allowed_target(
            "t",
            "open_app",
            ToolCategory::System,
            r#"["notepad.exe"]"#
        ));
        assert!(!a.is_session_allowed_target(
            "t",
            "open_app",
            ToolCategory::System,
            r#"["cmd.exe","/c","dir"]"#
        ));
        assert!(!a.is_session_allowed("t", "open_app", ToolCategory::System));
        a.clear_tab("t");
        assert!(!a.is_session_allowed_target(
            "t",
            "open_app",
            ToolCategory::System,
            r#"["notepad.exe"]"#
        ));
    }
}
