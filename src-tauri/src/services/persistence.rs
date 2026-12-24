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

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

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
/// Subdirectories of `$APPLOCALDATA` created on start.
pub const DATA_SUBDIRS: &[&str] = &[CONVERSATIONS_DIR, "snapshots", "attachments", "logs"];

const TEMP_PREFIX: &str = ".slate-tmp-";
const PERSIST_ATTEMPTS: u32 = 8;
const PREVIEW_CHARS: usize = 140;

/// `tabs.json`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TabsFile {
    pub schema_version: u32,
    pub tabs: Vec<ProjectTabState>,
    /// Active tab id; optional so v1 files written before restore-last default to the first tab.
    pub active_tab_id: Option<String>,
}

impl Default for TabsFile {
    fn default() -> Self {
        Self {
            schema_version: WORKSPACE_SCHEMA_VERSION,
            tabs: Vec::new(),
            active_tab_id: None,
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
    /// Lazily built conversation index (id → summary).
    index: RwLock<Option<HashMap<String, ConversationSummary>>>,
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
        })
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
        self.save_root(
            &self.tabs_path(),
            &TabsFile {
                schema_version: migrations::current_version(FileKind::Tabs),
                tabs: tabs.to_vec(),
                active_tab_id: active_tab_id.map(str::to_owned),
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
        let bytes = serde_json::to_vec_pretty(value)?;
        write_atomic(path, &bytes)?;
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
                self.notice(format!(
                    "Could not read {}: {e}. Using defaults.",
                    file_label(path)
                ));
                T::default()
            }
        }
    }

    /// Reads `path`, handles schema versions (backup + migrate + rewrite, or read-only) and
    /// returns the JSON value at the current version. `Ok(None)` when the file does not exist.
    fn read_versioned(&self, path: &Path, kind: FileKind) -> Result<Option<Value>, ReadError> {
        let bytes = match fs::read(path) {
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
        let path = self.conversation_path(&conversation.id)?;
        let mut c = conversation.clone();
        c.schema_version = migrations::current_version(FileKind::Conversation);
        let bytes = serde_json::to_vec(&c)?;
        write_atomic(&path, &bytes)?;
        self.index_put(summarize(&c));
        Ok(())
    }

    /// Deletes a conversation file. Missing files are fine (idempotent).
    pub fn delete_conversation(&self, id: &str) -> Result<(), AppError> {
        self.ensure_writable()?;
        let path = self.conversation_path(id)?;
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
        self.index_remove(id);
        Ok(())
    }

    /// Summaries for one tab (`None` = all tabs): pinned first, then most recently updated.
    pub fn list_conversations(&self, tab_id: Option<&str>) -> Vec<ConversationSummary> {
        self.ensure_index();
        let index = self.index.read().unwrap_or_else(|p| p.into_inner());
        let mut out: Vec<ConversationSummary> = index
            .as_ref()
            .map(|m| {
                m.values()
                    .filter(|s| tab_id.is_none_or(|t| s.tab_id == t))
                    .cloned()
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

    fn scan_conversations(&self) -> HashMap<String, ConversationSummary> {
        let mut map = HashMap::new();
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
            if let Ok(c) = self.load_conversation(id) {
                map.insert(c.id.clone(), summarize(&c));
            }
        }
        map
    }

    fn index_put(&self, summary: ConversationSummary) {
        if let Some(m) = self
            .index
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .as_mut()
        {
            m.insert(summary.id.clone(), summary);
        }
    }

    fn index_remove(&self, id: &str) {
        if let Some(m) = self
            .index
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .as_mut()
        {
            m.remove(id);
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
}
