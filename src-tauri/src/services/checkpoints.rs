//! Anchored checkpoints and restore (Tasks 3.4 / 3.5), built on `GitCmd`.
//!
//! - A checkpoint is a commit under the private namespace
//!   `refs/slate/checkpoints/<tab>/<n>` (never a branch, never `git stash`), built from a
//!   *temporary copy of the index* (`git add -A` + `write-tree`), so the user's real index,
//!   branch and HEAD are untouched. Refs keep the commits alive through `git gc`.
//! - Identical trees are not duplicated (the previous record is returned), except the
//!   safety checkpoint taken before a restore.
//! - Restore = safety checkpoint, then a two-tree merge (`read-tree -m -u <pre> <target>`)
//!   in a temporary index. The working tree moves exactly from "now" to the target; ignored
//!   and untouched files are never deleted and `git clean` is never run.
//! - Non-git folders use the shadow repo from `services::git`.

use std::path::{Path, PathBuf};

use crate::error::AppError;
use crate::models::CheckpointRecord;
use crate::services::git::{GitService, LONG_TIMEOUT, Repo, sanitize_ref_component};

pub const MAX_CHECKPOINTS_PER_TAB: usize = 50;
pub const DEFAULT_MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
const PRE_RESTORE_TRAILER: &str = "Slate-Pre-Restore: true";

fn ref_prefix(tab_id: &str) -> String {
    format!("refs/slate/checkpoints/{}/", sanitize_ref_component(tab_id))
}

/// Builds the commit message: `label` + an optional machine-readable trailer.
pub fn checkpoint_message(label: &str, pre_restore: bool) -> String {
    let label = label.trim();
    let first = label.lines().next().unwrap_or("").trim();
    let first = if first.is_empty() {
        "checkpoint"
    } else {
        first
    };
    if pre_restore {
        format!("{first}\n\n{PRE_RESTORE_TRAILER}\n")
    } else {
        format!("{first}\n")
    }
}

/// Parses one `for-each-ref` record
/// `refname \x1f sha \x1f tree \x1f date \x1f contents`.
fn parse_record(tab_id: &str, rec: &str) -> Option<(u64, CheckpointRecord)> {
    let mut f = rec.trim_start_matches('\n').split('\x1f');
    let ref_name = f.next()?.to_string();
    let commit_sha = f.next()?.to_string();
    let tree_sha = f.next()?.to_string();
    let created_at = f.next()?.to_string();
    let contents = f.next().unwrap_or("");
    let n: u64 = ref_name.rsplit('/').next()?.parse().ok()?;
    let label = contents.lines().next().unwrap_or("").trim().to_string();
    let is_pre_restore = contents.lines().any(|l| l.trim() == PRE_RESTORE_TRAILER);
    Some((
        n,
        CheckpointRecord {
            id: n.to_string(),
            tab_id: tab_id.to_string(),
            commit_sha,
            tree_sha,
            ref_name,
            created_at,
            label,
            is_pre_restore,
        },
    ))
}

impl GitService {
    pub fn with_max_file_bytes(mut self, n: u64) -> Self {
        self.max_file_bytes = n;
        self
    }

    /// Creates a checkpoint of the working tree (tracked + untracked, not ignored).
    /// Falls back to the shadow repo for non-git folders.
    pub async fn create_checkpoint(
        &self,
        root: &Path,
        tab_id: &str,
        label: &str,
    ) -> Result<CheckpointRecord, AppError> {
        let lock = self.lock_for(root);
        let _g = lock.lock().await;
        let repo = self.repo_for_write(root).await?;
        self.create_inner(&repo, tab_id, label, false).await
    }

    /// Newest first. Empty for a non-git folder that never had a checkpoint.
    pub async fn list_checkpoints(
        &self,
        root: &Path,
        tab_id: &str,
    ) -> Result<Vec<CheckpointRecord>, AppError> {
        let Some(repo) = self.repo_for_read(root).await? else {
            return Ok(Vec::new());
        };
        self.list_inner(&repo, tab_id).await
    }

    /// Restores the working tree to checkpoint `checkpoint_id`; returns the new pre-restore
    /// safety checkpoint (restoring *it* undoes the restore).
    pub async fn restore_checkpoint(
        &self,
        root: &Path,
        tab_id: &str,
        checkpoint_id: &str,
    ) -> Result<CheckpointRecord, AppError> {
        let lock = self.lock_for(root);
        let _g = lock.lock().await;
        let Some(repo) = self.repo_for_read(root).await? else {
            return Err(AppError::NotAGitRepo(
                "no Git repository or checkpoints for this folder".into(),
            ));
        };
        let target = self
            .list_inner(&repo, tab_id)
            .await?
            .into_iter()
            .find(|c| c.id == checkpoint_id)
            .ok_or_else(|| AppError::Config(format!("checkpoint {checkpoint_id} not found")))?;
        let pre = self
            .create_inner(&repo, tab_id, "pre-restore", true)
            .await?;

        let tmp = tempfile::tempdir()?;
        let idx = tmp.path().join("index");
        repo.cmd()
            .index_file(&idx)
            .args(["read-tree", &pre.tree_sha])
            .run_ok()
            .await?;
        // Stat data for the files as they are now, so the two-tree merge can tell
        // "unchanged since the safety checkpoint" from "modified".
        repo.cmd()
            .index_file(&idx)
            .args(["update-index", "-q", "--refresh"])
            .timeout(LONG_TIMEOUT)
            .run()
            .await?;
        let merged = repo
            .cmd()
            .index_file(&idx)
            .args(["read-tree", "-m", "-u", &pre.tree_sha, &target.tree_sha])
            .timeout(LONG_TIMEOUT)
            .run()
            .await?;
        if !merged.success() {
            return Err(AppError::Conflict(format!(
                "restore stopped, nothing was lost (safety checkpoint {}): {}",
                pre.id, merged.stderr
            )));
        }
        Ok(pre)
    }

    async fn list_inner(
        &self,
        repo: &Repo,
        tab_id: &str,
    ) -> Result<Vec<CheckpointRecord>, AppError> {
        let prefix = ref_prefix(tab_id);
        let out = repo
            .cmd()
            .args([
                "for-each-ref",
                "--format=%(refname)%1f%(objectname)%1f%(tree)%1f%(committerdate:iso-strict)%1f%(contents)%1e",
                &prefix,
            ])
            .run_ok()
            .await?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let mut recs: Vec<(u64, CheckpointRecord)> = text
            .split('\x1e')
            .filter_map(|r| parse_record(tab_id, r))
            .collect();
        recs.sort_by_key(|r| std::cmp::Reverse(r.0));
        Ok(recs.into_iter().map(|(_, r)| r).collect())
    }

    /// Absolute path of the real index of this repo / linked worktree / shadow repo.
    async fn real_index_path(&self, repo: &Repo) -> Result<PathBuf, AppError> {
        let out = repo
            .cmd()
            .args(["rev-parse", "--path-format=absolute", "--git-path", "index"])
            .run_ok()
            .await?;
        Ok(PathBuf::from(out.stdout_str()))
    }

    /// Untracked / modified files above the size limit; they are left out of the snapshot.
    async fn oversized(&self, repo: &Repo, idx: &Path) -> Result<Vec<String>, AppError> {
        let out = repo
            .cmd()
            .index_file(idx)
            .args(["ls-files", "-z", "-o", "-m", "--exclude-standard"])
            .timeout(LONG_TIMEOUT)
            .run_ok()
            .await?;
        let mut big = Vec::new();
        for p in out.stdout.split(|b| *b == 0).filter(|p| !p.is_empty()) {
            let rel = String::from_utf8_lossy(p).into_owned();
            if let Ok(md) = std::fs::symlink_metadata(repo.root.join(&rel)) {
                if md.is_file() && md.len() > self.max_file_bytes {
                    big.push(rel);
                }
            }
        }
        Ok(big)
    }

    async fn create_inner(
        &self,
        repo: &Repo,
        tab_id: &str,
        label: &str,
        pre_restore: bool,
    ) -> Result<CheckpointRecord, AppError> {
        let tmp = tempfile::tempdir()?;
        let idx = tmp.path().join("index");
        let real = self.real_index_path(repo).await?;
        if real.is_file() {
            std::fs::copy(&real, &idx)?;
        }

        let big = self.oversized(repo, &idx).await?;
        let mut spec = b".\0".to_vec();
        for b in &big {
            tracing::warn!(file = %b, "checkpoint skips file over the size limit");
            spec.extend_from_slice(b":(exclude,literal)".as_slice());
            spec.extend_from_slice(b.as_bytes());
            spec.push(0);
        }
        let add = repo
            .cmd()
            .index_file(&idx)
            .args([
                "add",
                "-A",
                "--ignore-errors",
                "--pathspec-from-file=-",
                "--pathspec-file-nul",
            ])
            .stdin(spec)
            .timeout(LONG_TIMEOUT)
            .run()
            .await?;
        // 1 = some files unreadable (--ignore-errors); anything else is a real failure.
        if !matches!(add.code, Some(0) | Some(1)) {
            return Err(AppError::Io(format!("git add failed: {}", add.stderr)));
        }
        let tree = repo
            .cmd()
            .index_file(&idx)
            .args(["write-tree"])
            .run_ok()
            .await?
            .stdout_str();

        let existing = self.list_inner(repo, tab_id).await?;
        if !pre_restore {
            if let Some(last) = existing.first() {
                if last.tree_sha == tree {
                    return Ok(last.clone());
                }
            }
        }

        let mut args: Vec<String> = vec!["commit-tree".into(), tree.clone()];
        if let Some(last) = existing.first() {
            args.push("-p".into());
            args.push(last.commit_sha.clone());
        }
        let commit = repo
            .cmd()
            .config(&[
                "user.name=Slate".to_string(),
                "user.email=slate@localhost".to_string(),
            ])
            .args(args)
            .stdin(checkpoint_message(label, pre_restore).into_bytes())
            .run_ok()
            .await?
            .stdout_str();

        let prefix = ref_prefix(tab_id);
        let first_n = existing
            .first()
            .and_then(|c| c.id.parse::<u64>().ok())
            .unwrap_or(0)
            + 1;
        let mut ref_name = String::new();
        for n in first_n..first_n + 8 {
            ref_name = format!("{prefix}{n}");
            // empty old-value: the ref must not exist yet
            let r = repo
                .cmd()
                .args(["update-ref", &ref_name, &commit, ""])
                .run()
                .await?;
            if r.success() {
                break;
            }
            ref_name.clear();
        }
        if ref_name.is_empty() {
            return Err(AppError::Conflict(
                "could not allocate a checkpoint ref".into(),
            ));
        }

        // Keep the newest MAX_CHECKPOINTS_PER_TAB; delete the oldest refs.
        let total = existing.len() + 1;
        if total > MAX_CHECKPOINTS_PER_TAB {
            let excess = total - MAX_CHECKPOINTS_PER_TAB;
            for old in existing.iter().rev().take(excess) {
                let _ = repo
                    .cmd()
                    .args(["update-ref", "-d", &old.ref_name])
                    .run()
                    .await;
            }
        }

        let list = self.list_inner(repo, tab_id).await?;
        list.into_iter()
            .find(|c| c.ref_name == ref_name)
            .ok_or_else(|| AppError::Internal("checkpoint ref vanished".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_roundtrip() {
        assert_eq!(checkpoint_message("  hi\nmore ", false), "hi\n");
        assert_eq!(checkpoint_message("", false), "checkpoint\n");
        assert!(checkpoint_message("x", true).contains(PRE_RESTORE_TRAILER));
    }

    #[test]
    fn record_parse() {
        let rec = "refs/slate/checkpoints/t/7\x1fabc\x1ftree1\x1f2026-01-01T00:00:00+00:00\x1fpre-restore\n\nSlate-Pre-Restore: true\n";
        let (n, r) = parse_record("t", rec).unwrap();
        assert_eq!(n, 7);
        assert!(r.is_pre_restore);
        assert_eq!(r.label, "pre-restore");
        assert!(parse_record("t", "refs/x/notnum\x1fa\x1fb\x1fc\x1f").is_none());
    }
}
