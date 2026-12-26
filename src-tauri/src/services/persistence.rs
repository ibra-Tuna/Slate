//! Versioned, atomic persistence (Task 1.1, roadmap §1 "Data locations", C-29).
//!
//! Layout:
//! - `$APPCONFIG/settings.json`                     (`AppSettings`)
//! - `$APPLOCALDATA/tabs.json`                      (`TabsFile`)
//! - `$APPLOCALDATA/prompts.json`                   (`PromptsFile`: unsent composer drafts)
//! - `$APPLOCALDATA/conversations/<id>.json`        (`Conversation`)
//! - `$APPLOCALDATA/{snapshots,attachments,logs}/`  (created here, filled by later tasks)
//!
//! Every write is atomic: temp file in the same directory → `sync_all` → rename, with a short
//! retry loop for Windows AV/indexer locks. Every root file carries `schemaVersion`:
//! - older → copied to `<file>.bak-v<N>` first, then migrated (`migrations.rs`) and rewritten;
//! - newer → the workspace opens **read-only** (every save fails with `AppError::Migration`);
//! - unparseable → moved aside to `<file>.corrupt-<timestamp>`, defaults load, and a notice is
//!   queued for the user.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::AppError;
use crate::models::{
    AppSettings, Conversation, ConversationSummary, MessageBlock, MessageStatus, ProjectTabState,
    WORKSPACE_SCHEMA_VERSION, from_json_with_defaults,
};
use crate::services::migrations::{self, FileKind};

pub const SETTINGS_FILE: &str = "settings.json";
pub const TABS_FILE: &str = "tabs.json";
pub const PROMPTS_FILE: &str = "prompts.json";
pub const CONVERSATIONS_DIR: &str = "conversations";
pub const TRASH_DIR: &str = "trash";
pub const CONVERSATIONS_INDEX_FILE: &str = "conversations-index.json";
/// Written at setup (`booting`), updated by the renderer (`ready`/`error`). A leftover
/// non-ready value on the next launch means the previous start did not finish.
pub const STARTUP_MARKER_FILE: &str = "startup-state";
/// Marker queued by About "Reset WebView cache"; applied before WebView2 starts next launch.
pub const WEBVIEW_RESET_MARKER: &str = "reset-webview-cache";
/// Subdirectories of `$APPLOCALDATA` created on start.
pub const DATA_SUBDIRS: &[&str] = &[
    CONVERSATIONS_DIR,
    "snapshots",
    "attachments",
    "logs",
    TRASH_DIR,
];

const TEMP_PREFIX: &str = ".slate-tmp-";
const PERSIST_ATTEMPTS: u32 = 8;
const READ_ATTEMPTS: u32 = 8;
const PREVIEW_CHARS: usize = 140;

/// One cached conversation summary plus the file stat it was built from (SPEED-7).
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct IndexEntry {
    summary: ConversationSummary,
    size: u64,
    modified_ms: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct IndexFile {
    schema_version: u32,
    entries: HashMap<String, IndexEntry>,
}

fn stat_stamp(path: &Path) -> (u64, i64) {
    match fs::metadata(path) {
        Ok(md) => {
            let modified_ms = md
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            (md.len(), modified_ms)
        }
        Err(_) => (0, 0),
    }
}

/// Remembered folder -> tab id so restore points and the undo list survive closing/reopening
/// a project tab (CODE-18). Postdates schema v1; missing on old files is an empty list.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FolderTab {
    pub folder: String,
    pub tab_id: String,
}

/// `tabs.json`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TabsFile {
    pub schema_version: u32,
    pub tabs: Vec<ProjectTabState>,
    /// Active tab id; optional so v1 files written before restore-last default to the first tab.
    pub active_tab_id: Option<String>,
    /// Folder -> tab id history used by `open_tab` (CODE-18).
    #[serde(default)]
    pub folder_tabs: Vec<FolderTab>,
}

impl Default for TabsFile {
    fn default() -> Self {
        Self {
            schema_version: WORKSPACE_SCHEMA_VERSION,
            tabs: Vec::new(),
            active_tab_id: None,
            folder_tabs: Vec::new(),
        }
    }
}

/// `prompts.json`: unsent composer drafts keyed by tab id.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PromptsFile {
    pub schema_version: u32,
    pub drafts: HashMap<String, String>,
}

impl Default for PromptsFile {
    fn default() -> Self {
        Self {
            schema_version: WORKSPACE_SCHEMA_VERSION,
            drafts: HashMap::new(),
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Atomic writes
// ---------------------------------------------------------------------------------------------

/// Atomically replaces `path` with `bytes`.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    write_atomic_with(path, |f| f.write_all(bytes))
}

/// Atomically replaces `path` with whatever `write` puts into the temp file. If `write` (or
/// the flush) fails, the original file is untouched and the temp file is removed.
pub fn write_atomic_with(
    path: &Path,
    write: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::Builder::new()
        .prefix(TEMP_PREFIX)
        .suffix(".tmp")
        .tempfile_in(dir)?;
    // On error `tmp` drops here and deletes itself.
    write(tmp.as_file_mut())?;
    tmp.as_file_mut().flush()?;
    tmp.as_file().sync_all()?;

    let mut attempt = 0;
    loop {
        match tmp.persist(path) {
            Ok(_) => break,
            Err(e) if attempt + 1 < PERSIST_ATTEMPTS && is_transient(&e.error) => {
                attempt += 1;
                tmp = e.file;
                std::thread::sleep(Duration::from_millis(15 * u64::from(attempt)));
            }
            Err(e) => return Err(e.error),
        }
    }
    sync_dir(dir);
    Ok(())
}

/// Windows AV scanners and the search indexer briefly hold files open (sharing violation 32,
/// access denied 5, lock violation 33).
fn is_transient(e: &io::Error) -> bool {
    e.kind() == io::ErrorKind::PermissionDenied || matches!(e.raw_os_error(), Some(5 | 32 | 33))
}

#[cfg(unix)]
fn sync_dir(dir: &Path) {
    if let Ok(d) = File::open(dir) {
        let _ = d.sync_all();
    }
}

#[cfg(not(unix))]
fn sync_dir(_dir: &Path) {}

fn timestamp_suffix() -> String {
    chrono::Utc::now().format("%Y%m%dT%H%M%S%.3fZ").to_string()
}

// ---------------------------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------------------------

type Notifier = Box<dyn Fn(&str) + Send + Sync>;

/// File-backed store for settings, tabs, drafts and conversations.
pub struct Persistence {
    config_dir: PathBuf,
    data_dir: PathBuf,
    read_only: AtomicBool,
    notices: Mutex<Vec<String>>,
    /// Set once the first `load_workspace` drained the queued notices; later notices go
    /// straight to the notifier (the `APP_NOTICE` event).
    notifier: RwLock<Option<Notifier>>,
    notifier_active: AtomicBool,
    /// Lazily built conversation index (id → summary + file stamp).
    index: RwLock<Option<HashMap<String, IndexEntry>>>,
    /// Root files whose startup read failed: the next save must copy the old file aside first
    /// (CODE-8), never overwrite it with empty defaults.
    unread: Mutex<HashSet<PathBuf>>,
    /// Conversation ids deleted in this session; in-flight saves for them are ignored (SEC-17).
    deleted: Mutex<HashSet<String>>,
    /// Serialises conversation save vs delete so a delete cannot slip between the SEC-17 check
    /// and the file write.
    conv_lock: Mutex<()>,
}

impl std::fmt::Debug for Persistence {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Persistence")
            .field("config_dir", &self.config_dir)
            .field("data_dir", &self.data_dir)
            .field("read_only", &self.is_read_only())
            .finish_non_exhaustive()
    }
}

impl Persistence {
    /// Creates the directory layout. `config_dir` = `$APPCONFIG`, `data_dir` = `$APPLOCALDATA`.
    pub fn new(config_dir: impl Into<PathBuf>, data_dir: impl Into<PathBuf>) -> io::Result<Self> {
        let config_dir = config_dir.into();
        let data_dir = data_dir.into();
        fs::create_dir_all(&config_dir)?;
        for sub in DATA_SUBDIRS {
            fs::create_dir_all(data_dir.join(sub))?;
        }
        Ok(Self {
            config_dir,
            data_dir,
            read_only: AtomicBool::new(false),
            notices: Mutex::default(),
            notifier: RwLock::default(),
            notifier_active: AtomicBool::new(false),
            index: RwLock::default(),
            unread: Mutex::default(),
            deleted: Mutex::default(),
            conv_lock: Mutex::default(),
        })
    }

    pub fn trash_dir(&self) -> PathBuf {
        self.data_dir.join(TRASH_DIR)
    }

    pub fn conversations_index_path(&self) -> PathBuf {
        self.data_dir.join(CONVERSATIONS_INDEX_FILE)
    }

    pub fn config_dir(&self) -> &Path {
        &self.config_dir
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn settings_path(&self) -> PathBuf {
        self.config_dir.join(SETTINGS_FILE)
    }

    pub fn tabs_path(&self) -> PathBuf {
        self.data_dir.join(TABS_FILE)
    }

    pub fn prompts_path(&self) -> PathBuf {
        self.data_dir.join(PROMPTS_FILE)
    }

    pub fn conversations_dir(&self) -> PathBuf {
        self.data_dir.join(CONVERSATIONS_DIR)
    }

    pub fn logs_dir(&self) -> PathBuf {
        self.data_dir.join("logs")
    }

    fn startup_marker_path(&self) -> PathBuf {
        self.data_dir.join(STARTUP_MARKER_FILE)
    }

    /// Records that this launch is starting and queues a recovery notice when the previous
    /// launch never reached `ready` (renderer crash, blank window, killed process).
    pub fn note_startup_booting(&self) {
        let path = self.startup_marker_path();
        let previous = fs::read_to_string(&path).unwrap_or_default();
        let previous = previous.trim();
        if !previous.is_empty() && previous != "ready" {
            self.notice(
                "Slate did not finish starting last time. If a blank or stuck window returns, close Slate and relaunch with --safe-mode. See Settings > About to reset the WebView cache."
                    .to_string(),
            );
        }
        if let Err(e) = fs::write(&path, "booting") {
            log::warn!("could not write startup marker: {e}");
        }
    }

    /// Marks the current launch as ready; called by the renderer heartbeat.
    pub fn mark_startup_ready(&self) -> Result<(), AppError> {
        fs::write(self.startup_marker_path(), "ready")
            .map_err(|e| AppError::Io(format!("could not write startup marker: {e}")))
    }

    /// Marks a renderer boot failure so the next launch offers recovery guidance.
    pub fn mark_startup_failed(&self) {
        let _ = fs::write(self.startup_marker_path(), "error");
    }

    /// Queues a WebView2 cache/profile reset for the next launch (never touches conversations,
    /// settings, attachments, backups or workspace files).
    pub fn request_webview_cache_reset(&self) -> Result<(), AppError> {
        fs::write(self.data_dir.join(WEBVIEW_RESET_MARKER), "reset")
            .map_err(|e| AppError::Io(format!("could not queue WebView cache reset: {e}")))
    }

    /// Applies a queued reset before the webview is created. Only the `EBWebView` subfolder is
    /// removed; returns `true` when a reset was applied.
    pub fn apply_pending_webview_reset(&self) -> bool {
        let marker = self.data_dir.join(WEBVIEW_RESET_MARKER);
        if !marker.is_file() {
            return false;
        }
        let webview = self.data_dir.join("EBWebView");
        let applied = if webview.exists() {
            match fs::remove_dir_all(&webview) {
                Ok(()) => true,
                Err(e) => {
                    log::warn!(
                        "could not reset WebView cache at {}: {e}",
                        webview.display()
                    );
                    false
                }
            }
        } else {
            true
        };
        if applied {
            let _ = fs::remove_file(marker);
        }
        applied
    }

    pub fn conversation_path(&self, id: &str) -> Result<PathBuf, AppError> {
        validate_id(id)?;
        Ok(self.conversations_dir().join(format!("{id}.json")))
    }

    /// `true` when a file from a newer Slate was found: every save is refused.
    pub fn is_read_only(&self) -> bool {
        self.read_only.load(Ordering::Relaxed)
    }

    /// Scan the root files for a newer schema before any load path can migrate/rewrite an
    /// older sibling. This keeps read-only mode active for the whole startup load.
    pub fn check_newer_versions(&self) {
        let files = [
            (self.settings_path(), FileKind::Settings),
            (self.tabs_path(), FileKind::Tabs),
            (self.prompts_path(), FileKind::Prompts),
        ];
        for (path, kind) in files {
            let Ok(bytes) = fs::read(&path) else { continue };
            let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
                continue;
            };
            if !value.is_object() {
                continue;
            }
            let current = migrations::current_version(kind);
            let found = migrations::schema_version_of(&value);
            if found > current {
                self.read_only.store(true, Ordering::Relaxed);
                self.notice(format!(
                    "{} was written by a newer version of Slate (schema v{found}, this build knows v{current}). \
                     Slate opened read-only and will not save changes.",
                    file_label(&path)
                ));
            }
        }
    }

    /// Queue (or, after the first `take_notices`, emit) a user-facing notice.
    pub fn notice(&self, message: impl Into<String>) {
        let message = message.into();
        log::warn!("notice: {message}");
        // Serialize with `take_notices` so a notice cannot slip between the flag flip and
        // the initial drain and get lost.
        let mut queued = self.notices.lock().unwrap_or_else(|p| p.into_inner());
        if self.notifier_active.load(Ordering::SeqCst)
            && let Some(notify) = self
                .notifier
                .read()
                .unwrap_or_else(|p| p.into_inner())
                .as_ref()
        {
            drop(queued);
            notify(&message);
            return;
        }
        queued.push(message);
    }

    /// Drains queued notices (for `WorkspaceSnapshot.notices`).
    pub fn take_notices(&self) -> Vec<String> {
        let mut queued = self.notices.lock().unwrap_or_else(|p| p.into_inner());
        self.notifier_active.store(true, Ordering::SeqCst);
        std::mem::take(&mut *queued)
    }

    /// Route notices raised after the first `take_notices` to `notify` (the `APP_NOTICE`
    /// event); earlier ones stay queued for `WorkspaceSnapshot.notices`.
    pub fn set_notifier(&self, notify: impl Fn(&str) + Send + Sync + 'static) {
        *self.notifier.write().unwrap_or_else(|p| p.into_inner()) = Some(Box::new(notify));
    }

    fn ensure_writable(&self) -> Result<(), AppError> {
        if self.is_read_only() {
            Err(AppError::Migration(
                "this data was written by a newer version of Slate; changes are not saved until you update".into(),
            ))
        } else {
            Ok(())
        }
    }

    // --- root files -------------------------------------------------------------------------

    pub fn load_settings(&self) -> AppSettings {
        let mut settings: AppSettings = self.load_root(&self.settings_path(), FileKind::Settings);
        settings.sanitize_loaded();
        settings
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), AppError> {
        let mut s = settings.clone();
        s.schema_version = migrations::current_version(FileKind::Settings);
        self.save_root(&self.settings_path(), &s)
    }

    pub fn load_tabs(&self) -> TabsFile {
        self.load_root(&self.tabs_path(), FileKind::Tabs)
    }

    pub fn save_tabs(
        &self,
        tabs: &[ProjectTabState],
        active_tab_id: Option<&str>,
    ) -> Result<(), AppError> {
        // Preserve remembered folder->tab ids for closed folders, and record every open rooted
        // tab so reopening the same folder reuses its checkpoint/undo namespace (CODE-18).
        let mut folder_tabs = self.load_tabs().folder_tabs;
        folder_tabs.retain(|f| validate_id(&f.tab_id).is_ok() && !f.folder.is_empty());
        for t in tabs.iter().filter(|t| !t.workspace_root.is_empty()) {
            let same = |folder: &str| {
                folder == t.workspace_root
                    || (cfg!(windows) && folder.eq_ignore_ascii_case(&t.workspace_root))
            };
            if let Some(entry) = folder_tabs.iter_mut().find(|f| same(&f.folder)) {
                entry.folder = t.workspace_root.clone();
                entry.tab_id = t.id.clone();
            } else {
                folder_tabs.push(FolderTab {
                    folder: t.workspace_root.clone(),
                    tab_id: t.id.clone(),
                });
            }
        }
        self.save_root(
            &self.tabs_path(),
            &TabsFile {
                schema_version: migrations::current_version(FileKind::Tabs),
                tabs: tabs.to_vec(),
                active_tab_id: active_tab_id.map(str::to_owned),
                folder_tabs,
            },
        )
    }

    pub fn load_drafts(&self) -> HashMap<String, String> {
        self.load_root::<PromptsFile>(&self.prompts_path(), FileKind::Prompts)
            .drafts
    }

    pub fn save_drafts(&self, drafts: &HashMap<String, String>) -> Result<(), AppError> {
        let drafts = drafts
            .iter()
            .filter(|(_, v)| !v.is_empty())
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        self.save_root(
            &self.prompts_path(),
            &PromptsFile {
                schema_version: migrations::current_version(FileKind::Prompts),
                drafts,
            },
        )
    }

    fn save_root<T: Serialize>(&self, path: &Path, value: &T) -> Result<(), AppError> {
        self.ensure_writable()?;
        self.quarantine_unread(path)?;
        let bytes = serde_json::to_vec_pretty(value)?;
        write_atomic(path, &bytes)?;
        Ok(())
    }

    /// CODE-8: before saving over a root file whose startup read failed, keep the existing file
    /// as `<file>.unread-<time>`. If that copy fails the save is refused (the old data stays).
    fn quarantine_unread(&self, path: &Path) -> Result<(), AppError> {
        let was_unread = self
            .unread
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .contains(path);
        if !was_unread {
            return Ok(());
        }
        if path.exists() {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let target = path.with_file_name(format!("{name}.unread-{}", timestamp_suffix()));
            if let Err(e) = fs::copy(path, &target) {
                return Err(AppError::Io(format!(
                    "{} could not be read at startup and a backup copy could not be made ({e}); refusing to save over it",
                    file_label(path)
                )));
            }
            self.notice(format!(
                "{} could not be read at startup; the previous file was kept as {} before saving new data.",
                file_label(path),
                target
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default()
            ));
        }
        self.unread
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(path);
        Ok(())
    }

    /// Load a versioned root file; never fails (falls back to defaults with a notice).
    fn load_root<T>(&self, path: &Path, kind: FileKind) -> T
    where
        T: Default + Serialize + DeserializeOwned,
    {
        match self.read_versioned(path, kind) {
            Ok(None) => T::default(),
            Ok(Some(value)) => match from_json_with_defaults::<T>(value) {
                Ok(v) => v,
                Err(e) => {
                    self.quarantine(path, &format!("unexpected content ({e})"));
                    T::default()
                }
            },
            Err(ReadError::Newer(value)) => match from_json_with_defaults::<T>(value) {
                Ok(v) => v,
                Err(e) => {
                    // Never move a newer-version file aside: this build does not understand it,
                    // so leaving the original untouched preserves the user's data for a newer
                    // Slate to read after updating.
                    self.notice(format!(
                        "{} was written by a newer version of Slate and could not be read by this build ({e}); defaults were loaded and the file was left untouched.",
                        file_label(path)
                    ));
                    T::default()
                }
            },
            Err(ReadError::Corrupt(why)) => {
                self.quarantine(path, &why);
                T::default()
            }
            Err(ReadError::Io(e)) => {
                // Remember that this root file was not read (CODE-8): the next save copies the
                // existing file aside instead of overwriting it with defaults.
                self.unread
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .insert(path.to_path_buf());
                self.notice(format!(
                    "Could not read {}: {e}. Using defaults; the existing file is kept as a copy before any save.",
                    file_label(path)
                ));
                T::default()
            }
        }
    }

    /// Reads `path`, handles schema versions (backup + migrate + rewrite, or read-only) and
    /// returns the JSON value at the current version. `Ok(None)` when the file does not exist.
    fn read_versioned(&self, path: &Path, kind: FileKind) -> Result<Option<Value>, ReadError> {
        let bytes = match read_retry(path) {
            Ok(b) => b,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(ReadError::Io(e)),
        };
        let value: Value = serde_json::from_slice(&bytes)
            .map_err(|e| ReadError::Corrupt(format!("not valid JSON ({e})")))?;
        if !value.is_object() {
            return Err(ReadError::Corrupt("not a JSON object".into()));
        }
        let current = migrations::current_version(kind);
        let found = migrations::schema_version_of(&value);
        if found > current {
            if !self.read_only.swap(true, Ordering::Relaxed) {
                self.notice(format!(
                    "{} was written by a newer version of Slate (schema v{found}, this build knows v{current}). \
                     Slate opened read-only and will not save changes.",
                    file_label(path)
                ));
            }
            return Err(ReadError::Newer(value));
        }

        if found == current {
            return Ok(Some(value));
        }

        // Older: back up first, then migrate step by step and rewrite.
        let backup = backup_path(path, found);
        if let Err(e) = fs::copy(path, &backup) {
            // Without a backup we do not migrate in place; use the migrated value in memory only.
            log::warn!("could not back up {}: {e}", path.display());
            return migrations::migrate(kind, value, found)
                .map(Some)
                .map_err(|e| ReadError::Corrupt(e.to_string()));
        }
        let migrated = migrations::migrate(kind, value, found)
            .map_err(|e| ReadError::Corrupt(e.to_string()))?;
        if !self.is_read_only() {
            match serde_json::to_vec_pretty(&migrated) {
                Ok(bytes) => {
                    if let Err(e) = write_atomic(path, &bytes) {
                        log::warn!("could not rewrite migrated {}: {e}", path.display());
                    }
                }
                Err(e) => log::warn!("could not serialize migrated {}: {e}", path.display()),
            }
        }
        log::info!(
            "migrated {} from schema v{found} to v{current}",
            file_label(path)
        );
        Ok(Some(migrated))
    }

    /// Moves an unreadable file aside to `<file>.corrupt-<ts>` and queues a notice.
    fn quarantine(&self, path: &Path, why: &str) -> Option<PathBuf> {
        let name = path.file_name()?.to_string_lossy().into_owned();
        let target = path.with_file_name(format!("{name}.corrupt-{}", timestamp_suffix()));
        let moved = fs::rename(path, &target).is_ok();
        self.notice(if moved {
            format!(
                "{} could not be read ({why}). It was moved to {} and defaults were loaded.",
                file_label(path),
                target
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default()
            )
        } else {
            format!(
                "{} could not be read ({why}); defaults were loaded.",
                file_label(path)
            )
        });
        moved.then_some(target)
    }

    // --- conversations ----------------------------------------------------------------------

    /// Loads one conversation. A corrupt file is moved aside and reported as `Io`.
    pub fn load_conversation(&self, id: &str) -> Result<Conversation, AppError> {
        let path = self.conversation_path(id)?;
        let value = match self.read_versioned(&path, FileKind::Conversation) {
            Ok(Some(v)) => v,
            Ok(None) => return Err(AppError::Io(format!("conversation {id} not found"))),
            Err(ReadError::Newer(v)) => return self.load_newer_conversation(id, &path, v),
            Err(ReadError::Io(e)) => return Err(e.into()),
            Err(ReadError::Corrupt(why)) => {
                self.quarantine(&path, &why);
                self.index_remove(id);
                return Err(AppError::Io(format!(
                    "conversation {id} was unreadable and has been moved aside"
                )));
            }
        };
        match serde_json::from_value::<Conversation>(value) {
            Ok(c) => Ok(c),
            Err(e) => {
                self.quarantine(&path, &format!("unexpected content ({e})"));
                self.index_remove(id);
                Err(AppError::Io(format!(
                    "conversation {id} was unreadable and has been moved aside"
                )))
            }
        }
    }

    /// A conversation written by a newer Slate is read best-effort; if this build cannot parse
    /// it, the file is left untouched and a migration error is returned instead of quarantining.
    fn load_newer_conversation(
        &self,
        id: &str,
        _path: &Path,
        value: Value,
    ) -> Result<Conversation, AppError> {
        match serde_json::from_value::<Conversation>(value) {
            Ok(c) => Ok(c),
            Err(e) => {
                self.notice(format!(
                    "conversation {id} was written by a newer version of Slate and could not be read by this build ({e}); the file was left untouched."
                ));
                Err(AppError::Migration(format!(
                    "conversation {id} needs a newer version of Slate"
                )))
            }
        }
    }

    pub fn save_conversation(&self, conversation: &Conversation) -> Result<(), AppError> {
        self.ensure_writable()?;
        let _conv = self.conv_lock.lock().unwrap_or_else(|p| p.into_inner());
        let path = self.conversation_path(&conversation.id)?;
        // SEC-17: a conversation deleted while a reply was running must not be resurrected by
        // an in-flight save; saves for deleted ids are ignored for the rest of this session.
        if self
            .deleted
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .contains(&conversation.id)
        {
            return Ok(());
        }
        let mut c = conversation.clone();
        c.schema_version = migrations::current_version(FileKind::Conversation);
        let bytes = serde_json::to_vec(&c)?;
        write_atomic(&path, &bytes)?;
        let (size, modified_ms) = stat_stamp(&path);
        self.index_put(IndexEntry {
            summary: summarize(&c),
            size,
            modified_ms,
        });
        Ok(())
    }

    /// Deletes a conversation file (SEC-17: marks the id deleted first so in-flight saves are
    /// ignored; SURV-4: moves the chat JSON to the 30-day trash folder). Missing files are fine.
    pub fn delete_conversation(&self, id: &str) -> Result<(), AppError> {
        self.ensure_writable()?;
        let _conv = self.conv_lock.lock().unwrap_or_else(|p| p.into_inner());
        let path = self.conversation_path(id)?;
        self.deleted
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(id.to_string());
        match fs::metadata(&path) {
            Ok(md) if md.is_file() => {
                let trash = self.trash_dir();
                fs::create_dir_all(&trash)?;
                let name = format!(
                    "{}-{}.json",
                    id,
                    chrono::Utc::now().format("%Y%m%dT%H%M%S%.3fZ")
                );
                let target = trash.join(name);
                if fs::rename(&path, &target).is_err() {
                    // Different volume or transient lock: copy then remove.
                    fs::copy(&path, &target)?;
                    let _ = fs::remove_file(&path);
                }
            }
            _ => {}
        }
        self.index_remove(id);
        Ok(())
    }

    /// Removes trashed conversation files older than `max_age_days` (SURV-4: 30 days).
    pub fn prune_trash(&self, max_age_days: i64) -> u32 {
        let cutoff = chrono::Utc::now() - chrono::Duration::days(max_age_days.max(0));
        let cutoff_ms = cutoff.timestamp_millis();
        let Ok(entries) = fs::read_dir(self.trash_dir()) else {
            return 0;
        };
        let mut removed = 0;
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let modified_ms = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(i64::MAX);
            if modified_ms < cutoff_ms && fs::remove_file(&path).is_ok() {
                removed += 1;
            }
        }
        removed
    }

    /// Whether any conversation other than `except_id` references attachment `att_id`.
    pub fn other_conversation_uses_attachment(&self, att_id: &str, except_id: &str) -> bool {
        let Ok(entries) = fs::read_dir(self.conversations_dir()) else {
            return false;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if id == except_id || validate_id(id).is_err() {
                continue;
            }
            let Ok(bytes) = fs::read(&path) else {
                continue;
            };
            let Ok(c) = serde_json::from_slice::<Conversation>(&bytes) else {
                continue;
            };
            let used = c.messages.iter().any(|m| {
                m.attachment_ids.iter().any(|a| a == att_id)
                    || m.blocks.iter().any(|b| {
                        matches!(b, MessageBlock::ImageAttachment { attachment_id, .. } if attachment_id == att_id)
                    })
            });
            if used {
                return true;
            }
        }
        false
    }

    /// Summaries for one tab (`None` = all tabs): pinned first, then most recently updated.
    pub fn list_conversations(&self, tab_id: Option<&str>) -> Vec<ConversationSummary> {
        self.ensure_index();
        let index = self.index.read().unwrap_or_else(|p| p.into_inner());
        let mut out: Vec<ConversationSummary> = index
            .as_ref()
            .map(|m| {
                m.values()
                    .filter(|s| tab_id.is_none_or(|t| s.summary.tab_id == t))
                    .map(|s| s.summary.clone())
                    .collect()
            })
            .unwrap_or_default();
        out.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then_with(|| b.updated_at.cmp(&a.updated_at))
                .then_with(|| a.id.cmp(&b.id))
        });
        out
    }

    fn ensure_index(&self) {
        if self
            .index
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .is_some()
        {
            return;
        }
        let built = self.scan_conversations();
        let mut slot = self.index.write().unwrap_or_else(|p| p.into_inner());
        if slot.is_none() {
            *slot = Some(built);
        }
    }

    fn scan_conversations(&self) -> HashMap<String, IndexEntry> {
        let persisted = self.read_index_file();
        let mut map: HashMap<String, IndexEntry> = HashMap::new();
        let mut dirty = persisted.is_empty();
        let Ok(entries) = fs::read_dir(self.conversations_dir()) else {
            return map;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if validate_id(id).is_err() {
                continue;
            }
            let (size, modified_ms) = stat_stamp(&path);
            if let Some(old) = persisted.get(id)
                && old.size == size
                && old.modified_ms == modified_ms
            {
                map.insert(id.to_string(), old.clone());
                continue;
            }
            dirty = true;
            if let Ok(c) = self.load_conversation(id) {
                let (size, modified_ms) = stat_stamp(&path);
                map.insert(
                    c.id.clone(),
                    IndexEntry {
                        summary: summarize(&c),
                        size,
                        modified_ms,
                    },
                );
            }
        }
        if dirty || map.len() != persisted.len() {
            self.write_index_file(&map);
        }
        map
    }

    fn read_index_file(&self) -> HashMap<String, IndexEntry> {
        let path = self.conversations_index_path();
        let Ok(bytes) = fs::read(&path) else {
            return HashMap::new();
        };
        match serde_json::from_slice::<IndexFile>(&bytes) {
            Ok(f) if f.schema_version == 1 => f.entries,
            _ => HashMap::new(),
        }
    }

    fn write_index_file(&self, map: &HashMap<String, IndexEntry>) {
        let file = IndexFile {
            schema_version: 1,
            entries: map.clone(),
        };
        if let Ok(bytes) = serde_json::to_vec(&file) {
            let _ = write_atomic(&self.conversations_index_path(), &bytes);
        }
    }

    fn index_put(&self, entry: IndexEntry) {
        let mut slot = self.index.write().unwrap_or_else(|p| p.into_inner());
        if let Some(m) = slot.as_mut() {
            m.insert(entry.summary.id.clone(), entry);
            let snapshot = m.clone();
            drop(slot);
            self.write_index_file(&snapshot);
        } else {
            drop(slot);
            let mut persisted = self.read_index_file();
            persisted.insert(entry.summary.id.clone(), entry);
            self.write_index_file(&persisted);
        }
    }

    fn index_remove(&self, id: &str) {
        let mut slot = self.index.write().unwrap_or_else(|p| p.into_inner());
        if let Some(m) = slot.as_mut() {
            m.remove(id);
            let snapshot = m.clone();
            drop(slot);
            self.write_index_file(&snapshot);
        } else {
            drop(slot);
            let mut persisted = self.read_index_file();
            if persisted.remove(id).is_some() {
                self.write_index_file(&persisted);
            }
        }
    }
}

/// Shared handle used by commands.
pub type SharedPersistence = Arc<Persistence>;

enum ReadError {
    Io(io::Error),
    Corrupt(String),
    Newer(Value),
}

/// Reads `path` with the same short retry loop used for atomic writes (Windows AV/indexer locks).
/// `NotFound` is returned immediately as `NotFound` (the caller treats it as a missing file).
fn read_retry(path: &Path) -> io::Result<Vec<u8>> {
    let mut attempt = 0u32;
    loop {
        match fs::read(path) {
            Ok(b) => return Ok(b),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Err(e),
            Err(e) if attempt + 1 < READ_ATTEMPTS && is_transient(&e) => {
                attempt += 1;
                std::thread::sleep(Duration::from_millis(15 * u64::from(attempt)));
            }
            Err(e) => return Err(e),
        }
    }
}

fn backup_path(path: &Path, version: u32) -> PathBuf {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    path.with_file_name(format!("{name}.bak-v{version}"))
}

fn file_label(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string())
}

/// Ids used as file names: 1–128 chars of `[A-Za-z0-9_-]` (no dots, separators or `..`).
pub fn validate_id(id: &str) -> Result<(), AppError> {
    let ok = !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok {
        Ok(())
    } else {
        Err(AppError::Config(format!(
            "invalid id `{}`",
            id.chars().take(40).collect::<String>()
        )))
    }
}

/// Builds the list row for a conversation: preview = start of the last text block.
pub fn summarize(c: &Conversation) -> ConversationSummary {
    let last_text = c.messages.iter().rev().find_map(|m| {
        m.blocks.iter().rev().find_map(|b| match b {
            MessageBlock::Text { content, .. } if !content.trim().is_empty() => {
                Some(content.as_str())
            }
            _ => None,
        })
    });
    let preview = last_text
        .map(|t| {
            let flat = t.split_whitespace().collect::<Vec<_>>().join(" ");
            let mut p: String = flat.chars().take(PREVIEW_CHARS).collect();
            if flat.chars().count() > PREVIEW_CHARS {
                p.push('…');
            }
            p
        })
        .unwrap_or_default();
    let status = c.messages.last().and_then(|m| match m.status {
        MessageStatus::Complete => None,
        MessageStatus::Stopped => Some("stopped".to_string()),
        MessageStatus::Error => Some("error".to_string()),
    });
    ConversationSummary {
        id: c.id.clone(),
        tab_id: c.tab_id.clone(),
        title: c.title.clone(),
        updated_at: c.updated_at.clone(),
        pinned: c.pinned,
        preview,
        status,
        workspace_root: c.workspace_root.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_reject_traversal() {
        assert!(validate_id("c-1_A").is_ok());
        for bad in ["", "..", "a/b", "a\\b", "a.b", "a b", &"x".repeat(129)] {
            assert!(validate_id(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn backup_name() {
        assert_eq!(
            backup_path(Path::new("/x/settings.json"), 1),
            PathBuf::from("/x/settings.json.bak-v1")
        );
    }

    #[test]
    fn startup_marker_queues_recovery_notice_after_unclean_boot() {
        let tmp = tempfile::tempdir().unwrap();
        let cfg = tmp.path().join("config");
        let data = tmp.path().join("data");
        let p = Persistence::new(&cfg, &data).unwrap();
        p.note_startup_booting();
        assert!(p.take_notices().is_empty(), "first launch has no notice");
        p.note_startup_booting();
        let notices = p.take_notices();
        assert_eq!(notices.len(), 1);
        assert!(notices[0].contains("--safe-mode"));
        p.mark_startup_ready().unwrap();
        p.note_startup_booting();
        assert!(
            p.take_notices().is_empty(),
            "clean ready launch has no notice"
        );
    }

    #[test]
    fn webview_reset_removes_only_ebwebview_cache() {
        let tmp = tempfile::tempdir().unwrap();
        let cfg = tmp.path().join("config");
        let data = tmp.path().join("data");
        let p = Persistence::new(&cfg, &data).unwrap();
        std::fs::create_dir_all(data.join("EBWebView").join("Cache")).unwrap();
        std::fs::write(data.join("EBWebView").join("Cache").join("x"), b"cache").unwrap();
        std::fs::write(data.join("conversations").join("keep.json"), b"{}").unwrap();
        std::fs::write(data.join("settings.json"), b"{}").unwrap();
        assert!(!p.apply_pending_webview_reset());
        p.request_webview_cache_reset().unwrap();
        assert!(p.apply_pending_webview_reset());
        assert!(!data.join("EBWebView").exists());
        assert!(data.join("conversations").join("keep.json").is_file());
        assert!(data.join("settings.json").is_file());
        assert!(!p.apply_pending_webview_reset(), "marker is consumed once");
    }
}
