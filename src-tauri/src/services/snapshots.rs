//! Pre-edit snapshots, change records and file / hunk / session revert (Task 2.3, decision D-6:
//! edits apply immediately, review means keep or revert).
//!
//! Flow of an agent write (`apply_write` / `apply_edit`, used only by the agent tools):
//! 1. the path goes through the tab's [`Sandbox`] (`Intent::Create` / `Intent::Write`),
//! 2. the original bytes are copied (fsync) to `<snapshots>/<tabId>/<millis>_<sha256>`,
//! 3. the new bytes replace the file atomically,
//! 4. a [`FileChangeRecord`] (with line hunks) is appended to `<snapshots>/<tabId>/changes.json`
//!    (atomic replace) together with the internal bookkeeping (post hash, reverted hunks).
//!
//! Reverts never trust the webview: they re-resolve the path through the sandbox, check the
//! file still matches what the record expects (typed `AppError::Conflict` otherwise, nothing is
//! written) and verify the snapshot bytes against their hash.
//!
//! All file access to workspace files goes through the small [`io`] adapter at the bottom of
//! this file, so moving to handle-based sandbox opens only touches that module.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::AppError;
use crate::models::{DiffHunk, DiffLine, DiffLineKind, FileChangeRecord};
use crate::services::persistence::{validate_id, write_atomic};
use crate::services::workspace::{Intent, Sandbox, looks_binary};

/// Files above this size are neither snapshotted nor written (the write is refused).
pub const MAX_SNAPSHOT_BYTES: u64 = 64 * 1024 * 1024;
/// Above this size (either side) or for binary / non-UTF-8 content no hunks are computed;
/// whole-file revert still works from the snapshot.
pub const MAX_DIFF_BYTES: usize = 2 * 1024 * 1024;
/// Unified-diff context lines around each change.
pub const CONTEXT_LINES: usize = 3;
/// LCS table cells allowed before the diff falls back to one replace-all hunk.
const MAX_LCS_CELLS: usize = 4_000_000;
const CHANGES_FILE: &str = "changes.json";
const SCHEMA_VERSION: u32 = 1;

/// Who is writing: the agent loop passes this on every call.
#[derive(Clone, Debug)]
pub struct ChangeCtx {
    pub tab_id: String,
    pub conversation_id: String,
    pub tool_call_id: Option<String>,
}

/// Persisted form of one change (the public face is [`FileChangeRecord`]).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct StoredChange {
    record: FileChangeRecord,
    tool_call_id: Option<String>,
    existed_before: bool,
    /// sha256 of the file after the write.
    post_hash: String,
    /// sha256 the file is expected to have now ("" = missing). Moves with every revert.
    current_hash: String,
    reverted_hunks: Vec<bool>,
    reverted: bool,
    /// Why no hunks were computed (binary, too large), if so.
    diff_skipped: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangeFile {
    schema_version: u32,
    changes: Vec<StoredChange>,
}

/// Owns `<app data>/snapshots`. One mutex serialises all mutations (writes and reverts).
#[derive(Debug)]
pub struct SnapshotStore {
    root: PathBuf,
    lock: Mutex<()>,
}

impl SnapshotStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn tab_dir(&self, tab_id: &str) -> Result<PathBuf, AppError> {
        validate_id(tab_id)?;
        Ok(self.root.join(tab_id))
    }

    fn load(&self, tab_id: &str) -> Result<ChangeFile, AppError> {
        let path = self.tab_dir(tab_id)?.join(CHANGES_FILE);
        match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|e| AppError::Io(format!("change log is corrupt: {e}"))),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(ChangeFile {
                schema_version: SCHEMA_VERSION,
                changes: Vec::new(),
            }),
            Err(e) => Err(e.into()),
        }
    }

    fn save(&self, tab_id: &str, file: &ChangeFile) -> Result<(), AppError> {
        let path = self.tab_dir(tab_id)?.join(CHANGES_FILE);
        let bytes = serde_json::to_vec(file)?;
        write_atomic(&path, &bytes)?;
        Ok(())
    }

    // -----------------------------------------------------------------------------------------
    // Writes (agent tools only)
    // -----------------------------------------------------------------------------------------

    /// Writes `content` to `path` (created if missing) after snapshotting the original.
    pub fn apply_write(
        &self,
        sb: &Sandbox,
        ctx: &ChangeCtx,
        path: &str,
        content: &[u8],
    ) -> Result<FileChangeRecord, AppError> {
        self.apply_with(sb, ctx, path, |_| Ok(content.to_vec()))
    }

    /// Replaces the single occurrence of `target` in the existing text file `path`.
    /// 0 or 2+ matches (or an empty target) is an error and the file stays untouched.
    pub fn apply_edit(
        &self,
        sb: &Sandbox,
        ctx: &ChangeCtx,
        path: &str,
        target: &str,
        replacement: &str,
    ) -> Result<FileChangeRecord, AppError> {
        if target.is_empty() {
            return Err(AppError::Config("edit target is empty".into()));
        }
        self.apply_with(sb, ctx, path, |old| {
            let old = old.ok_or_else(|| AppError::Config(format!("{path} does not exist")))?;
            let text = std::str::from_utf8(old)
                .map_err(|_| AppError::Config(format!("{path} is not UTF-8 text")))?;
            match text.matches(target).count() {
                1 => Ok(text.replacen(target, replacement, 1).into_bytes()),
                0 => Err(AppError::Config(format!(
                    "edit target was not found in {path}"
                ))),
                n => Err(AppError::Config(format!(
                    "edit target matches {n} places in {path}; add more surrounding context"
                ))),
            }
        })
    }

    fn apply_with(
        &self,
        sb: &Sandbox,
        ctx: &ChangeCtx,
        path: &str,
        produce: impl FnOnce(Option<&[u8]>) -> Result<Vec<u8>, AppError>,
    ) -> Result<FileChangeRecord, AppError> {
        validate_id(&ctx.tab_id)?;
        validate_id(&ctx.conversation_id)?;
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());

        let target = io::resolve_for_write(sb, path)?;
        let old = io::read_existing(&target, MAX_SNAPSHOT_BYTES)?;
        let new = produce(old.as_deref())?;
        if new.len() as u64 > MAX_SNAPSHOT_BYTES {
            return Err(AppError::Config(format!(
                "refusing to write {} MiB (limit {} MiB)",
                new.len() >> 20,
                MAX_SNAPSHOT_BYTES >> 20
            )));
        }

        let pre_hash = old.as_deref().map(sha256_hex).unwrap_or_default();
        let post_hash = sha256_hex(&new);
        let record_path = target
            .rel
            .as_ref()
            .map(|r| normalize_record_path(&r.to_string_lossy()))
            .unwrap_or_else(|| normalize_record_path(&target.abs.to_string_lossy()));
        let mut record = FileChangeRecord {
            id: uuid::Uuid::new_v4().to_string(),
            tab_id: ctx.tab_id.clone(),
            conversation_id: ctx.conversation_id.clone(),
            file_path: record_path,
            snapshot_path: String::new(),
            pre_edit_hash: pre_hash.clone(),
            timestamp: chrono::Utc::now().to_rfc3339(),
            hunks: Vec::new(),
        };
        if old.as_deref() == Some(new.as_slice()) {
            // Nothing changed: no snapshot, nothing to revert, nothing persisted.
            return Ok(record);
        }

        let diff_skipped = diff_skip_reason(old.as_deref(), &new);
        if diff_skipped.is_none() {
            record.hunks = diff_hunks(
                &String::from_utf8_lossy(old.as_deref().unwrap_or_default()),
                &String::from_utf8_lossy(&new),
            );
        }

        let tab_dir = self.tab_dir(&ctx.tab_id)?;
        if let Some(old) = old.as_deref() {
            record.snapshot_path = self
                .store_snapshot(&tab_dir, &pre_hash, old)?
                .to_string_lossy()
                .into_owned();
        }

        io::write_bytes(&target, &new)?;

        let mut file = self.load(&ctx.tab_id).unwrap_or_default();
        file.schema_version = SCHEMA_VERSION;
        file.changes.push(StoredChange {
            record: record.clone(),
            tool_call_id: ctx.tool_call_id.clone(),
            existed_before: old.is_some(),
            post_hash: post_hash.clone(),
            current_hash: post_hash,
            reverted_hunks: vec![false; record.hunks.len()],
            reverted: false,
            diff_skipped,
        });
        if let Err(e) = self.save(&ctx.tab_id, &file) {
            // Keep the invariant "every write has a record": undo the write.
            let _ = match old.as_deref() {
                Some(bytes) => io::write_bytes(&target, bytes),
                None => io::remove(&target),
            };
            return Err(e);
        }
        Ok(record)
    }

    /// Copies `bytes` to `<tab_dir>/<millis>_<sha>` (fsync) unless the same content is already
    /// stored, and returns the path.
    fn store_snapshot(&self, tab_dir: &Path, sha: &str, bytes: &[u8]) -> Result<PathBuf, AppError> {
        fs::create_dir_all(tab_dir)?;
        let suffix = format!("_{sha}");
        if let Ok(rd) = fs::read_dir(tab_dir) {
            for e in rd.flatten() {
                if e.file_name().to_string_lossy().ends_with(&suffix) {
                    return Ok(e.path());
                }
            }
        }
        let path = tab_dir.join(snapshot_file_name(
            chrono::Utc::now().timestamp_millis(),
            sha,
        ));
        write_atomic(&path, bytes)?;
        Ok(path)
    }

    fn read_snapshot(&self, tab_id: &str, stored: &StoredChange) -> Result<Vec<u8>, AppError> {
        // Only the file name of the stored path is used: the folder is always ours.
        let name = Path::new(&stored.record.snapshot_path)
            .file_name()
            .ok_or_else(|| AppError::Io("change has no snapshot".into()))?;
        let bytes = fs::read(self.tab_dir(tab_id)?.join(name))
            .map_err(|e| AppError::Io(format!("snapshot is missing: {e}")))?;
        if sha256_hex(&bytes) != stored.record.pre_edit_hash {
            return Err(AppError::Io("snapshot does not match its hash".into()));
        }
        Ok(bytes)
    }

    // -----------------------------------------------------------------------------------------
    // Queries and reverts
    // -----------------------------------------------------------------------------------------

    /// Changes of a tab (optionally one conversation), oldest first. Fully reverted changes
    /// are left out; hunk indices of the rest stay stable.
    pub fn list_changes(
        &self,
        tab_id: &str,
        conversation_id: Option<&str>,
    ) -> Result<Vec<FileChangeRecord>, AppError> {
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        Ok(self
            .load(tab_id)?
            .changes
            .into_iter()
            .filter(|c| !c.reverted)
            .filter(|c| conversation_id.is_none_or(|id| c.record.conversation_id == id))
            .map(|c| c.record)
            .collect())
    }

    /// Restores the whole file to its pre-edit state (deletes it if the agent created it).
    pub fn revert_file(&self, sb: &Sandbox, tab_id: &str, change_id: &str) -> Result<(), AppError> {
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        let mut file = self.load(tab_id)?;
        let idx = find_change(&file, change_id)?;
        self.revert_whole(sb, tab_id, &mut file.changes[idx])?;
        self.save(tab_id, &file)
    }

    /// Reverts one hunk, leaving the other hunks of the change in place. Conflict (nothing
    /// written) if the file no longer contains the hunk's lines.
    pub fn revert_hunk(
        &self,
        sb: &Sandbox,
        tab_id: &str,
        change_id: &str,
        hunk_index: usize,
    ) -> Result<(), AppError> {
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        let mut file = self.load(tab_id)?;
        let idx = find_change(&file, change_id)?;
        let ch = &mut file.changes[idx];
        if ch.reverted {
            return Err(AppError::Conflict(
                "this change was already reverted".into(),
            ));
        }
        if hunk_index >= ch.record.hunks.len() {
            return Err(match &ch.diff_skipped {
                Some(why) => AppError::Config(format!(
                    "no hunks for this change ({why}); revert the whole file"
                )),
                None => AppError::Config(format!("hunk {hunk_index} does not exist")),
            });
        }
        if ch.reverted_hunks[hunk_index] {
            return Err(AppError::Conflict("this hunk was already reverted".into()));
        }
        let target = io::resolve_for_write(sb, &ch.record.file_path)?;
        let cur = io::read_existing(&target, MAX_SNAPSHOT_BYTES)?.ok_or_else(|| {
            AppError::Conflict(format!("{} no longer exists", ch.record.file_path))
        })?;
        let text = std::str::from_utf8(&cur)
            .map_err(|_| AppError::Conflict("the file is no longer UTF-8 text".into()))?;
        let delta: i64 = ch
            .record
            .hunks
            .iter()
            .zip(&ch.reverted_hunks)
            .take(hunk_index)
            .filter(|(_, done)| **done)
            .map(|(h, _)| i64::from(h.old_lines) - i64::from(h.new_lines))
            .sum();
        let out = revert_hunk_text(text, &ch.record.hunks[hunk_index], delta)?;
        io::write_bytes(&target, out.as_bytes())?;
        ch.current_hash = sha256_hex(out.as_bytes());
        ch.reverted_hunks[hunk_index] = true;
        if ch.reverted_hunks.iter().all(|d| *d) {
            ch.reverted = true;
        }
        self.save(tab_id, &file)
    }

    /// Reverts every open change of a conversation, newest first. Stops at the first
    /// conflict (earlier reverts stay done; the error names the file).
    pub fn revert_session(
        &self,
        sb: &Sandbox,
        tab_id: &str,
        conversation_id: &str,
    ) -> Result<(), AppError> {
        validate_id(conversation_id)?;
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        let mut file = self.load(tab_id)?;
        let mut result = Ok(());
        for i in (0..file.changes.len()).rev() {
            let ch = &mut file.changes[i];
            if ch.reverted || ch.record.conversation_id != conversation_id {
                continue;
            }
            if let Err(e) = self.revert_whole(sb, tab_id, ch) {
                result = Err(e);
                break;
            }
        }
        // Persist what did get reverted, even on a conflict further back.
        self.save(tab_id, &file)?;
        result
    }

    fn revert_whole(
        &self,
        sb: &Sandbox,
        tab_id: &str,
        ch: &mut StoredChange,
    ) -> Result<(), AppError> {
        if ch.reverted {
            return Err(AppError::Conflict(
                "this change was already reverted".into(),
            ));
        }
        let target = io::resolve_for_write(sb, &ch.record.file_path)?;
        let cur = io::read_existing(&target, MAX_SNAPSHOT_BYTES)?;
        let cur_hash = cur.as_deref().map(sha256_hex).unwrap_or_default();
        if cur_hash != ch.current_hash {
            return Err(AppError::Conflict(format!(
                "{} changed since the edit; revert hunks or restore it by hand",
                ch.record.file_path
            )));
        }
        if ch.existed_before {
            let original = self.read_snapshot(tab_id, ch)?;
            io::write_bytes(&target, &original)?;
            ch.current_hash = ch.record.pre_edit_hash.clone();
        } else {
            if cur.is_some() {
                io::remove(&target)?;
            }
            ch.current_hash = String::new();
        }
        ch.reverted = true;
        ch.reverted_hunks.iter_mut().for_each(|d| *d = true);
        Ok(())
    }
}

fn find_change(file: &ChangeFile, change_id: &str) -> Result<usize, AppError> {
    file.changes
        .iter()
        .position(|c| c.record.id == change_id)
        .ok_or_else(|| AppError::Config(format!("unknown change `{change_id}`")))
}

// ---------------------------------------------------------------------------------------------
// Pure helpers (unit-tested, including Windows path shapes)
// ---------------------------------------------------------------------------------------------

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// `<millis>_<sha256>`
pub fn snapshot_file_name(millis: i64, sha: &str) -> String {
    format!("{millis}_{sha}")
}

/// Splits a snapshot file name back into `(millis, sha)`.
pub fn parse_snapshot_name(name: &str) -> Option<(i64, &str)> {
    let (ts, sha) = name.split_once('_')?;
    let ok = sha.len() == 64 && sha.bytes().all(|b| b.is_ascii_hexdigit());
    ok.then(|| ts.parse().ok()).flatten().map(|t| (t, sha))
}

/// Stable, platform-independent form of a path for change records: forward slashes, no `\\?\`
/// prefix, no leading `./`. (Windows `src\a.ts` and `\\?\C:\ws\src\a.ts` both normalise.)
pub fn normalize_record_path(raw: &str) -> String {
    let s = raw.strip_prefix(r"\\?\").unwrap_or(raw).replace('\\', "/");
    let mut s = s.as_str();
    while let Some(rest) = s.strip_prefix("./") {
        s = rest;
    }
    s.to_string()
}

fn diff_skip_reason(old: Option<&[u8]>, new: &[u8]) -> Option<String> {
    let old = old.unwrap_or_default();
    if looks_binary(old) || looks_binary(new) {
        return Some("binary file".into());
    }
    if old.len() > MAX_DIFF_BYTES || new.len() > MAX_DIFF_BYTES {
        return Some("file too large to diff".into());
    }
    if std::str::from_utf8(old).is_err() || std::str::from_utf8(new).is_err() {
        return Some("not UTF-8 text".into());
    }
    None
}

#[derive(Clone, Copy)]
struct Op<'a> {
    kind: DiffLineKind,
    text: &'a str,
}

/// Line ops from `old` to `new` (common prefix/suffix trimmed, LCS in the middle).
fn diff_ops<'a>(old: &[&'a str], new: &[&'a str]) -> Vec<Op<'a>> {
    let pre = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let max_suf = old.len().min(new.len()) - pre;
    let suf = old
        .iter()
        .rev()
        .zip(new.iter().rev())
        .take(max_suf)
        .take_while(|(a, b)| a == b)
        .count();
    let (om, nm) = (&old[pre..old.len() - suf], &new[pre..new.len() - suf]);

    let mut ops: Vec<Op> = old[..pre]
        .iter()
        .map(|t| Op {
            kind: DiffLineKind::Context,
            text: t,
        })
        .collect();
    if om.len().saturating_mul(nm.len()) > MAX_LCS_CELLS {
        ops.extend(om.iter().map(|t| Op {
            kind: DiffLineKind::Remove,
            text: t,
        }));
        ops.extend(nm.iter().map(|t| Op {
            kind: DiffLineKind::Add,
            text: t,
        }));
    } else {
        let (n, m) = (om.len(), nm.len());
        // lcs[i][j] = LCS length of om[i..], nm[j..]
        let w = m + 1;
        let mut lcs = vec![0u32; (n + 1) * w];
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                lcs[i * w + j] = if om[i] == nm[j] {
                    lcs[(i + 1) * w + j + 1] + 1
                } else {
                    lcs[(i + 1) * w + j].max(lcs[i * w + j + 1])
                };
            }
        }
        let (mut i, mut j) = (0, 0);
        while i < n || j < m {
            if i < n && j < m && om[i] == nm[j] {
                ops.push(Op {
                    kind: DiffLineKind::Context,
                    text: om[i],
                });
                i += 1;
                j += 1;
            } else if i < n && (j >= m || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
                ops.push(Op {
                    kind: DiffLineKind::Remove,
                    text: om[i],
                });
                i += 1;
            } else {
                ops.push(Op {
                    kind: DiffLineKind::Add,
                    text: nm[j],
                });
                j += 1;
            }
        }
    }
    ops.extend(old[old.len() - suf..].iter().map(|t| Op {
        kind: DiffLineKind::Context,
        text: t,
    }));
    ops
}

/// Unified-diff style hunks (3 lines of context). Lines are `split('\n')` pieces, so a
/// trailing newline shows up as a final empty line and CRLF keeps its `\r`; joining with
/// `\n` always round-trips the exact text.
pub fn diff_hunks(old: &str, new: &str) -> Vec<DiffHunk> {
    let old_lines: Vec<&str> = old.split('\n').collect();
    let new_lines: Vec<&str> = new.split('\n').collect();
    let ops = diff_ops(&old_lines, &new_lines);

    let changed: Vec<usize> = ops
        .iter()
        .enumerate()
        .filter(|(_, o)| o.kind != DiffLineKind::Context)
        .map(|(i, _)| i)
        .collect();
    let (mut old_at, mut new_at) = (Vec::with_capacity(ops.len()), Vec::with_capacity(ops.len()));
    let (mut o, mut n) = (0u32, 0u32);
    for op in &ops {
        old_at.push(o);
        new_at.push(n);
        match op.kind {
            DiffLineKind::Context => {
                o += 1;
                n += 1;
            }
            DiffLineKind::Remove => o += 1,
            DiffLineKind::Add => n += 1,
        }
    }

    let mut hunks = Vec::new();
    let mut k = 0;
    while k < changed.len() {
        let start = changed[k].saturating_sub(CONTEXT_LINES);
        let mut last = changed[k];
        while k + 1 < changed.len() && changed[k + 1] - last <= CONTEXT_LINES * 2 + 1 {
            k += 1;
            last = changed[k];
        }
        let end = (last + CONTEXT_LINES + 1).min(ops.len());
        let slice = &ops[start..end];
        let old_lines = slice.iter().filter(|o| o.kind != DiffLineKind::Add).count() as u32;
        let new_lines = slice
            .iter()
            .filter(|o| o.kind != DiffLineKind::Remove)
            .count() as u32;
        hunks.push(DiffHunk {
            old_start: old_at[start] + u32::from(old_lines > 0),
            old_lines,
            new_start: new_at[start] + u32::from(new_lines > 0),
            new_lines,
            lines: slice
                .iter()
                .map(|o| DiffLine {
                    kind: o.kind,
                    text: o.text.to_string(),
                })
                .collect(),
        });
        k += 1;
    }
    hunks
}

/// Undoes `hunk` in `current`: finds its new-side lines (context + added) and puts the old-side
/// lines (context + removed) back. `delta` is how far earlier reverted hunks moved the lines;
/// it only picks between several matches. Conflict if the new side is not found.
pub fn revert_hunk_text(current: &str, hunk: &DiffHunk, delta: i64) -> Result<String, AppError> {
    let new_side: Vec<&str> = hunk
        .lines
        .iter()
        .filter(|l| l.kind != DiffLineKind::Remove)
        .map(|l| l.text.as_str())
        .collect();
    let old_side: Vec<&str> = hunk
        .lines
        .iter()
        .filter(|l| l.kind != DiffLineKind::Add)
        .map(|l| l.text.as_str())
        .collect();
    let conflict = || {
        AppError::Conflict(
            "the file changed since the edit; this hunk no longer matches, nothing was written"
                .into(),
        )
    };
    if new_side.is_empty() {
        return Err(conflict());
    }
    let lines: Vec<&str> = current.split('\n').collect();
    if lines.len() < new_side.len() {
        return Err(conflict());
    }
    let hint = i64::from(hunk.new_start.saturating_sub(1)) + delta;
    let pos = (0..=lines.len() - new_side.len())
        .filter(|&p| lines[p..p + new_side.len()] == new_side[..])
        .min_by_key(|&p| (p as i64 - hint).unsigned_abs())
        .ok_or_else(conflict)?;
    let mut out: Vec<&str> = Vec::with_capacity(lines.len());
    out.extend_from_slice(&lines[..pos]);
    out.extend_from_slice(&old_side);
    out.extend_from_slice(&lines[pos + new_side.len()..]);
    Ok(out.join("\n"))
}

// ---------------------------------------------------------------------------------------------
// Sandbox I/O adapter: the only place that touches workspace files. When the sandbox grows
// handle-based opens (cap-std), switch these four functions and nothing else.
// ---------------------------------------------------------------------------------------------

mod io {
    use super::*;
    use crate::services::workspace::Resolved;

    /// Resolves `raw` for a mutation: `Create` when the file is missing, `Write` otherwise
    /// (the sandbox applies the `.git` and hard-link rules to the latter).
    pub fn resolve_for_write(sb: &Sandbox, raw: &str) -> Result<Resolved, AppError> {
        let r = sb.resolve(raw, Intent::Create)?;
        if r.abs.is_dir() {
            return Err(AppError::Config(format!("{} is a folder", r.abs.display())));
        }
        if r.abs.exists() {
            return sb.resolve(raw, Intent::Write);
        }
        Ok(r)
    }

    /// Current bytes, `None` if the file does not exist; refuses files above `limit`.
    pub fn read_existing(r: &Resolved, limit: u64) -> Result<Option<Vec<u8>>, AppError> {
        match fs::metadata(&r.abs) {
            Ok(m) if m.len() > limit => Err(AppError::Config(format!(
                "{} is {} MiB, above the {} MiB limit",
                r.abs.display(),
                m.len() >> 20,
                limit >> 20
            ))),
            Ok(_) => Ok(Some(fs::read(&r.abs)?)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// Atomic replace (temp file + rename), keeping the original permissions.
    pub fn write_bytes(r: &Resolved, bytes: &[u8]) -> Result<(), AppError> {
        let perms = fs::metadata(&r.abs).map(|m| m.permissions()).ok();
        if let Some(parent) = r.abs.parent() {
            fs::create_dir_all(parent)?;
        }
        write_atomic(&r.abs, bytes)?;
        if let Some(p) = perms {
            let _ = fs::set_permissions(&r.abs, p);
        }
        Ok(())
    }

    pub fn remove(r: &Resolved) -> Result<(), AppError> {
        match fs::remove_file(&r.abs) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::workspace::check_path_syntax;

    fn apply_hunks_forward(old: &str, new: &str) {
        let hunks = diff_hunks(old, new);
        // Reverting every hunk of the new text (last to first) gives the old text back.
        let mut cur = new.to_string();
        for h in hunks.iter().rev() {
            cur = revert_hunk_text(&cur, h, 0).unwrap();
        }
        assert_eq!(cur, old, "old={old:?} new={new:?}");
    }

    #[test]
    fn hunks_round_trip_edge_cases() {
        for (o, n) in [
            ("a\nb\nc\n", "a\nB\nc\n"),
            ("a\nb\nc", "a\nb\nc\n"),
            ("a\nb\nc\n", "a\nb\nc"),
            ("", "x\n"),
            ("x\n", ""),
            ("a\r\nb\r\n", "a\r\nc\r\n"),
            (
                "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\n14\n15\n",
                "1\nX\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\nY\n15\n",
            ),
        ] {
            apply_hunks_forward(o, n);
        }
    }

    #[test]
    fn far_apart_changes_make_two_hunks_and_near_ones_merge() {
        let old: String = (1..=30).map(|i| format!("l{i}\n")).collect();
        let far = old.replace("l2\n", "L2\n").replace("l28\n", "L28\n");
        let near = old.replace("l2\n", "L2\n").replace("l5\n", "L5\n");
        assert_eq!(diff_hunks(&old, &far).len(), 2);
        assert_eq!(diff_hunks(&old, &near).len(), 1);
        assert!(diff_hunks(&old, &old).is_empty());
    }

    #[test]
    fn hunk_numbers_follow_unified_diff() {
        let h = &diff_hunks("a\nb\nc\n", "a\nB\nc\n")[0];
        assert_eq!(
            (h.old_start, h.old_lines, h.new_start, h.new_lines),
            (1, 4, 1, 4)
        );
    }

    #[test]
    fn revert_hunk_conflicts_when_context_changed() {
        let h = &diff_hunks("a\nb\nc\n", "a\nB\nc\n")[0];
        assert!(matches!(
            revert_hunk_text("a\nzzz\nc\n", h, 0),
            Err(AppError::Conflict(_))
        ));
    }

    #[test]
    fn snapshot_names_round_trip() {
        let sha = sha256_hex(b"hello");
        let name = snapshot_file_name(1_700_000_000_123, &sha);
        assert_eq!(
            parse_snapshot_name(&name),
            Some((1_700_000_000_123, sha.as_str()))
        );
        assert_eq!(parse_snapshot_name("changes.json"), None);
        assert_eq!(parse_snapshot_name("12_abc"), None);
    }

    #[test]
    fn windows_paths_normalise_for_records() {
        assert_eq!(normalize_record_path(r"src\a.ts"), "src/a.ts");
        assert_eq!(normalize_record_path(r".\src\a.ts"), "src/a.ts");
        assert_eq!(
            normalize_record_path(r"\\?\C:\ws\src\a.ts"),
            "C:/ws/src/a.ts"
        );
        assert_eq!(normalize_record_path("src/a.ts"), "src/a.ts");
    }

    #[test]
    fn windows_syntax_still_refused_before_any_snapshot() {
        // The sandbox owns these rules; the snapshot layer relies on them being checked first.
        for bad in ["src\\..\\..\\x", "CON", "src/nul.txt", "x.txt."] {
            assert!(check_path_syntax(bad, true).is_err(), "{bad}");
        }
        assert!(check_path_syntax(r"src\a.ts", true).is_ok());
    }

    #[test]
    fn binary_and_large_skip_hunks() {
        assert!(diff_skip_reason(Some(b"a\0b"), b"x").is_some());
        assert!(diff_skip_reason(None, &vec![b'a'; MAX_DIFF_BYTES + 1]).is_some());
        assert!(diff_skip_reason(Some(b"a"), b"b").is_none());
        assert!(diff_skip_reason(Some(&[0xff, 0xfe]), b"b").is_some());
    }

    #[test]
    fn huge_middle_falls_back_to_replace_all() {
        let old: String = (0..3000).map(|i| format!("o{i}\n")).collect();
        let new: String = (0..3000).map(|i| format!("n{i}\n")).collect();
        let hunks = diff_hunks(&old, &new);
        assert_eq!(hunks.len(), 1);
        apply_hunks_forward(&old, &new);
    }
}
