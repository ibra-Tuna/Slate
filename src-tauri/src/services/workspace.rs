//! Workspace state owned by Rust (Task 1.1): settings, project tabs and drafts.
//!
//! Rust is the authority for each tab's `workspaceRoot` (Phase 2 sandboxes every file
//! operation under it). The webview may create root-less tabs and change UI fields through
//! `save_workspace`, but a root only comes from `open_workspace_tab` (a canonical, existing
//! directory). `save_workspace` never removes a rooted tab: closing one is `close_tab`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use crate::error::AppError;
use crate::models::{AppSettings, ProjectTabState, RightDrawerTab, WorkspaceSnapshot};
use crate::services::migrations::{FileKind, current_version};
use crate::services::persistence::{Persistence, validate_id};

pub struct WorkspaceStore {
    persistence: Arc<Persistence>,
    settings: RwLock<AppSettings>,
    tabs: RwLock<Vec<ProjectTabState>>,
    /// Signalled after every `save_workspace` (flush-on-close waits for it).
    saved: tokio::sync::Notify,
}

impl std::fmt::Debug for WorkspaceStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WorkspaceStore")
            .field("persistence", &self.persistence)
            .finish_non_exhaustive()
    }
}

impl WorkspaceStore {
    /// Loads settings and tabs from disk (migrating / quarantining as needed).
    pub fn load(persistence: Arc<Persistence>) -> Self {
        let settings = persistence.load_settings();
        let tabs = sanitize_loaded_tabs(persistence.load_tabs().tabs);
        Self {
            persistence,
            settings: RwLock::new(settings),
            tabs: RwLock::new(tabs),
            saved: tokio::sync::Notify::new(),
        }
    }

    /// Wakes whoever waits in [`Self::saved_signal`] (the close-window flush).
    pub fn notify_saved(&self) {
        self.saved.notify_waiters();
    }

    pub fn saved_signal(&self) -> &tokio::sync::Notify {
        &self.saved
    }

    pub fn persistence(&self) -> &Arc<Persistence> {
        &self.persistence
    }

    pub fn settings(&self) -> AppSettings {
        self.settings
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    pub fn tabs(&self) -> Vec<ProjectTabState> {
        self.tabs.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    /// The canonical workspace root of `tab_id` (`None` for unknown or root-less tabs).
    pub fn tab_root(&self, tab_id: &str) -> Option<PathBuf> {
        self.tabs
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .find(|t| t.id == tab_id && !t.workspace_root.is_empty())
            .map(|t| PathBuf::from(&t.workspace_root))
    }

    /// Everything the webview needs at start. Drains queued notices.
    pub fn snapshot(&self) -> WorkspaceSnapshot {
        WorkspaceSnapshot {
            schema_version: current_version(FileKind::Tabs),
            tabs: self.tabs(),
            settings: self.settings(),
            drafts: self.persistence.load_drafts(),
            conversations: self.persistence.list_conversations(None),
            notices: self.persistence.take_notices(),
        }
    }

    /// Persists tabs (UI fields only for rooted tabs) and drafts. `snapshot.settings` and
    /// `snapshot.conversations` are ignored: use `update_settings` / `conversation_save`.
    pub fn save(&self, snapshot: &WorkspaceSnapshot) -> Result<(), AppError> {
        let merged = {
            let current = self.tabs.read().unwrap_or_else(|p| p.into_inner());
            merge_tabs(&current, &snapshot.tabs)?
        };
        self.persistence.save_tabs(&merged)?;
        self.persistence.save_drafts(&snapshot.drafts)?;
        *self.tabs.write().unwrap_or_else(|p| p.into_inner()) = merged;
        Ok(())
    }

    /// Persists `settings` (schemaVersion is stamped to the current version).
    pub fn update_settings(&self, settings: &AppSettings) -> Result<AppSettings, AppError> {
        let mut s = settings.clone();
        s.schema_version = current_version(FileKind::Settings);
        validate_settings(&s)?;
        self.persistence.save_settings(&s)?;
        *self.settings.write().unwrap_or_else(|p| p.into_inner()) = s.clone();
        Ok(s)
    }

    /// Opens `path` as a new project tab (or returns the tab already rooted there).
    pub fn open_tab(&self, path: &str) -> Result<ProjectTabState, AppError> {
        let root = canonical_workspace_root(Path::new(path))?;
        self.refuse_app_dirs(&root)?;
        let root_str = root.to_string_lossy().into_owned();
        let mut tabs = self.tabs.write().unwrap_or_else(|p| p.into_inner());
        if let Some(existing) = tabs.iter().find(|t| t.workspace_root == root_str) {
            return Ok(existing.clone());
        }
        let tab = ProjectTabState {
            id: uuid::Uuid::new_v4().to_string(),
            title: root
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| root_str.clone()),
            workspace_root: root_str,
            is_worktree: false,
            worktree_branch: None,
            active_conversation_id: None,
            open_file_path: None,
            right_drawer_tab: RightDrawerTab::Changes,
            bottom_terminal_open: false,
        };
        let mut next = tabs.clone();
        next.push(tab.clone());
        self.persistence.save_tabs(&next)?;
        *tabs = next;
        Ok(tab)
    }

    /// Removes a tab. Its conversations stay on disk. Unknown ids are fine (idempotent).
    pub fn close_tab(&self, tab_id: &str) -> Result<(), AppError> {
        let mut tabs = self.tabs.write().unwrap_or_else(|p| p.into_inner());
        if !tabs.iter().any(|t| t.id == tab_id) {
            return Ok(());
        }
        let next: Vec<_> = tabs.iter().filter(|t| t.id != tab_id).cloned().collect();
        self.persistence.save_tabs(&next)?;
        *tabs = next;
        drop(tabs);
        // Drop the tab's draft as well.
        let mut drafts = self.persistence.load_drafts();
        if drafts.remove(tab_id).is_some() {
            self.persistence.save_drafts(&drafts)?;
        }
        Ok(())
    }

    fn refuse_app_dirs(&self, root: &Path) -> Result<(), AppError> {
        for app_dir in [self.persistence.config_dir(), self.persistence.data_dir()] {
            let app_dir = dunce::canonicalize(app_dir).unwrap_or_else(|_| app_dir.to_path_buf());
            if root.starts_with(&app_dir) || app_dir.starts_with(root) {
                return Err(AppError::PermissionDenied(
                    "Slate's own data folders cannot be opened as a workspace".into(),
                ));
            }
        }
        Ok(())
    }
}

fn sanitize_loaded_tabs(tabs: Vec<ProjectTabState>) -> Vec<ProjectTabState> {
    let mut seen = std::collections::HashSet::new();
    tabs.into_iter()
        .filter(|t| validate_id(&t.id).is_ok() && seen.insert(t.id.clone()))
        .collect()
}

/// Applies the webview's tab list to Rust's: order and UI fields come from `incoming`; roots,
/// worktree flags and rooted tabs missing from `incoming` come from `current`.
pub fn merge_tabs(
    current: &[ProjectTabState],
    incoming: &[ProjectTabState],
) -> Result<Vec<ProjectTabState>, AppError> {
    let known: HashMap<&str, &ProjectTabState> =
        current.iter().map(|t| (t.id.as_str(), t)).collect();
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::with_capacity(incoming.len());
    for tab in incoming {
        validate_id(&tab.id)?;
        if !seen.insert(tab.id.clone()) {
            continue;
        }
        let mut t = tab.clone();
        match known.get(t.id.as_str()) {
            Some(k) => {
                t.workspace_root = k.workspace_root.clone();
                t.is_worktree = k.is_worktree;
                t.worktree_branch = k.worktree_branch.clone();
            }
            None => {
                // New root-less tab created by the webview.
                t.workspace_root = String::new();
                t.is_worktree = false;
                t.worktree_branch = None;
            }
        }
        out.push(t);
    }
    for k in current {
        if !k.workspace_root.is_empty() && !seen.contains(&k.id) {
            out.push(k.clone());
        }
    }
    Ok(out)
}

/// An existing directory, canonicalised (`dunce`), not a filesystem root.
pub fn canonical_workspace_root(path: &Path) -> Result<PathBuf, AppError> {
    if path.as_os_str().is_empty() || !path.is_absolute() {
        return Err(AppError::Config(
            "workspace path must be an absolute folder path".into(),
        ));
    }
    let root = dunce::canonicalize(path)
        .map_err(|e| AppError::Io(format!("cannot open folder {}: {e}", path.display())))?;
    if !root.is_dir() {
        return Err(AppError::Config(format!(
            "{} is not a folder",
            root.display()
        )));
    }
    if root.parent().is_none() {
        return Err(AppError::PermissionDenied(
            "a drive or filesystem root cannot be a workspace; pick a project folder".into(),
        ));
    }
    Ok(root)
}

/// Cheap sanity checks on settings coming from the webview.
pub fn validate_settings(s: &AppSettings) -> Result<(), AppError> {
    if !(512..=1_048_576).contains(&s.context_length) {
        return Err(AppError::Config(format!(
            "context length {} is out of range (512–1048576)",
            s.context_length
        )));
    }
    if !(1..=200).contains(&s.max_tool_steps) {
        return Err(AppError::Config(format!(
            "max tool steps {} is out of range (1–200)",
            s.max_tool_steps
        )));
    }
    validate_keep_alive(&s.keep_alive)?;
    Ok(())
}

/// `"0"`, `"-1"` or a Go duration such as `"5m"`, `"1h30m"`, `"300s"`.
pub fn validate_keep_alive(v: &str) -> Result<(), AppError> {
    let ok = !v.is_empty()
        && v.len() <= 32
        && (v == "-1"
            || v.bytes().all(|b| b.is_ascii_digit())
            || (v
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'h' | b'm' | b's'))
                && v.as_bytes()[0].is_ascii_digit()
                && v.as_bytes()[v.len() - 1].is_ascii_alphabetic()));
    if ok {
        Ok(())
    } else {
        Err(AppError::Config(format!(
            "keep alive `{v}` is invalid (use e.g. 5m, 1h, 0 or -1)"
        )))
    }
}
