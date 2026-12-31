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
use crate::models::{AlwaysApproval, ApprovalDecision, ToolCategory};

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
    /// A missing or corrupt file starts empty (it is only a convenience allow-list). Saved
    /// `open_app` entries that point inside the user's home folder (or carry arguments) are
    /// ignored so an older build cannot keep a changeable program pre-approved (SEC-21).
    pub fn load_store(&self, path: &Path) {
        if let Ok(mut slot) = self.store_path.lock() {
            *slot = Some(path.to_path_buf());
        }
        if let Ok(text) = fs::read_to_string(path)
            && let Ok(rows) = serde_json::from_str::<Vec<(String, String)>>(&text)
            && let Ok(mut s) = self.always.lock()
        {
            let mut dropped = false;
            for row in rows {
                if always_entry_still_allowed(&row.0, &row.1) {
                    s.insert(row);
                } else {
                    dropped = true;
                }
            }
            drop(s);
            if dropped && let Ok(s) = self.always.lock() {
                self.persist_always(&s);
            }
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

    /// Every persisted "Always" permission, sorted by tool then target (CODE-107).
    pub fn list_always(&self) -> Vec<AlwaysApproval> {
        let mut out: Vec<AlwaysApproval> = self
            .always
            .lock()
            .map(|s| {
                s.iter()
                    .map(|(tool, target)| AlwaysApproval {
                        tool: tool.clone(),
                        target: target.clone(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        out.sort_by(|a, b| a.tool.cmp(&b.tool).then_with(|| a.target.cmp(&b.target)));
        out
    }

    /// Removes one persisted "Always" permission. Returns whether it existed (CODE-107).
    pub fn remove_always(&self, tool: &str, target: &str) -> bool {
        if let Ok(mut s) = self.always.lock() {
            let existed = s.remove(&(tool.to_string(), target.to_string()));
            if existed {
                self.persist_always(&s);
            }
            return existed;
        }
        false
    }

    /// Removes every persisted "Always" permission; returns how many were removed (CODE-107).
    pub fn clear_always(&self) -> usize {
        if let Ok(mut s) = self.always.lock() {
            let n = s.len();
            s.clear();
            if n > 0 {
                self.persist_always(&s);
            }
            return n;
        }
        0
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

/// SEC-21: an `open_app` Always entry is only kept when it is a single executable outside the
/// user's home folder. It is still re-checked against the open workspace at use time.
fn always_entry_still_allowed(tool: &str, target: &str) -> bool {
    if tool != "open_app" {
        return true;
    }
    let Ok(argv) = serde_json::from_str::<Vec<String>>(target) else {
        return false;
    };
    if argv.len() != 1 {
        return false;
    }
    let exe = argv[0]
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase();
    let home = if cfg!(windows) {
        std::env::var_os("USERPROFILE")
    } else {
        std::env::var_os("HOME")
    };
    match home {
        Some(h) if !h.is_empty() => {
            let hn = h
                .to_string_lossy()
                .replace('\\', "/")
                .trim_end_matches('/')
                .to_ascii_lowercase();
            !(exe == hn || exe.starts_with(&format!("{hn}/")))
        }
        _ => true,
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
    fn always_permissions_can_be_listed_removed_and_cleared() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("approvals.json");
        let a = Approvals::default();
        a.load_store(&path);
        a.allow_always("open_path", r"C:\Users\Test\Documents\a.pdf");
        a.allow_always("create_folder", r"C:\Users\Test\Project\new");
        assert_eq!(a.list_always().len(), 2);
        assert_eq!(a.list_always()[0].tool, "create_folder");
        assert!(a.remove_always("create_folder", r"C:\Users\Test\Project\new"));
        assert!(!a.remove_always("create_folder", r"C:\Users\Test\Project\new"));
        assert_eq!(a.list_always().len(), 1);
        assert_eq!(a.clear_always(), 1);
        assert!(a.list_always().is_empty());
        let b = Approvals::default();
        b.load_store(&path);
        assert!(b.list_always().is_empty(), "removal persists");
    }

    #[test]
    fn load_ignores_open_app_entries_inside_home_and_with_args() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("approvals.json");
        let home = if cfg!(windows) {
            std::env::var("USERPROFILE").unwrap_or_default()
        } else {
            std::env::var("HOME").unwrap_or_default()
        };
        let mut rows = vec![
            (
                "open_app".to_string(),
                serde_json::to_string(&vec![r"C:\Windows\notepad.exe"]).unwrap(),
            ),
            (
                "open_app".to_string(),
                serde_json::to_string(&vec![r"C:\Windows\cmd.exe".to_string(), "/c".to_string()])
                    .unwrap(),
            ),
        ];
        if !home.is_empty() {
            rows.push((
                "open_app".to_string(),
                serde_json::to_string(&vec![format!("{home}/evil.exe")]).unwrap(),
            ));
        }
        fs::write(&path, serde_json::to_vec(&rows).unwrap()).unwrap();
        let a = Approvals::default();
        a.load_store(&path);
        let list = a.list_always();
        assert!(
            list.iter()
                .all(|e| e.tool != "open_app" || e.target == r#"["C:\\Windows\\notepad.exe"]"#),
            "{list:?}"
        );
        assert_eq!(list.len(), 1, "{list:?}");
        let persisted: Vec<(String, String)> =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(persisted.len(), 1);
        assert_eq!(persisted[0].1, list[0].target);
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
