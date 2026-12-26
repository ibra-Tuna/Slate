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
use crate::models::{
    AppSettings, MAX_CONTEXT_LENGTH, ProjectTabState, RightDrawerTab, WorkspaceSnapshot,
};
use crate::services::migrations::{FileKind, current_version};
use crate::services::persistence::{Persistence, validate_id};

pub struct WorkspaceStore {
    persistence: Arc<Persistence>,
    settings: RwLock<AppSettings>,
    tabs: RwLock<Vec<ProjectTabState>>,
    active_tab_id: RwLock<Option<String>>,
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
        persistence.check_newer_versions();
        let settings = persistence.load_settings();
        let file = persistence.load_tabs();
        let tabs = sanitize_loaded_tabs(file.tabs);
        let active_tab_id = pick_active_tab(file.active_tab_id.as_deref(), None, &tabs);
        Self {
            persistence,
            settings: RwLock::new(settings),
            tabs: RwLock::new(tabs),
            active_tab_id: RwLock::new(active_tab_id),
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

    pub fn active_tab_id(&self) -> Option<String> {
        self.active_tab_id
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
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
        let tabs = self.tabs();
        let unavailable_tabs = tabs
            .iter()
            .filter(|t| !t.workspace_root.is_empty() && !Path::new(&t.workspace_root).is_dir())
            .map(|t| t.id.clone())
            .collect();
        WorkspaceSnapshot {
            schema_version: current_version(FileKind::Tabs),
            tabs,
            active_tab_id: self.active_tab_id(),
            settings: self.settings(),
            drafts: self.persistence.load_drafts(),
            conversations: self.persistence.list_conversations(None),
            unavailable_tabs,
            notices: self.persistence.take_notices(),
        }
    }

    /// Persists tabs (UI fields only for rooted tabs), the active tab and drafts.
    /// `snapshot.settings` and `snapshot.conversations` are ignored: use `update_settings` /
    /// `conversation_save`.
    pub fn save(&self, snapshot: &WorkspaceSnapshot) -> Result<(), AppError> {
        let mut tabs = self.tabs.write().unwrap_or_else(|p| p.into_inner());
        let merged = merge_tabs(&tabs, &snapshot.tabs)?;
        let active = pick_active_tab(
            snapshot.active_tab_id.as_deref(),
            self.active_tab_id().as_deref(),
            &merged,
        );
        self.persistence.save_tabs(&merged, active.as_deref())?;
        self.persistence.save_drafts(&snapshot.drafts)?;
        *tabs = merged;
        *self
            .active_tab_id
            .write()
            .unwrap_or_else(|p| p.into_inner()) = active;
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
        if let Some(existing) = tabs.iter().find(|t| t.workspace_root == root_str).cloned() {
            self.persistence.save_tabs(&tabs, Some(&existing.id))?;
            *self
                .active_tab_id
                .write()
                .unwrap_or_else(|p| p.into_inner()) = Some(existing.id.clone());
            return Ok(existing);
        }
        let remembered = self
            .persistence
            .load_tabs()
            .folder_tabs
            .into_iter()
            .find(|f| same_folder(&f.folder, &root_str))
            .map(|f| f.tab_id)
            .filter(|id| validate_id(id).is_ok() && !tabs.iter().any(|t| t.id == *id));
        let tab = ProjectTabState {
            id: remembered.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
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
        self.persistence.save_tabs(&next, Some(&tab.id))?;
        *self
            .active_tab_id
            .write()
            .unwrap_or_else(|p| p.into_inner()) = Some(tab.id.clone());
        *tabs = next;
        Ok(tab)
    }

    /// Removes a tab. Its conversations stay on disk. Unknown ids are fine (idempotent).
    pub fn close_tab(&self, tab_id: &str) -> Result<(), AppError> {
        crate::services::file_watcher::unwatch(tab_id);
        let mut tabs = self.tabs.write().unwrap_or_else(|p| p.into_inner());
        let Some(idx) = tabs.iter().position(|t| t.id == tab_id) else {
            return Ok(());
        };
        let next: Vec<_> = tabs.iter().filter(|t| t.id != tab_id).cloned().collect();
        let current_active = self.active_tab_id();
        let next_active = if current_active.as_deref() == Some(tab_id) {
            next.get(idx)
                .or_else(|| idx.checked_sub(1).and_then(|i| next.get(i)))
                .or_else(|| next.first())
                .map(|t| t.id.clone())
        } else {
            pick_active_tab(None, current_active.as_deref(), &next)
        };
        self.persistence.save_tabs(&next, next_active.as_deref())?;
        *tabs = next;
        *self
            .active_tab_id
            .write()
            .unwrap_or_else(|p| p.into_inner()) = next_active;
        drop(tabs);
        // Drop the tab's draft as well.
        let mut drafts = self.persistence.load_drafts();
        if drafts.remove(tab_id).is_some() {
            self.persistence.save_drafts(&drafts)?;
        }
        Ok(())
    }

    /// Moves a broken/unavailable tab to its new folder while keeping its tab id (CODE-18).
    /// If another open tab already owns the destination folder, that tab is returned instead.
    pub fn relocate_tab(&self, old_tab_id: &str, path: &str) -> Result<ProjectTabState, AppError> {
        let root = canonical_workspace_root(Path::new(path))?;
        self.refuse_app_dirs(&root)?;
        let root_str = root.to_string_lossy().into_owned();
        let mut tabs = self.tabs.write().unwrap_or_else(|p| p.into_inner());
        if let Some(existing) = tabs
            .iter()
            .find(|t| same_folder(&t.workspace_root, &root_str) && t.id != old_tab_id)
            .cloned()
        {
            return Ok(existing);
        }
        let Some(old) = tabs.iter().find(|t| t.id == old_tab_id).cloned() else {
            // Unknown id: behave like opening a folder (reuses a remembered id if present).
            drop(tabs);
            return self.open_tab(path);
        };
        // For non-git folders, move the shadow history folder to the new path's key.
        if !old.workspace_root.is_empty() && !same_folder(&old.workspace_root, &root_str) {
            let base = self.persistence.data_dir().join("shadow-git");
            let from = base.join(crate::services::git::shadow_key(&old.workspace_root));
            let to = base.join(crate::services::git::shadow_key(&root_str));
            if from.is_dir() && !to.exists() {
                if let Some(parent) = to.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                let _ = std::fs::rename(&from, &to);
            }
        }
        let mut relocated = old;
        relocated.workspace_root = root_str;
        relocated.title = root
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| relocated.title.clone());
        let next: Vec<_> = tabs
            .iter()
            .map(|t| {
                if t.id == relocated.id {
                    relocated.clone()
                } else {
                    t.clone()
                }
            })
            .collect();
        self.persistence.save_tabs(&next, Some(&relocated.id))?;
        *tabs = next;
        *self
            .active_tab_id
            .write()
            .unwrap_or_else(|p| p.into_inner()) = Some(relocated.id.clone());
        Ok(relocated)
    }

    fn refuse_app_dirs(&self, root: &Path) -> Result<(), AppError> {
        let app_dirs: Vec<PathBuf> = [self.persistence.config_dir(), self.persistence.data_dir()]
            .into_iter()
            .map(|dir| dunce::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf()))
            .collect();
        let home = user_home_path();
        refuse_app_dirs_in(root, &app_dirs, home.as_deref())
    }
}

/// Rejects roots inside Slate's own folders, and ancestor roots (such as `AppData` or
/// `C:\Users`) except the exact user-profile folder, which is allowed and protected by
/// `HOME_SKIP` sandbox denials.
fn refuse_app_dirs_in(
    root: &Path,
    app_dirs: &[PathBuf],
    home: Option<&Path>,
) -> Result<(), AppError> {
    if app_dirs
        .iter()
        .any(|dir| same_path(root, dir) || path_under(root, dir))
    {
        return Err(AppError::PermissionDenied(
            "Slate's own data folders cannot be opened as a workspace".into(),
        ));
    }
    let ancestor_of_slate = app_dirs.iter().any(|dir| path_under(dir, root));
    let is_profile = home.is_some_and(|h| same_path(root, h));
    if ancestor_of_slate && !is_profile {
        return Err(AppError::PermissionDenied(
            "Parent folders of Slate's data folders cannot be opened as a workspace; open your user folder or a project folder".into(),
        ));
    }
    Ok(())
}

fn same_folder(a: &str, b: &str) -> bool {
    !a.is_empty() && (a == b || (cfg!(windows) && a.eq_ignore_ascii_case(b)))
}

fn sanitize_loaded_tabs(tabs: Vec<ProjectTabState>) -> Vec<ProjectTabState> {
    let mut seen = std::collections::HashSet::new();
    tabs.into_iter()
        .filter(|t| validate_id(&t.id).is_ok() && seen.insert(t.id.clone()))
        .collect()
}

/// First candidate id that still names a tab in `tabs` (incoming wins over current), else the
/// first tab, else `None`.
fn pick_active_tab(
    incoming: Option<&str>,
    current: Option<&str>,
    tabs: &[ProjectTabState],
) -> Option<String> {
    for candidate in [incoming, current].into_iter().flatten() {
        if tabs.iter().any(|t| t.id == candidate) {
            return Some(candidate.to_owned());
        }
    }
    tabs.first().map(|t| t.id.clone())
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
    if !matches!(s.memory_profile.as_str(), "low" | "balanced" | "keep") {
        return Err(AppError::Config(format!(
            "memory profile `{}` must be low, balanced or keep",
            s.memory_profile
        )));
    }
    if !(1..=200).contains(&s.max_tool_steps) {
        return Err(AppError::Config(format!(
            "max tool steps {} is out of range (1–200)",
            s.max_tool_steps
        )));
    }
    if let Some(safety) = &s.context_safety {
        if !safety.warn_ratio.is_finite() || !(0.05..=1.0).contains(&safety.warn_ratio) {
            return Err(AppError::Config(format!(
                "context warn ratio {} is out of range (0.05–1.0)",
                safety.warn_ratio
            )));
        }
        if safety.reserve_tokens > MAX_CONTEXT_LENGTH {
            return Err(AppError::Config(format!(
                "context reserve {} is out of range (0–{MAX_CONTEXT_LENGTH})",
                safety.reserve_tokens
            )));
        }
    }
    validate_keep_alive(&s.keep_alive)?;
    Ok(())
}

/// `"0"`, `"-1"` or a Go-style duration such as `"5m"`, `"1h30m"`, `"1.5h"`, `"300s"`.
pub fn validate_keep_alive(v: &str) -> Result<(), AppError> {
    let numeric = v == "-1" || (!v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()));
    let mut rest = v;
    let mut any_segment = false;
    let mut duration_ok = !v.is_empty() && v.len() <= 32;
    while duration_ok && !rest.is_empty() {
        let bytes = rest.as_bytes();
        let mut i = 0;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == 0 {
            duration_ok = false;
            break;
        }
        if i < bytes.len() && bytes[i] == b'.' {
            i += 1;
            let frac_start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if i == frac_start {
                duration_ok = false;
                break;
            }
        }
        let tail = &rest[i..];
        let Some(unit) = ["ns", "us", "ms", "s", "m", "h"]
            .iter()
            .find(|u| tail.starts_with(**u))
        else {
            duration_ok = false;
            break;
        };
        rest = &tail[unit.len()..];
        any_segment = true;
    }
    let ok = !v.is_empty() && v.len() <= 32 && (numeric || (duration_ok && any_segment));
    if ok {
        Ok(())
    } else {
        Err(AppError::Config(format!(
            "keep alive `{v}` is invalid (use e.g. 5m, 1h, 0 or -1)"
        )))
    }
}

// ---------------------------------------------------------------------------------------------
// Task 2.0: workspace path sandbox (pure logic + canonicalisation; no cap-std handles yet)
// ---------------------------------------------------------------------------------------------

/// What the caller is about to do with a path. Writes and creates are denied under `.git`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Intent {
    Read,
    List,
    Write,
    Create,
}

impl Intent {
    fn mutates(self) -> bool {
        matches!(self, Intent::Write | Intent::Create)
    }
}

/// A path that passed the sandbox. `rel` is `None` outside the workspace.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Resolved {
    pub abs: PathBuf,
    pub rel: Option<PathBuf>,
    /// `.env*`, `*.pem`, `*.key`, `id_*`: the agent policy always asks before touching these.
    pub sensitive: bool,
}

/// Resolves paths for one tab: everything must stay under `root` unless `allow_outside`.
#[derive(Clone, Debug)]
pub struct Sandbox {
    root: PathBuf,
    allow_outside: bool,
    /// Always denied (any intent), even with `allow_outside`: Slate's own app dirs.
    deny_dirs: Vec<PathBuf>,
}

const WINDOWS_DEVICE_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9", "CONIN$",
    "CONOUT$",
];

/// `true` for `CON`, `nul.txt`, `COM1.tar.gz` (the device name is the part before the first dot,
/// trailing spaces ignored).
pub fn is_windows_device_name(component: &str) -> bool {
    let stem = component
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end_matches([' ', '\t']);
    WINDOWS_DEVICE_NAMES
        .iter()
        .any(|d| d.eq_ignore_ascii_case(stem))
}

/// Pure syntax checks on a user-supplied path string. `windows` enables the Windows-only rules
/// (UNC, verbatim prefixes pointing at devices, ADS, reserved names, trailing dot/space) so they
/// can be tested on any OS. NUL is rejected everywhere, `..` components too (no lexical tricks).
pub fn check_path_syntax(raw: &str, windows: bool) -> Result<(), AppError> {
    let bad = |why: &str| AppError::PathEscape(format!("{raw:?}: {why}"));
    if raw.is_empty() {
        return Err(bad("empty path"));
    }
    if raw.contains('\0') {
        return Err(bad("NUL byte"));
    }
    let mut rest = raw;
    if windows {
        let norm = raw.replace('/', "\\");
        if let Some(r) = norm.strip_prefix("\\\\?\\") {
            // Verbatim paths are fine only as `\\?\C:\...` (the caller's root check decides).
            let b = r.as_bytes();
            if !(b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':') {
                return Err(bad("verbatim path that is not a drive path"));
            }
        } else if norm.starts_with("\\\\") {
            return Err(bad("UNC or device path"));
        }
        let skip = norm.strip_prefix("\\\\?\\").unwrap_or(&norm).to_string();
        // Drop a leading `C:` drive designator, but only when it is followed by a separator (or
        // ends the string). `a:b.txt` is a drive-relative path or the stream `b.txt` of file `a`,
        // never a plain name. Any other `:` is an alternate data stream.
        let b = skip.as_bytes();
        let after_drive = if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
            if b.len() > 2 && b[2] != b'\\' {
                return Err(bad("alternate data stream or drive-relative path"));
            }
            &skip[2..]
        } else {
            &skip[..]
        };
        if after_drive.contains(':') {
            return Err(bad("alternate data stream"));
        }
        for c in after_drive.split('\\').filter(|c| !c.is_empty()) {
            if c == ".." {
                return Err(bad("`..` component"));
            }
            if is_windows_device_name(c) {
                return Err(bad("reserved device name"));
            }
            if c != "." && (c.ends_with('.') || c.ends_with(' ')) {
                return Err(bad("trailing dot or space"));
            }
        }
        rest = "";
    }
    if !rest.is_empty() {
        for c in rest.split(['/', '\\']) {
            if c == ".." {
                return Err(bad("`..` component"));
            }
        }
    }
    Ok(())
}

fn is_sensitive_name(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n == ".env"
        || n.starts_with(".env.")
        || n.ends_with(".pem")
        || n.ends_with(".key")
        || n.starts_with("id_")
        || matches!(
            n.as_str(),
            ".npmrc"
                | ".pypirc"
                | ".netrc"
                | "_netrc"
                | ".envrc"
                | ".git-credentials"
                | "credentials"
                | ".htpasswd"
        )
        || [
            ".pfx",
            ".p12",
            ".jks",
            ".keystore",
            ".kdbx",
            ".tfstate",
            ".tfvars",
        ]
        .iter()
        .any(|ext| n.ends_with(ext))
        || (n.starts_with("serviceaccount") && n.ends_with(".json"))
        || n.starts_with("secrets.")
}

/// Sensitive locations, not only file names: `.git/config` and anything in key/tool dotfolders (SEC-6).
fn is_sensitive_location(abs: &Path) -> bool {
    let parts: Vec<String> = abs
        .components()
        .filter_map(|c| c.as_os_str().to_str())
        .map(str::to_ascii_lowercase)
        .collect();
    if parts.windows(2).any(|w| w[0] == ".git" && w[1] == "config") {
        return true;
    }
    parts
        .iter()
        .any(|p| matches!(p.as_str(), ".ssh" | ".aws" | ".kube" | ".docker"))
}

/// True when any component of the resolved path is `.git` (case-insensitively), anywhere,
/// including submodules and outside-workspace writes (SEC-7).
fn contains_git_component(abs: &Path) -> bool {
    abs.components().any(|c| {
        c.as_os_str()
            .to_str()
            .is_some_and(|s| s.eq_ignore_ascii_case(".git"))
    })
}

impl Sandbox {
    pub fn new(root: PathBuf, allow_outside: bool, deny_dirs: Vec<PathBuf>) -> Self {
        let deny_dirs = deny_dirs
            .into_iter()
            .map(|d| dunce::canonicalize(&d).unwrap_or(d))
            .collect();
        Self {
            root,
            allow_outside,
            deny_dirs,
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Resolves `raw` (workspace-relative or absolute). For `Create`/`Write` the target may not
    /// exist: the deepest existing ancestor is canonicalised and the rest re-appended.
    pub fn resolve(&self, raw: &str, intent: Intent) -> Result<Resolved, AppError> {
        // Relative `""` means the root itself for listing.
        let raw = if raw.is_empty() && intent == Intent::List {
            "."
        } else {
            raw
        };
        check_path_syntax(raw, cfg!(windows))?;
        let p = Path::new(raw);
        let joined = if p.is_absolute() {
            p.to_path_buf()
        } else {
            self.root.join(p)
        };
        let abs = canonicalize_deepest(&joined)?;
        let rel = abs.strip_prefix(&self.root).ok().map(Path::to_path_buf);
        if rel.is_none() && !self.allow_outside {
            return Err(AppError::PathEscape(format!(
                "{} is outside the workspace",
                abs.display()
            )));
        }
        if self.deny_dirs.iter().any(|d| abs.starts_with(d)) {
            return Err(AppError::PermissionDenied(format!(
                "{} is protected",
                abs.display()
            )));
        }
        if intent.mutates() && contains_git_component(&abs) {
            return Err(AppError::PermissionDenied(
                "the .git folder is read-only".into(),
            ));
        }
        if intent == Intent::Write {
            refuse_hardlink(&abs)?;
        }
        let sensitive = abs
            .file_name()
            .is_some_and(|n| is_sensitive_name(&n.to_string_lossy()))
            || is_sensitive_location(&abs);
        Ok(Resolved {
            abs,
            rel,
            sensitive,
        })
    }
}

#[cfg(unix)]
fn refuse_hardlink(abs: &Path) -> Result<(), AppError> {
    use std::os::unix::fs::MetadataExt;
    if let Ok(m) = std::fs::symlink_metadata(abs)
        && m.is_file()
        && m.nlink() > 1
    {
        return Err(AppError::PermissionDenied(
            "refusing to write a hard-linked file".into(),
        ));
    }
    Ok(())
}

#[cfg(not(unix))]
fn refuse_hardlink(_abs: &Path) -> Result<(), AppError> {
    Ok(())
}

/// Canonicalises the deepest existing ancestor of `path` and re-appends the remaining plain
/// components (symlinks in the existing part are resolved, so escapes are visible).
fn canonicalize_deepest(path: &Path) -> Result<PathBuf, AppError> {
    let mut existing = path.to_path_buf();
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    loop {
        match dunce::canonicalize(&existing) {
            Ok(mut canon) => {
                for c in tail.iter().rev() {
                    canon.push(c);
                }
                return Ok(canon);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let Some(name) = existing.file_name().map(|n| n.to_os_string()) else {
                    return Err(AppError::Io(format!("cannot resolve {}", path.display())));
                };
                tail.push(name);
                if !existing.pop() {
                    return Err(AppError::Io(format!("cannot resolve {}", path.display())));
                }
            }
            Err(e) => return Err(AppError::Io(format!("{}: {e}", path.display()))),
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Task 2.0: capability handles (resolve + open as one step, closes the symlink-swap TOCTOU gap)
// ---------------------------------------------------------------------------------------------

use cap_std::ambient_authority;
use cap_std::fs::{Dir, File, OpenOptions};

fn io_err(path: &Path, e: std::io::Error) -> AppError {
    AppError::Io(format!("{}: {e}", path.display()))
}

impl Sandbox {
    /// Opens `res` read-only through a `Dir` handle.
    pub fn open_read(&self, res: &Resolved) -> Result<File, AppError> {
        let mut o = OpenOptions::new();
        o.read(true);
        self.open_checked(res, &o, false)
    }

    /// Opens an existing file for writing (no truncation: call `set_len(0)` yourself once the
    /// handle is back). Refuses hard-linked files, checked on the opened handle.
    pub fn open_write(&self, res: &Resolved) -> Result<File, AppError> {
        let mut o = OpenOptions::new();
        o.write(true);
        self.open_checked(res, &o, true)
    }

    /// Creates a new file (fails if it exists), making missing parent folders through the `Dir`.
    pub fn create(&self, res: &Resolved) -> Result<File, AppError> {
        let (dir, name) = self.dir_for(res)?;
        if let Some(parent) = Path::new(&name)
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
        {
            dir.create_dir_all(parent)
                .map_err(|e| io_err(&res.abs, e))?;
        }
        let mut o = OpenOptions::new();
        o.write(true).create_new(true);
        let f = dir.open_with(&name, &o).map_err(|e| io_err(&res.abs, e))?;
        self.verify_handle(res, &f, true)?;
        Ok(f)
    }

    /// The `Dir` to open through and the name relative to it. Inside the workspace this is the
    /// root; with outside access it is the deepest existing ancestor.
    fn dir_for(&self, res: &Resolved) -> Result<(Dir, PathBuf), AppError> {
        if let Some(rel) = &res.rel {
            let d = Dir::open_ambient_dir(&self.root, ambient_authority())
                .map_err(|e| io_err(&self.root, e))?;
            return Ok((d, rel.clone()));
        }
        let parent = res
            .abs
            .parent()
            .ok_or_else(|| AppError::PathEscape(format!("{} has no parent", res.abs.display())))?;
        let name = res
            .abs
            .file_name()
            .ok_or_else(|| AppError::PathEscape(format!("{} has no name", res.abs.display())))?;
        let d =
            Dir::open_ambient_dir(parent, ambient_authority()).map_err(|e| io_err(parent, e))?;
        Ok((d, PathBuf::from(name)))
    }

    fn open_checked(&self, res: &Resolved, o: &OpenOptions, write: bool) -> Result<File, AppError> {
        let (dir, name) = self.dir_for(res)?;
        let f = dir.open_with(&name, o).map_err(|e| io_err(&res.abs, e))?;
        self.verify_handle(res, &f, write)?;
        Ok(f)
    }

    /// Re-checks the opened handle: it must still be the path that was resolved (a symlink or
    /// directory swapped in after `resolve` is caught here), not denied, and not hard-linked
    /// when writing.
    fn verify_handle(&self, res: &Resolved, f: &File, write: bool) -> Result<(), AppError> {
        if let Some(actual) = handle_final_path(f) {
            if !same_path(&actual, &res.abs) {
                return Err(AppError::PathEscape(format!(
                    "{} changed while opening (now {})",
                    res.abs.display(),
                    actual.display()
                )));
            }
            if (!self.allow_outside && !path_under(&actual, &self.root))
                || self.deny_dirs.iter().any(|d| path_under(&actual, d))
            {
                return Err(AppError::PathEscape(format!(
                    "{} is not allowed",
                    actual.display()
                )));
            }
        }
        if write {
            handle_refuse_hardlink(f)?;
        }
        Ok(())
    }
}

/// `p` is `base` or inside it. On Windows both sides go through [`normalize_windows_path`], so
/// `\\?\` prefixes and case do not matter.
fn path_under(p: &Path, base: &Path) -> bool {
    if cfg!(windows) {
        let (p, base) = (
            normalize_windows_path(&p.to_string_lossy()).path,
            normalize_windows_path(&base.to_string_lossy()).path,
        );
        let base = base.trim_end_matches('\\');
        p == base || p.strip_prefix(base).is_some_and(|r| r.starts_with('\\'))
    } else {
        p.starts_with(base)
    }
}

fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        normalize_windows_path(&a.to_string_lossy()).path
            == normalize_windows_path(&b.to_string_lossy()).path
    } else {
        dunce::simplified(a) == dunce::simplified(b)
    }
}

/// A Windows path reduced to a comparable form (see [`normalize_windows_path`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NormalizedPath {
    /// Verbatim prefix removed (`\\?\C:\x` -> `c:\x`, `\\?\UNC\s\x` -> `\\s\x`), `/` turned
    /// into `\`, trailing separators dropped, case folded.
    pub path: String,
    /// Some component looks like an 8.3 short name (`PROGRA~1`, `DOCUME~1.TXT`). The final-path
    /// API returns long names, so a short alias on either side means the paths cannot be
    /// trusted to be the same file.
    pub has_short_name: bool,
}

/// Pure normalisation used by the Windows final-path check; runs on any OS.
pub fn normalize_windows_path(raw: &str) -> NormalizedPath {
    let mut p = raw.replace('/', "\\");
    if let Some(r) = p.strip_prefix("\\\\?\\UNC\\") {
        p = format!("\\\\{r}");
    } else if let Some(r) = p.strip_prefix("\\\\?\\") {
        p = r.to_string();
    }
    let trimmed = p.trim_end_matches('\\');
    // Keep `c:\` (a bare drive root) distinguishable from `c:`.
    let path = if trimmed.len() == 2 && trimmed.ends_with(':') {
        format!("{trimmed}\\")
    } else {
        trimmed.to_string()
    };
    let has_short_name = path.split('\\').any(is_short_name_component);
    NormalizedPath {
        path: path.to_lowercase(),
        has_short_name,
    }
}

/// `NAME~N` with an optional `.EXT` (1-3 chars): 1-6 base chars, a tilde and digits.
fn is_short_name_component(c: &str) -> bool {
    let (base, ext) = c.rsplit_once('.').map_or((c, ""), |(b, e)| (b, e));
    if ext.len() > 3 {
        return false;
    }
    let Some((head, digits)) = base.rsplit_once('~') else {
        return false;
    };
    (1..=6).contains(&head.chars().count())
        && !digits.is_empty()
        && digits.len() <= 7
        && digits.bytes().all(|d| d.is_ascii_digit())
}

#[cfg(target_os = "linux")]
fn handle_final_path(f: &File) -> Option<PathBuf> {
    use std::os::fd::AsRawFd;
    std::fs::read_link(format!("/proc/self/fd/{}", f.as_raw_fd())).ok()
}

#[cfg(target_os = "macos")]
fn handle_final_path(f: &File) -> Option<PathBuf> {
    use std::os::fd::AsRawFd;
    use std::os::unix::ffi::OsStrExt;
    let mut buf = [0u8; libc::PATH_MAX as usize];
    // SAFETY: F_GETPATH writes a NUL-terminated path of at most PATH_MAX bytes into `buf`.
    let rc = unsafe { libc::fcntl(f.as_raw_fd(), libc::F_GETPATH, buf.as_mut_ptr()) };
    if rc == -1 {
        return None;
    }
    let n = buf.iter().position(|b| *b == 0)?;
    Some(PathBuf::from(std::ffi::OsStr::from_bytes(&buf[..n])))
}

/// `GetFinalPathNameByHandleW` with the normalised long name (`FILE_NAME_NORMALIZED`), DOS volume
/// form. Declared directly (kernel32 is always linked) to avoid a new crate for one call.
#[cfg(windows)]
fn handle_final_path(f: &File) -> Option<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::os::windows::io::AsRawHandle;

    unsafe extern "system" {
        fn GetFinalPathNameByHandleW(
            handle: *mut std::ffi::c_void,
            path: *mut u16,
            len: u32,
            flags: u32,
        ) -> u32;
    }
    const VOLUME_NAME_DOS_NORMALIZED: u32 = 0;
    let h = f.as_raw_handle();
    let mut buf = vec![0u16; 1024];
    loop {
        // SAFETY: `h` is a live handle owned by `f`; `buf` holds `len` u16s.
        let n = unsafe {
            GetFinalPathNameByHandleW(
                h.cast(),
                buf.as_mut_ptr(),
                buf.len() as u32,
                VOLUME_NAME_DOS_NORMALIZED,
            )
        } as usize;
        if n == 0 {
            return None;
        }
        if n < buf.len() {
            return Some(PathBuf::from(OsString::from_wide(&buf[..n])));
        }
        // Too small: `n` is the required size including the NUL.
        buf.resize(n + 1, 0);
    }
}

/// Other Unixes: cap-std containment still applies.
#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn handle_final_path(_f: &File) -> Option<PathBuf> {
    None
}

#[cfg(unix)]
fn handle_refuse_hardlink(f: &File) -> Result<(), AppError> {
    use cap_std::fs::MetadataExt;
    let m = f.metadata().map_err(|e| AppError::Io(e.to_string()))?;
    if m.is_file() && m.nlink() > 1 {
        return Err(AppError::PermissionDenied(
            "refusing to write a hard-linked file".into(),
        ));
    }
    Ok(())
}

#[cfg(not(unix))]
fn handle_refuse_hardlink(_f: &File) -> Result<(), AppError> {
    Ok(())
}

impl WorkspaceStore {
    /// The sandbox for `tab_id` (`Config` error for unknown or root-less tabs).
    pub fn sandbox_for_tab(&self, tab_id: &str) -> Result<Sandbox, AppError> {
        let root = self
            .tab_root(tab_id)
            .ok_or_else(|| AppError::Config("this tab has no open folder".into()))?;
        let root = dunce::canonicalize(&root)
            .map_err(|e| AppError::Io(format!("workspace folder is gone: {e}")))?;
        let app_dirs = [
            self.persistence.config_dir().to_path_buf(),
            self.persistence.data_dir().to_path_buf(),
        ];
        let deny = workspace_deny_paths(&root, &app_dirs);
        Ok(Sandbox::new(
            root,
            self.settings().allow_outside_workspace,
            deny,
        ))
    }
}

/// Sandbox deny list: Slate's own folders, plus `HOME_SKIP` entries only when the root is the
/// user profile (projects may legitimately contain `.venv`, `.cache`, `Library`, …), plus any
/// validated `.slateignore` names for every workspace.
fn workspace_deny_paths(root: &Path, app_dirs: &[PathBuf]) -> Vec<PathBuf> {
    workspace_deny_paths_with(root, app_dirs, is_user_home(root))
}

fn workspace_deny_paths_with(root: &Path, app_dirs: &[PathBuf], home: bool) -> Vec<PathBuf> {
    let mut deny = app_dirs.to_vec();
    let home_names = if home {
        HOME_SKIP
            .iter()
            .map(|s| (*s).to_string())
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    for name in home_names.into_iter().chain(extra_skip_names(root)) {
        if !ALWAYS_SKIP.contains(&name.as_str()) {
            let p = root.join(&name);
            if p.exists() && !deny.iter().any(|d| same_path(d, &p)) {
                deny.push(p);
            }
        }
    }
    deny
}

// ---------------------------------------------------------------------------------------------
// Task 2.1: directory listing and safe reads
// ---------------------------------------------------------------------------------------------

use crate::models::{DirectoryListing, FileNode, FileRead};

/// Max entries returned for one directory (the rest is dropped; the UI shows what fits).
pub const MAX_DIR_ENTRIES: usize = 5_000;
/// Max bytes `read_file` reads.
pub const MAX_READ_BYTES: u64 = 2 * 1024 * 1024;
/// Folders never listed or watched, whatever the ignore files say.
pub const ALWAYS_SKIP: &[&str] = &[".git", "node_modules"];
/// Heavy/private folders skipped by default only when the workspace root is the user profile.
pub const HOME_SKIP: &[&str] = &[
    "AppData",
    "Application Data",
    "Local Settings",
    "Cookies",
    "NetHood",
    "PrintHood",
    "Recent",
    "SendTo",
    "Start Menu",
    "Templates",
    "$RECYCLE.BIN",
    "System Volume Information",
    ".ollama",
    ".cache",
    ".npm",
    ".cargo",
    ".rustup",
    ".gradle",
    ".m2",
    ".ssh",
    ".aws",
    ".kube",
    ".docker",
    ".venv",
    "Library",
    // Unix/macOS private and package-manager folders (ignored on Windows if absent).
    ".config",
    ".local",
    ".gnupg",
    ".mozilla",
    ".thunderbird",
    ".pki",
    ".password-store",
    ".kde",
    ".var",
    ".Trash",
    "snap",
];

/// Pure case-insensitive match for [`HOME_SKIP`] (testable without touching the filesystem).
pub fn is_home_skipped_name(name: &str) -> bool {
    HOME_SKIP.iter().any(|s| s.eq_ignore_ascii_case(name))
}

fn user_home_path() -> Option<PathBuf> {
    let raw = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    let home = PathBuf::from(raw);
    Some(dunce::canonicalize(&home).unwrap_or(home))
}

/// `true` when `root` is the current user's profile folder (`USERPROFILE` / `HOME`).
pub fn is_user_home(root: &Path) -> bool {
    let Some(home) = user_home_path() else {
        return false;
    };
    let root = dunce::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    same_path(&root, &home)
}

/// Optional `.slateignore` file at the workspace root: one folder/file name per line (comments
/// with `#`, trailing `/` ignored). Only simple single-component names are accepted; path
/// separators, `.`/`..`, NUL/control characters and huge files are ignored.
pub fn extra_skip_names(root: &Path) -> Vec<String> {
    const MAX_BYTES: u64 = 64 * 1024;
    const MAX_NAMES: usize = 256;
    let path = root.join(".slateignore");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > MAX_BYTES) {
        return Vec::new();
    }
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut out: Vec<String> = Vec::new();
    for line in text.lines() {
        let name = line.trim().trim_start_matches('/').trim_end_matches('/');
        if name.is_empty() || name.starts_with('#') {
            continue;
        }
        if name == "."
            || name == ".."
            || name.contains(['/', '\\', '\0'])
            || name.chars().any(char::is_control)
        {
            continue;
        }
        if !out.iter().any(|x| x.eq_ignore_ascii_case(name)) {
            out.push(name.to_string());
            if out.len() >= MAX_NAMES {
                break;
            }
        }
    }
    out
}

pub fn should_skip_entry_name(name: &str, home: bool, extra: &[String]) -> bool {
    ALWAYS_SKIP.contains(&name)
        || (home && is_home_skipped_name(name))
        || extra.iter().any(|x| x.eq_ignore_ascii_case(name))
}

/// Top-level paths that a home-folder checkpoint must exclude (also listed as skipped paths).
pub fn home_skip_paths(root: &Path) -> Vec<String> {
    if !is_user_home(root) {
        return Vec::new();
    }
    let mut paths: Vec<String> = HOME_SKIP
        .iter()
        .filter(|name| root.join(name).exists())
        .map(|s| (*s).to_string())
        .collect();
    for name in extra_skip_names(root) {
        if root.join(&name).exists() && !paths.iter().any(|p| p.eq_ignore_ascii_case(&name)) {
            paths.push(name);
        }
    }
    paths
}

/// Lists `dir` (gitignore-aware). `depth` 1 lists one level (directories get `children: None`
/// so the UI loads them lazily); deeper levels are nested. Paths are workspace-relative with `/`.
/// `truncated` is true when the entry cap (`MAX_DIR_ENTRIES`) was reached (SPEED-8).
pub fn list_directory(
    sb: &Sandbox,
    dir: &Resolved,
    depth: u32,
) -> Result<DirectoryListing, AppError> {
    list_directory_with_limit(sb, dir, depth, MAX_DIR_ENTRIES)
}

/// [`list_directory`] with an explicit entry cap (used by tests and the agent tool).
pub fn list_directory_with_limit(
    sb: &Sandbox,
    dir: &Resolved,
    depth: u32,
    limit: usize,
) -> Result<DirectoryListing, AppError> {
    if !dir.abs.is_dir() {
        return Err(AppError::Io(format!(
            "{} is not a folder",
            dir.abs.display()
        )));
    }
    let depth = depth.clamp(1, 8) as usize;
    let home = is_user_home(sb.root());
    let extra = extra_skip_names(sb.root());
    let walker = ignore::WalkBuilder::new(&dir.abs)
        .max_depth(Some(depth))
        .hidden(false)
        .require_git(false)
        .follow_links(false)
        .parents(true)
        .filter_entry(move |e| {
            e.depth() == 0
                || !e
                    .file_name()
                    .to_str()
                    .is_some_and(|n| should_skip_entry_name(n, home, &extra))
        })
        .build();
    // flat: (rel path, name, is_dir)
    let mut flat: Vec<(String, String, bool)> = Vec::new();
    let mut truncated = false;
    for entry in walker.flatten() {
        if entry.depth() == 0 {
            continue;
        }
        if flat.len() >= limit {
            truncated = true;
            break;
        }
        let is_dir = entry.file_type().is_some_and(|t| t.is_dir());
        let rel = entry
            .path()
            .strip_prefix(sb.root())
            .unwrap_or(entry.path())
            .to_string_lossy()
            .replace('\\', "/");
        flat.push((
            rel,
            entry.file_name().to_string_lossy().into_owned(),
            is_dir,
        ));
    }
    let base = match &dir.rel {
        Some(r) => r.to_string_lossy().replace('\\', "/"),
        // With `allowOutsideWorkspace`, an absolute folder outside the root has no relative
        // path; use its canonical absolute path as the listing base so children still match.
        None => dir.abs.to_string_lossy().replace('\\', "/"),
    };
    Ok(DirectoryListing {
        entries: build_nodes(&flat, &base, depth),
        truncated,
        limit: limit.min(u32::MAX as usize) as u32,
    })
}

fn build_nodes(flat: &[(String, String, bool)], parent: &str, depth_left: usize) -> Vec<FileNode> {
    let mut nodes: Vec<FileNode> = flat
        .iter()
        .filter(|(rel, _, _)| parent_of(rel) == parent)
        .map(|(rel, name, is_dir)| FileNode {
            path: rel.clone(),
            name: name.clone(),
            is_dir: *is_dir,
            children: if *is_dir && depth_left > 1 {
                Some(build_nodes(flat, rel, depth_left - 1))
            } else {
                None
            },
        })
        .collect();
    nodes.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    nodes
}

fn parent_of(rel: &str) -> &str {
    rel.rsplit_once('/').map_or("", |(p, _)| p)
}

/// Reads up to [`MAX_READ_BYTES`] of `file`. Binary files (NUL in the first 8 KiB) return `binary = true` and no content. `start_line`/`end_line` are 1-based and inclusive.
pub fn read_text_file(
    sb: &Sandbox,
    file: &Resolved,
    start_line: Option<u32>,
    end_line: Option<u32>,
) -> Result<FileRead, AppError> {
    use std::io::Read;
    let path = file
        .rel
        .as_ref()
        .unwrap_or(&file.abs)
        .to_string_lossy()
        .replace('\\', "/");
    let mut handle = sb.open_read(file)?;
    let meta = handle
        .metadata()
        .map_err(|e| AppError::Io(format!("{}: {e}", file.abs.display())))?;
    if !meta.is_file() {
        return Err(AppError::Io(format!(
            "{} is not a file",
            file.abs.display()
        )));
    }
    let mut buf = Vec::new();
    (&mut handle)
        .take(MAX_READ_BYTES)
        .read_to_end(&mut buf)
        .map_err(|e| AppError::Io(format!("{}: {e}", file.abs.display())))?;
    let size_truncated = meta.len() > MAX_READ_BYTES;
    if looks_binary(&buf) {
        return Ok(FileRead {
            path,
            content: String::new(),
            start_line: 1,
            total_lines: 0,
            truncated: size_truncated,
            binary: true,
        });
    }
    let text = match String::from_utf8(buf) {
        Ok(t) => t,
        // A multi-byte char cut by the cap is fine; real invalid UTF-8 is lossy-decoded.
        Err(e) => String::from_utf8_lossy(e.as_bytes()).into_owned(),
    };
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let total = lines.len() as u32;
    let start = start_line.unwrap_or(1).max(1);
    let end = end_line.unwrap_or(u32::MAX).max(start);
    let content: String = lines
        .iter()
        .skip((start - 1) as usize)
        .take((end - start + 1) as usize)
        .copied()
        .collect();
    Ok(FileRead {
        path,
        content,
        start_line: start,
        total_lines: total,
        truncated: size_truncated || start > 1 || end < total,
        binary: false,
    })
}

/// NUL in the first 8 KiB means binary (git's heuristic).
pub fn looks_binary(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(8192)].contains(&0)
}

#[cfg(test)]
mod windows_path_tests {
    use super::*;

    #[test]
    fn verbatim_prefix_slashes_case_and_trailing_separators() {
        let n = |s: &str| normalize_windows_path(s).path;
        assert_eq!(n(r"\\?\C:\Work\Src"), r"c:\work\src");
        assert_eq!(n("C:/Work/Src/"), r"c:\work\src");
        assert_eq!(n(r"\\?\UNC\Srv\Share\X"), r"\\srv\share\x");
        assert_eq!(n(r"c:"), r"c:\");
        assert_eq!(n(r"C:\"), r"c:\");
        assert_eq!(n(r"\\?\c:\work"), n(r"C:\WORK"));
    }

    #[test]
    fn short_8_3_names_are_flagged() {
        let f = |s: &str| normalize_windows_path(s).has_short_name;
        assert!(f(r"C:\PROGRA~1\app"));
        assert!(f(r"C:\work\DOCUME~1.TXT"));
        assert!(f(r"\\?\C:\USERS\USER~1\a.ts"));
        assert!(!f(r"C:\work\notes.txt"));
        assert!(!f(r"C:\work\a~b.txt"));
        assert!(!f(r"C:\work\toolongname~1"));
        assert!(!f(r"C:\work\a~1.toolong"));
    }

    #[test]
    fn same_and_under_use_normalised_form_on_windows_only() {
        if cfg!(windows) {
            assert!(same_path(
                Path::new(r"\\?\C:\Work\A.ts"),
                Path::new(r"c:\work\a.ts")
            ));
            assert!(path_under(
                Path::new(r"\\?\C:\Work\sub\a"),
                Path::new(r"c:\work")
            ));
            assert!(!path_under(
                Path::new(r"C:\workshop\a"),
                Path::new(r"C:\work")
            ));
        } else {
            assert!(!same_path(Path::new("/a/B"), Path::new("/a/b")));
            assert!(path_under(Path::new("/a/b/c"), Path::new("/a/b")));
        }
    }

    #[test]
    fn home_workspace_validation_allows_profile_only_and_rejects_ancestors() {
        let tmp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(tmp.path()).unwrap();
        let config = root.join("AppData").join("Roaming").join("Slate");
        let data = root.join("AppData").join("Local").join("Slate");
        std::fs::create_dir_all(&config).unwrap();
        std::fs::create_dir_all(&data).unwrap();
        let dirs = vec![config.clone(), data.clone()];
        // The exact user-profile ancestor is allowed; other ancestors (AppData, C:\Users, ...)
        // are rejected even though they are not inside Slate's folders.
        assert!(refuse_app_dirs_in(&root, &dirs, Some(&root)).is_ok());
        assert!(refuse_app_dirs_in(&root, &dirs, None).is_err());
        let appdata = dunce::canonicalize(root.join("AppData")).unwrap();
        assert!(refuse_app_dirs_in(&appdata, &dirs, Some(&root)).is_err());
        let roaming = dunce::canonicalize(config.parent().unwrap()).unwrap();
        assert!(refuse_app_dirs_in(&roaming, &dirs, Some(&root)).is_err());
        // Slate's own folders and descendants stay rejected even when they match the profile check.
        assert!(refuse_app_dirs_in(&config, &dirs, Some(&root)).is_err());
        assert!(refuse_app_dirs_in(&data.join("logs"), &dirs, Some(&root)).is_err());

        let persistence = Arc::new(Persistence::new(&config, &data).unwrap());
        let store = WorkspaceStore::load(persistence);
        assert!(store.open_tab(root.to_str().unwrap()).is_err());
        assert!(store.open_tab(config.to_str().unwrap()).is_err());
        assert!(store.open_tab(data.to_str().unwrap()).is_err());
        let nested = data.join("logs");
        std::fs::create_dir_all(&nested).unwrap();
        assert!(store.open_tab(nested.to_str().unwrap()).is_err());
    }

    #[test]
    fn home_sandbox_denies_home_skip_only_for_home_and_extras_for_projects() {
        let tmp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(tmp.path()).unwrap();
        for dir in ["AppData", ".ssh"] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
        let home_deny = workspace_deny_paths_with(&root, &[], true);
        assert!(
            home_deny
                .iter()
                .any(|d| same_path(d, &root.join("AppData")))
        );
        assert!(home_deny.iter().any(|d| same_path(d, &root.join(".ssh"))));
        let project_deny = workspace_deny_paths_with(&root, &[], false);
        assert!(
            !project_deny
                .iter()
                .any(|d| same_path(d, &root.join("AppData")))
        );

        let project = root.join("project");
        std::fs::create_dir_all(project.join(".venv")).unwrap();
        std::fs::write(project.join(".venv/pyvenv.cfg"), "home = /py").unwrap();
        std::fs::create_dir_all(project.join("archive")).unwrap();
        std::fs::write(project.join(".slateignore"), "archive\n").unwrap();
        let deny = workspace_deny_paths_with(&project, &[], false);
        assert!(!deny.iter().any(|d| same_path(d, &project.join(".venv"))));
        assert!(deny.iter().any(|d| same_path(d, &project.join("archive"))));
        let sb = Sandbox::new(project.clone(), false, deny);
        assert!(sb.resolve(".venv/pyvenv.cfg", Intent::Read).is_ok());
        assert!(sb.resolve("archive", Intent::Read).is_err());
    }

    #[test]
    fn slateignore_accepts_only_simple_names() {
        let tmp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(tmp.path()).unwrap();
        std::fs::write(
            root.join(".slateignore"),
            "# comment\narchive/\n\n.\n..\na/b\nfoo\\bar\nvalid-name\narchive\n",
        )
        .unwrap();
        assert_eq!(extra_skip_names(&root), vec!["archive", "valid-name"]);
    }

    #[test]
    fn home_exclusions_cover_private_and_heavy_folders() {
        for name in [
            "AppData", "appdata", ".ollama", ".ssh", ".cache", "Library", ".config", ".local",
            ".gnupg", "snap",
        ] {
            assert!(is_home_skipped_name(name), "{name}");
        }
        assert!(!is_home_skipped_name("Documents"));
        let extra = vec!["archive".to_string()];
        assert!(should_skip_entry_name("node_modules", false, &[]));
        assert!(!should_skip_entry_name("AppData", false, &[]));
        assert!(should_skip_entry_name("AppData", true, &[]));
        assert!(should_skip_entry_name(".venv", true, &[]));
        assert!(!should_skip_entry_name(".venv", false, &[]));
        assert!(should_skip_entry_name("Archive", false, &extra));
    }

    #[test]
    fn drive_designator_needs_a_separator() {
        for bad in [
            "a:b.txt",
            "C:evil",
            "a:b",
            "dir\\a:b.txt",
            "C:\\ws\\a.txt:s",
        ] {
            assert!(check_path_syntax(bad, true).is_err(), "{bad}");
        }
        for ok in ["C:", "C:\\", "c:/ws/a.txt", "\\\\?\\D:\\x"] {
            assert!(check_path_syntax(ok, true).is_ok(), "{ok}");
        }
    }
}
