//! Debounced workspace watcher (Task 2.1): one `notify` watcher per tab, events mapped to
//! four kinds and delivered to a sink (a Tauri `Channel` in the command).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use dashmap::DashMap;
use notify::{EventKind, RecursiveMode, event::ModifyKind};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};
use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::services::workspace::ALWAYS_SKIP;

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
type Watcher = Debouncer<notify::RecommendedWatcher, RecommendedCache>;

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
    let mut debouncer = new_debouncer(DEBOUNCE, None, move |res: DebounceEventResult| {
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
                        .is_some_and(|n| ALWAYS_SKIP.contains(&n))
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
    })
    .map_err(|e| AppError::Io(format!("cannot start file watcher: {e}")))?;
    debouncer
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| AppError::Io(format!("cannot watch {}: {e}", root.display())))?;
    Ok(debouncer)
}
