//! Anchored checkpoints and restore (Tasks 3.4 / 3.5), built on `GitCmd`.
//!
//! - A checkpoint is a commit under the private namespace
//!   `refs/slate/checkpoints/<tab>/<n>` (never a branch, never `git stash`), built from a
//!   *temporary copy of the index* (`git add -A` + `write-tree`), so the user's real index,
//!   branch and HEAD are untouched. Refs keep the commits alive through `git gc`.
//! - Checkpoints are stored without parent links so deleting a ref really lets Git free the
//!   objects (CODE-28); the newest `MAX_CHECKPOINTS_PER_TAB` refs are kept.
//! - Restore = safety checkpoint, then a two-tree merge (`read-tree -m -u <pre> <target>`)
//!   in a temporary index. The working tree moves exactly from "now" to the target; ignored
//!   and untouched files are never deleted and `git clean` is never run.
//! - When the opened folder is a subfolder of a larger Git project, only paths under that
//!   subfolder are checkpointed/restored (CODE-19). LFS-tracked files are skipped on restore
//!   (CODE-24), and a failed restore rolls back to the safety checkpoint (CODE-20).
//! - Large files and nested Git repositories left out of a checkpoint are stored in the commit
//!   message and exposed as `CheckpointRecord.skipped_paths` (CODE-23).
//! - Non-git folders use the shadow repo from `services::git`.

use std::collections::{BTreeSet, HashSet};
use std::path::{Path, PathBuf};

use crate::error::AppError;
use crate::models::{CheckpointRecord, CheckpointUsage, DeleteCheckpointsResult, RestoreOutcome};
use crate::services::git::{GitCmd, GitService, LONG_TIMEOUT, Repo, sanitize_ref_component};
use crate::services::workspace::{
    extra_skip_names, home_skip_paths, is_home_skipped_name, is_user_home,
};

pub const MAX_CHECKPOINTS_PER_TAB: usize = 50;
pub const DEFAULT_MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
const PRE_RESTORE_TRAILER: &str = "Slate-Pre-Restore: true";
const SKIPPED_PREFIX: &str = "Slate-Skipped: ";

fn ref_prefix(tab_id: &str) -> String {
    format!("refs/slate/checkpoints/{}/", sanitize_ref_component(tab_id))
}

/// Copy the user's real index to a scratch index, keeping its mtime so Git's racy-git
/// check still re-hashes entries written in the same timestamp tick as the index.
fn copy_index_preserving_mtime(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::copy(src, dst)?;
    let modified = std::fs::metadata(src)?.modified()?;
    std::fs::File::options()
        .write(true)
        .open(dst)?
        .set_modified(modified)
}

/// Complete path list of a tree, repo-root-relative (even when git runs in a subfolder).
async fn tree_paths(repo: &Repo, tree: &str) -> Result<BTreeSet<String>, AppError> {
    let out = repo
        .cmd()
        .args(["ls-tree", "-r", "-z", "--name-only", "--full-tree", tree])
        .run_ok()
        .await?;
    Ok(out
        .stdout
        .split(|b| *b == 0)
        .filter(|p| !p.is_empty())
        .map(|p| String::from_utf8_lossy(p).into_owned())
        .collect())
}

fn nul_paths(paths: &[String]) -> Vec<u8> {
    let mut bytes = Vec::new();
    for p in paths {
        bytes.extend_from_slice(p.as_bytes());
        bytes.push(0);
    }
    bytes
}

async fn check_ignored(cmd: GitCmd, paths: &[String]) -> Result<Vec<String>, AppError> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let out = cmd
        .args(["check-ignore", "--no-index", "-z", "--stdin"])
        .stdin(nul_paths(paths))
        .run()
        .await?;
    match out.code {
        Some(0) => Ok(out
            .stdout
            .split(|b| *b == 0)
            .filter(|p| !p.is_empty())
            .map(|p| String::from_utf8_lossy(p).into_owned())
            .collect()),
        Some(1) => Ok(Vec::new()),
        _ => Err(AppError::Io(format!(
            "git check-ignore failed: {}",
            out.stderr
        ))),
    }
}

async fn ignored_now(repo: &Repo, paths: &[String]) -> Result<Vec<String>, AppError> {
    check_ignored(repo.cmd(), paths).await
}

async fn git_dir_of(repo: &Repo) -> Result<PathBuf, AppError> {
    if let Some(dir) = &repo.shadow_dir {
        return Ok(dir.clone());
    }
    let out = repo
        .cmd()
        .args(["rev-parse", "--path-format=absolute", "--git-dir"])
        .run_ok()
        .await?;
    Ok(PathBuf::from(out.stdout_str()))
}

/// The opened folder's path inside the containing Git repository (`""` at the repo root or for
/// a shadow repo, otherwise e.g. `"sub/dir/"`). CODE-19.
async fn repo_prefix(repo: &Repo) -> Result<String, AppError> {
    if repo.is_shadow() {
        return Ok(String::new());
    }
    let out = repo
        .cmd()
        .args(["rev-parse", "--show-prefix"])
        .run()
        .await?;
    if !out.success() {
        return Ok(String::new());
    }
    Ok(out.stdout_str())
}

/// Writes the target tree's `.gitignore` files into `dest` (empty temp folder), relative to the
/// opened folder when it is a subfolder.
async fn write_target_ignores(
    repo: &Repo,
    tree: &str,
    dest: &Path,
    prefix: &str,
) -> Result<(), AppError> {
    let out = repo
        .cmd()
        .args(["ls-tree", "-r", "-z", "--full-tree", tree])
        .run_ok()
        .await?;
    for rec in out.stdout.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let Some(tab) = rec.iter().position(|b| *b == b'\t') else {
            continue;
        };
        let meta = String::from_utf8_lossy(&rec[..tab]);
        let full = String::from_utf8_lossy(&rec[tab + 1..]).into_owned();
        let rel = if prefix.is_empty() {
            full
        } else {
            match full.strip_prefix(prefix) {
                Some(r) if !r.is_empty() => r.to_string(),
                _ => continue,
            }
        };
        if Path::new(&rel).file_name().and_then(|n| n.to_str()) != Some(".gitignore") {
            continue;
        }
        let mut parts = meta.split_whitespace();
        let _mode = parts.next();
        let kind = parts.next().unwrap_or("");
        let sha = parts.next().unwrap_or("");
        if kind != "blob" || sha.is_empty() {
            continue;
        }
        let blob = repo.cmd().args(["cat-file", "blob", sha]).run_ok().await?;
        let target = dest.join(&rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(target, blob.stdout)?;
    }
    Ok(())
}

/// Paths that the checkpoint's own `.gitignore` rules ignore, checked in an empty work tree
/// that uses the repository's git dir (CODE-2). Paths are relative to the opened folder.
async fn ignored_by_target(
    repo: &Repo,
    target_tree: &str,
    paths: &[String],
    prefix: &str,
) -> Result<Vec<String>, AppError> {
    let tmp = tempfile::tempdir()?;
    write_target_ignores(repo, target_tree, tmp.path(), prefix).await?;
    let git_dir = git_dir_of(repo).await?;
    let cmd = GitCmd::new(tmp.path())
        .git_dir(&git_dir)
        .work_tree(tmp.path())
        .trust(&repo.trusted);
    check_ignored(cmd, paths).await
}

/// Returns a copy of `tree` with `drop_paths` removed, without touching any saved checkpoint.
async fn without_paths(repo: &Repo, tree: &str, drop_paths: &[String]) -> Result<String, AppError> {
    if drop_paths.is_empty() {
        return Ok(tree.to_string());
    }
    let tmp = tempfile::tempdir()?;
    let idx = tmp.path().join("index");
    repo.cmd()
        .index_file(&idx)
        .args(["read-tree", tree])
        .run_ok()
        .await?;
    repo.cmd()
        .index_file(&idx)
        .args(["update-index", "--force-remove", "-z", "--stdin"])
        .stdin(nul_paths(drop_paths))
        .run_ok()
        .await?;
    let out = repo
        .cmd()
        .index_file(&idx)
        .args(["write-tree"])
        .run_ok()
        .await?;
    Ok(out.stdout_str())
}

/// Builds the commit message: `label` + optional machine-readable trailers.
pub fn checkpoint_message(label: &str, pre_restore: bool, skipped: &[String]) -> String {
    let label = label.trim();
    let first = label.lines().next().unwrap_or("").trim();
    let first = if first.is_empty() {
        "checkpoint"
    } else {
        first
    };
    let mut msg = if pre_restore {
        format!("{first}\n\n{PRE_RESTORE_TRAILER}\n")
    } else {
        format!("{first}\n")
    };
    if !skipped.is_empty() {
        msg.push('\n');
        for path in skipped {
            let one_line = path.replace(['\r', '\n'], " ");
            msg.push_str(SKIPPED_PREFIX);
            msg.push_str(&one_line);
            msg.push('\n');
        }
    }
    msg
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
    let skipped_paths = contents
        .lines()
        .filter_map(|l| l.strip_prefix(SKIPPED_PREFIX))
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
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
            skipped_paths,
        },
    ))
}

/// Files changed / created (`changed`) and deleted (`removed`) going from `pre` to `target`,
/// relative to the opened folder. Empty when nothing changed.
async fn diff_tree_changes(
    repo: &Repo,
    pre_tree: &str,
    target_tree: &str,
    prefix: &str,
) -> Result<(Vec<String>, Vec<String>), AppError> {
    let out = repo
        .cmd()
        .args([
            "diff-tree",
            "-r",
            "-z",
            "--no-renames",
            "--name-status",
            pre_tree,
            target_tree,
        ])
        .timeout(LONG_TIMEOUT)
        .run()
        .await?;
    if !out.success() {
        return Ok((Vec::new(), Vec::new()));
    }
    let recs: Vec<&[u8]> = out
        .stdout
        .split(|b| *b == 0)
        .filter(|r| !r.is_empty())
        .collect();
    let mut changed = Vec::new();
    let mut removed = Vec::new();
    let mut i = 0;
    while i + 1 < recs.len() {
        let status = String::from_utf8_lossy(recs[i]).trim().to_string();
        let full = String::from_utf8_lossy(recs[i + 1]).into_owned();
        i += 2;
        let rel = if prefix.is_empty() {
            full
        } else {
            match full.strip_prefix(prefix) {
                Some(r) if !r.is_empty() => r.to_string(),
                _ => continue,
            }
        };
        if status.starts_with('D') {
            removed.push(rel);
        } else {
            changed.push(rel);
        }
    }
    changed.sort();
    removed.sort();
    Ok((changed, removed))
}

/// Paths whose `filter` attribute is `lfs` (CODE-24). Restore leaves these files untouched so
/// an image is never replaced by its LFS pointer text.
async fn lfs_paths(repo: &Repo, paths: &[String]) -> Result<BTreeSet<String>, AppError> {
    if paths.is_empty() {
        return Ok(BTreeSet::new());
    }
    let out = repo
        .cmd()
        .args(["check-attr", "-z", "--stdin", "filter"])
        .stdin(nul_paths(paths))
        .run()
        .await?;
    if !out.success() {
        // Never block a restore because attributes could not be read.
        return Ok(BTreeSet::new());
    }
    let parts: Vec<String> = out
        .stdout
        .split(|b| *b == 0)
        .map(|p| String::from_utf8_lossy(p).into_owned())
        .collect();
    let mut set = BTreeSet::new();
    let mut i = 0;
    while i + 2 < parts.len() {
        let (path, attr, value) = (&parts[i], &parts[i + 1], &parts[i + 2]);
        if attr == "filter" && value == "lfs" && !path.is_empty() {
            set.insert(path.clone());
        }
        i += 3;
    }
    Ok(set)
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

    /// Restores the working tree (inside the opened folder only) to checkpoint `checkpoint_id`;
    /// returns the safety checkpoint plus what changed/was skipped. A failed restore rolls back
    /// to the safety checkpoint automatically (CODE-20).
    pub async fn restore_checkpoint(
        &self,
        root: &Path,
        tab_id: &str,
        checkpoint_id: &str,
    ) -> Result<RestoreOutcome, AppError> {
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

        let prefix = repo_prefix(&repo).await?;
        let in_prefix = |p: &str| prefix.is_empty() || p.starts_with(&prefix);
        let to_rel = |p: &str| -> Option<String> {
            if prefix.is_empty() {
                Some(p.to_string())
            } else {
                p.strip_prefix(&prefix)
                    .filter(|r| !r.is_empty())
                    .map(str::to_string)
            }
        };
        let all_target = tree_paths(&repo, &target.tree_sha).await?;
        let all_pre = tree_paths(&repo, &pre.tree_sha).await?;
        // Only paths under the opened folder participate in the restore (CODE-19).
        let target_paths: BTreeSet<String> = all_target
            .iter()
            .filter(|p| in_prefix(p))
            .filter_map(|p| to_rel(p))
            .collect();
        let pre_paths: BTreeSet<String> = all_pre
            .iter()
            .filter(|p| in_prefix(p))
            .filter_map(|p| to_rel(p))
            .collect();

        // Leave ignored files alone in every restore: by the ignore rules of now for files
        // that exist only in the target, and by the target checkpoint's own .gitignore files
        // for files that exist only in the safety checkpoint (CODE-2).
        let target_only: Vec<String> = target_paths
            .difference(&pre_paths)
            .filter(|rel| repo.root.join(rel).exists())
            .cloned()
            .collect();
        let drop_target_rel = if target_only.is_empty() {
            Vec::new()
        } else {
            ignored_now(&repo, &target_only).await?
        };
        let pre_only: Vec<String> = pre_paths.difference(&target_paths).cloned().collect();
        let drop_pre_rel = if pre_only.is_empty() {
            Vec::new()
        } else {
            ignored_by_target(&repo, &target.tree_sha, &pre_only, &prefix).await?
        };

        let full_of = |rel: &str| format!("{prefix}{rel}");
        let mut drop_target: Vec<String> = all_target
            .iter()
            .filter(|p| !in_prefix(p))
            .cloned()
            .collect();
        drop_target.extend(drop_target_rel.iter().map(|rel| full_of(rel)));
        let mut drop_pre: Vec<String> = all_pre.iter().filter(|p| !in_prefix(p)).cloned().collect();
        drop_pre.extend(drop_pre_rel.iter().map(|rel| full_of(rel)));

        // CODE-24: skip Git LFS files instead of writing pointer text over the real content.
        let differing: Vec<String> = target_paths
            .symmetric_difference(&pre_paths)
            .cloned()
            .collect();
        let lfs_rel = lfs_paths(&repo, &differing).await?;
        let skipped_files: Vec<String> = lfs_rel.iter().cloned().collect();
        for rel in &lfs_rel {
            let full = full_of(rel);
            drop_target.push(full.clone());
            drop_pre.push(full);
        }
        for drop in [&mut drop_target, &mut drop_pre] {
            drop.sort();
            drop.dedup();
        }

        let target_tree = without_paths(&repo, &target.tree_sha, &drop_target).await?;
        let pre_tree = without_paths(&repo, &pre.tree_sha, &drop_pre).await?;
        let (changed_files, removed_files) =
            diff_tree_changes(&repo, &pre_tree, &target_tree, &prefix).await?;

        let tmp = tempfile::tempdir()?;
        let idx = tmp.path().join("index");
        repo.cmd()
            .index_file(&idx)
            .args(["read-tree", &pre_tree])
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
            .args(["read-tree", "-m", "-u", &pre_tree, &target_tree])
            .timeout(LONG_TIMEOUT)
            .run()
            .await?;
        if !merged.success() {
            // CODE-20: roll back automatically to the safety checkpoint. Delete files the
            // partial merge may have created (they are absent from the safety tree), then reset
            // the working tree to the safety tree.
            for rel in target_paths.difference(&pre_paths) {
                let p = repo.root.join(rel);
                if p.is_file() {
                    let _ = std::fs::remove_file(&p);
                }
            }
            let rb_idx = tmp.path().join("rollback-index");
            let rollback = repo
                .cmd()
                .index_file(&rb_idx)
                .args(["read-tree", "--reset", "-u", &pre_tree])
                .timeout(LONG_TIMEOUT)
                .run()
                .await;
            let rolled_back = matches!(&rollback, Ok(o) if o.success());
            if rolled_back {
                return Err(AppError::Conflict(format!(
                    "restore stopped and was rolled back; no files were left changed (safety checkpoint {}): {}",
                    pre.id, merged.stderr
                )));
            }
            let touched: Vec<String> = changed_files
                .iter()
                .chain(removed_files.iter())
                .cloned()
                .collect();
            return Err(AppError::Conflict(format!(
                "restore stopped after changing {} file(s) and could not roll back automatically. Safety checkpoint {} can restore them. Changed files: {}. Detail: {}",
                touched.len(),
                pre.id,
                if touched.is_empty() {
                    "(none listed)".to_string()
                } else {
                    touched.join(", ")
                },
                merged.stderr
            )));
        }
        let restored_count = (changed_files.len() + removed_files.len()) as u32;
        Ok(RestoreOutcome {
            safety: pre,
            restored_count,
            changed_files,
            removed_files,
            skipped_files,
            rolled_back: false,
        })
    }

    /// Disk space (sum of reachable object sizes) and count of a tab's checkpoints (CODE-28).
    pub async fn checkpoint_usage(
        &self,
        root: &Path,
        tab_id: &str,
    ) -> Result<CheckpointUsage, AppError> {
        let lock = self.lock_for(root);
        let _g = lock.lock().await;
        let Some(repo) = self.repo_for_read(root).await? else {
            return Ok(CheckpointUsage { count: 0, bytes: 0 });
        };
        let list = self.list_inner(&repo, tab_id).await?;
        let bytes = refs_object_bytes(&repo, &list).await.unwrap_or(0);
        Ok(CheckpointUsage {
            count: list.len() as u32,
            bytes,
        })
    }

    /// Deletes all but the newest `keep_latest` checkpoints of a tab (CODE-28). Because
    /// checkpoints are no longer parent-linked, Git can free the deleted objects.
    pub async fn delete_old_checkpoints(
        &self,
        root: &Path,
        tab_id: &str,
        keep_latest: u32,
    ) -> Result<DeleteCheckpointsResult, AppError> {
        let lock = self.lock_for(root);
        let _g = lock.lock().await;
        let Some(repo) = self.repo_for_read(root).await? else {
            return Ok(DeleteCheckpointsResult {
                deleted: 0,
                kept: 0,
                freed_bytes: 0,
            });
        };
        let list = self.list_inner(&repo, tab_id).await?;
        let keep = (keep_latest as usize).min(list.len());
        if keep >= list.len() {
            return Ok(DeleteCheckpointsResult {
                deleted: 0,
                kept: list.len() as u32,
                freed_bytes: 0,
            });
        }
        let before = refs_object_bytes(&repo, &list).await.unwrap_or(0);
        let mut deleted = 0u32;
        for old in &list[keep..] {
            let r = repo
                .cmd()
                .args(["update-ref", "-d", &old.ref_name])
                .run()
                .await?;
            if r.success() {
                deleted += 1;
            }
        }
        let remaining = self.list_inner(&repo, tab_id).await?;
        let after = refs_object_bytes(&repo, &remaining).await.unwrap_or(0);
        Ok(DeleteCheckpointsResult {
            deleted,
            kept: remaining.len() as u32,
            freed_bytes: before.saturating_sub(after),
        })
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

    /// Files/folders that are excluded from `git add -A`: untracked/modified files above the
    /// size limit, tracked gitlinks (mode 160000), and untracked nested Git repositories.
    /// All of these are reported in `CheckpointRecord.skipped_paths` (CODE-23).
    async fn oversized(&self, repo: &Repo, idx: &Path) -> Result<Vec<String>, AppError> {
        let out = repo
            .cmd()
            .index_file(idx)
            .args(["ls-files", "-z", "-o", "-m", "--exclude-standard"])
            .timeout(LONG_TIMEOUT)
            .run_ok()
            .await?;
        let mut skipped = Vec::new();
        let mut checked: HashSet<PathBuf> = HashSet::new();
        let skip_home = is_user_home(&repo.root);
        let extra_skip = extra_skip_names(&repo.root);
        for p in out.stdout.split(|b| *b == 0).filter(|p| !p.is_empty()) {
            let rel = String::from_utf8_lossy(p).into_owned();
            if rel.split('/').any(|component| {
                (skip_home && is_home_skipped_name(component))
                    || extra_skip
                        .iter()
                        .any(|name| name.eq_ignore_ascii_case(component))
            }) {
                continue;
            }
            // Untracked nested Git repositories: exclude the folder containing `.git`.
            let path = Path::new(&rel);
            for anc in path.ancestors().skip(1) {
                let Some(anc_str) = anc.to_str() else {
                    break;
                };
                if anc_str.is_empty() {
                    break;
                }
                let key = anc.to_path_buf();
                if checked.insert(key) && repo.root.join(anc).join(".git").exists() {
                    skipped.push(anc_str.replace('\\', "/"));
                    break;
                }
            }
            if let Ok(md) = std::fs::symlink_metadata(repo.root.join(&rel))
                && md.is_file()
                && md.len() > self.max_file_bytes
            {
                skipped.push(rel);
            }
        }
        let stage = repo
            .cmd()
            .index_file(idx)
            .args(["ls-files", "-z", "-s"])
            .timeout(LONG_TIMEOUT)
            .run_ok()
            .await?;
        for rec in stage.stdout.split(|b| *b == 0).filter(|r| !r.is_empty()) {
            if let Some(tab) = rec.iter().position(|b| *b == b'\t')
                && rec[..tab].starts_with(b"160000 ")
            {
                skipped.push(String::from_utf8_lossy(&rec[tab + 1..]).into_owned());
            }
        }
        skipped.sort();
        skipped.dedup();
        Ok(skipped)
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
            copy_index_preserving_mtime(&real, &idx)?;
        }
        let prefix = repo_prefix(repo).await?;

        let mut skipped = self.oversized(repo, &idx).await?;
        for path in home_skip_paths(&repo.root) {
            if !skipped.iter().any(|s| s.eq_ignore_ascii_case(&path)) {
                skipped.push(path);
            }
        }
        skipped.sort();
        skipped.dedup();
        let mut spec = b".\0".to_vec();
        for b in &skipped {
            tracing::warn!(file = %b, "checkpoint skips oversized file or nested repository");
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
        let mut tree = repo
            .cmd()
            .index_file(&idx)
            .args(["write-tree"])
            .run_ok()
            .await?
            .stdout_str();
        // CODE-19: a checkpoint of a subfolder only contains files under that subfolder.
        if !prefix.is_empty() {
            let all = tree_paths(repo, &tree).await?;
            let outside: Vec<String> = all
                .iter()
                .filter(|p| !p.starts_with(&prefix))
                .cloned()
                .collect();
            if !outside.is_empty() {
                tree = without_paths(repo, &tree, &outside).await?;
            }
        }

        let existing = self.list_inner(repo, tab_id).await?;
        if !pre_restore
            && let Some(last) = existing.first()
            && last.tree_sha == tree
        {
            return Ok(last.clone());
        }

        // CODE-28: no parent link, so deleting an old ref lets Git free its objects.
        let args: Vec<String> = vec!["commit-tree".into(), tree.clone()];
        let commit = repo
            .cmd()
            .config(&[
                "user.name=Slate".to_string(),
                "user.email=slate@localhost".to_string(),
            ])
            .args(args)
            .stdin(checkpoint_message(label, pre_restore, &skipped).into_bytes())
            .run_ok()
            .await?
            .stdout_str();

        let prefix_ref = ref_prefix(tab_id);
        let first_n = existing
            .first()
            .and_then(|c| c.id.parse::<u64>().ok())
            .unwrap_or(0)
            + 1;
        let mut ref_name = String::new();
        for n in first_n..first_n + 8 {
            ref_name = format!("{prefix_ref}{n}");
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

/// Sum of object sizes reachable from the given checkpoint commits (deduplicated objects).
async fn refs_object_bytes(repo: &Repo, list: &[CheckpointRecord]) -> Result<u64, AppError> {
    if list.is_empty() {
        return Ok(0);
    }
    let mut args: Vec<String> = vec!["rev-list".into(), "--objects".into()];
    args.extend(list.iter().map(|c| c.commit_sha.clone()));
    let out = repo.cmd().args(args).timeout(LONG_TIMEOUT).run_ok().await?;
    let mut ids: BTreeSet<String> = BTreeSet::new();
    for line in out.stdout.split(|b| *b == b'\n') {
        if line.is_empty() {
            continue;
        }
        let id = String::from_utf8_lossy(line);
        if let Some(sha) = id.split_whitespace().next() {
            ids.insert(sha.to_string());
        }
    }
    if ids.is_empty() {
        return Ok(0);
    }
    let mut stdin = Vec::new();
    for sha in &ids {
        stdin.extend_from_slice(sha.as_bytes());
        stdin.push(b'\n');
    }
    let out = repo
        .cmd()
        .args(["cat-file", "--batch-check=%(objectsize)"])
        .stdin(stdin)
        .timeout(LONG_TIMEOUT)
        .run_ok()
        .await?;
    Ok(String::from_utf8_lossy(&out.stdout)
        .split_whitespace()
        .filter_map(|n| n.parse::<u64>().ok())
        .sum())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copied_index_keeps_source_mtime() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("real-index");
        let dst = dir.path().join("scratch-index");
        std::fs::write(&src, b"index-bytes").unwrap();
        let stamp = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        std::fs::File::options()
            .write(true)
            .open(&src)
            .unwrap()
            .set_modified(stamp)
            .unwrap();
        copy_index_preserving_mtime(&src, &dst).unwrap();
        assert_eq!(std::fs::read(&dst).unwrap(), b"index-bytes");
        assert_eq!(
            std::fs::metadata(&dst).unwrap().modified().unwrap(),
            std::fs::metadata(&src).unwrap().modified().unwrap()
        );
    }

    #[test]
    fn message_roundtrip() {
        assert_eq!(checkpoint_message("  hi\nmore ", false, &[]), "hi\n");
        assert_eq!(checkpoint_message("", false, &[]), "checkpoint\n");
        let pre = checkpoint_message("x", true, &[]);
        assert!(pre.contains(PRE_RESTORE_TRAILER));
        let with_skip = checkpoint_message(
            "x",
            false,
            &["big.bin".to_string(), "nested/repo".to_string()],
        );
        assert!(with_skip.contains("Slate-Skipped: big.bin"));
        let rec = format!(
            "refs/slate/checkpoints/t/8\x1fabc\x1ftree1\x1f2026-01-01T00:00:00+00:00\x1f{with_skip}"
        );
        let (n, r) = parse_record("t", &rec).unwrap();
        assert_eq!(n, 8);
        assert_eq!(r.skipped_paths, vec!["big.bin", "nested/repo"]);
    }

    #[test]
    fn record_parse() {
        let rec = "refs/slate/checkpoints/t/7\x1fabc\x1ftree1\x1f2026-01-01T00:00:00+00:00\x1fpre-restore\n\nSlate-Pre-Restore: true\n";
        let (n, r) = parse_record("t", rec).unwrap();
        assert_eq!(n, 7);
        assert!(r.is_pre_restore);
        assert_eq!(r.label, "pre-restore");
        assert!(r.skipped_paths.is_empty());
        assert!(parse_record("t", "refs/x/notnum\x1fa\x1fb\x1fc\x1f").is_none());
    }
}
