//! Debounced workspace watcher (Task 2.1): one `notify` watcher per tab, events mapped to
//! four kinds and delivered to a sink (a Tauri `Channel` in the command).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use dashmap::DashMap;
use notify::{EventKind, RecursiveMode, event::ModifyKind};
use notify_debouncer_full::{Config, DebounceEventResult, Debouncer, NoCache, new_debouncer_opt};
use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::services::workspace::{extra_skip_names, is_user_home, should_skip_entry_name};

pub const DEBOUNCE: Duration = Duration::from_millis(150);

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FsChangeKind {
    Created,
    Modified,
    Removed,
    Renamed,
}

/// One debounced change. `path` is workspace-relative with `/`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FsChange {
    pub kind: FsChangeKind,
    pub path: String,
}

type Sink = Arc<dyn Fn(Vec<FsChange>) + Send + Sync>;
/// SPEED-5: `NoCache` avoids building an in-memory file-id map of the whole project up front.
type Watcher = Debouncer<notify::RecommendedWatcher, NoCache>;

static WATCHERS: LazyLock<DashMap<String, Watcher>> = LazyLock::new(DashMap::new);

/// Starts (replacing any previous) the watcher for `tab_id`.
pub fn watch(tab_id: &str, root: &Path, sink: Sink) -> Result<(), AppError> {
    let w = start(root, sink)?;
    WATCHERS.insert(tab_id.to_string(), w);
    Ok(())
}

/// Stops the watcher of `tab_id`. Idempotent.
pub fn unwatch(tab_id: &str) {
    WATCHERS.remove(tab_id);
}

/// Starts a watcher on `root`; drop the returned value to stop it.
pub fn start(root: &Path, sink: Sink) -> Result<Watcher, AppError> {
    let root_buf: PathBuf = root.to_path_buf();
    let skip_home = is_user_home(root);
    let extra_skip = extra_skip_names(root);
    // SPEED-5: lightweight NoCache debouncer instead of the default full file-id cache.
    let config = Config::default().with_timeout(DEBOUNCE);
    let closure_skip = extra_skip.clone();
    let mut debouncer = new_debouncer_opt::<_, notify::RecommendedWatcher, NoCache>(
        config,
        move |res: DebounceEventResult| {
            let Ok(events) = res else { return };
            let mut seen = HashSet::new();
            let mut out = Vec::new();
            for ev in events {
                let kind = match ev.kind {
                    EventKind::Create(_) => FsChangeKind::Created,
                    EventKind::Remove(_) => FsChangeKind::Removed,
                    EventKind::Modify(ModifyKind::Name(_)) => FsChangeKind::Renamed,
                    EventKind::Modify(_) => FsChangeKind::Modified,
                    _ => continue,
                };
                for p in &ev.paths {
                    let Ok(rel) = p.strip_prefix(&root_buf) else {
                        continue;
                    };
                    if rel.components().any(|c| {
                        c.as_os_str()
                            .to_str()
                            .is_some_and(|n| should_skip_entry_name(n, skip_home, &closure_skip))
                    }) {
                        continue;
                    }
                    let change = FsChange {
                        kind,
                        path: rel.to_string_lossy().replace('\\', "/"),
                    };
                    if seen.insert(change.clone()) {
                        out.push(change);
                    }
                }
            }
            if !out.is_empty() {
                sink(out);
            }
        },
        NoCache::new(),
    )
    .map_err(|e| AppError::Io(format!("cannot start file watcher: {e}")))?;
    if skip_home {
        // Watching the whole profile recursively registers OS watches inside AppData, browser
        // profiles and caches. Watch the profile top level plus only non-skipped subdirectories.
        debouncer
            .watch(root, RecursiveMode::NonRecursive)
            .map_err(|e| AppError::Io(format!("cannot watch {}: {e}", root.display())))?;
        if let Ok(entries) = std::fs::read_dir(root) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if should_skip_entry_name(&name, true, &extra_skip) {
                    continue;
                }
                let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
                if is_dir {
                    let path = entry.path();
                    if let Err(e) = debouncer.watch(&path, RecursiveMode::Recursive) {
                        log::warn!("home watcher skipped {}: {e}", path.display());
                    }
                }
            }
        }
    } else {
        debouncer
            .watch(root, RecursiveMode::Recursive)
            .map_err(|e| AppError::Io(format!("cannot watch {}: {e}", root.display())))?;
    }
    Ok(debouncer)
}
