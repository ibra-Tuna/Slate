//! Backup / restore of Slate's user data (SURV-4).
//!
//! The backup zip contains settings, tabs, drafts, conversations and attachments. API keys live
//! only in the OS keychain and are never written to these files or the archive. Restore validates
//! every entry name and size, stages the unpacked files, moves the current data aside and only
//! then installs the backup (rolling back if installation fails).

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde_json::json;

use crate::error::AppError;
use crate::models::{BackupReport, RestoreReport};
use crate::services::persistence::{Persistence, validate_id};

const MAX_ENTRIES: usize = 20_000;
const MAX_ENTRY_BYTES: u64 = 128 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 2 * 1024 * 1024 * 1024;

fn timestamp() -> String {
    chrono::Utc::now().format("%Y%m%dT%H%M%S%.3fZ").to_string()
}

/// Classifies an archive entry name. Returns `None` for anything not in the backup whitelist
/// (path traversal, absolute paths, unknown files, keys, logs, snapshots).
fn classify_entry(name: &str) -> Option<EntryKind> {
    let name = name.replace('\\', "/");
    if name.is_empty()
        || name.starts_with('/')
        || name.contains(':')
        || crate::services::workspace::check_path_syntax(&name, true).is_err()
    {
        return None;
    }
    if name
        .split('/')
        .any(|c| c.is_empty() || c == "." || c == "..")
    {
        return None;
    }
    match name.as_str() {
        "settings.json" => return Some(EntryKind::Settings),
        "tabs.json" | "prompts.json" => return Some(EntryKind::Data),
        _ => {}
    }
    if let Some(rest) = name.strip_prefix("conversations/") {
        if let Some(id) = rest.strip_suffix(".json")
            && validate_id(id).is_ok()
        {
            return Some(EntryKind::Conversation);
        }
        return None;
    }
    if let Some(rest) = name.strip_prefix("attachments/") {
        if !rest.is_empty()
            && !rest.contains('/')
            && !rest.contains('\\')
            && !rest.starts_with('.')
            && !rest
                .chars()
                .any(|c| c.is_control() || "<>\"|?*".contains(c))
            && rest.len() <= 200
        {
            return Some(EntryKind::Attachment);
        }
        return None;
    }
    None
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum EntryKind {
    Settings,
    Data,
    Conversation,
    Attachment,
}

fn target_path(persistence: &Persistence, name: &str, kind: EntryKind) -> PathBuf {
    match kind {
        EntryKind::Settings => persistence.config_dir().join("settings.json"),
        EntryKind::Data => persistence.data_dir().join(name),
        EntryKind::Conversation | EntryKind::Attachment => persistence.data_dir().join(name),
    }
}

/// Adds an existing file to the backup list if present.
fn push_file(files: &mut Vec<(String, PathBuf)>, archive_name: String, path: PathBuf) {
    if path.is_file() {
        files.push((archive_name, path));
    }
}

/// Writes a zip with settings, tabs, drafts, conversations and attachments (never keys).
pub fn backup(persistence: &Persistence, dest: &Path) -> Result<BackupReport, AppError> {
    let mut files: Vec<(String, PathBuf)> = Vec::new();
    push_file(
        &mut files,
        "settings.json".into(),
        persistence.settings_path(),
    );
    push_file(&mut files, "tabs.json".into(), persistence.tabs_path());
    push_file(
        &mut files,
        "prompts.json".into(),
        persistence.prompts_path(),
    );
    if let Ok(entries) = fs::read_dir(persistence.conversations_dir()) {
        for e in entries.flatten() {
            let path = e.path();
            if let Some(name) = path.file_name().and_then(|n| n.to_str())
                && let Some(id) = name.strip_suffix(".json")
                && validate_id(id).is_ok()
                && path.is_file()
            {
                files.push((format!("conversations/{name}"), path));
            }
        }
    }
    if let Ok(entries) = fs::read_dir(persistence.data_dir().join("attachments")) {
        for e in entries.flatten() {
            let path = e.path();
            if let Some(name) = path.file_name().and_then(|n| n.to_str())
                && path.is_file()
                && classify_entry(&format!("attachments/{name}")).is_some()
            {
                files.push((format!("attachments/{name}"), path));
            }
        }
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    if files.len() > MAX_ENTRIES {
        return Err(AppError::Config("too many files to back up".into()));
    }

    let mut total: u64 = 0;
    let mut written: u32 = 0;
    crate::services::persistence::write_atomic_with(dest, |file| {
        let mut zip = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        // Manifest first: tells restore which schema this archive came from.
        zip.start_file("slate-backup.json", opts)
            .map_err(std::io::Error::other)?;
        let manifest = json!({
            "format": "slate-backup",
            "version": 1,
            "appVersion": env!("CARGO_PKG_VERSION"),
            "createdAt": chrono::Utc::now().to_rfc3339(),
            "contents": ["settings", "tabs", "drafts", "conversations", "attachments"],
            "keysIncluded": false,
        });
        zip.write_all(
            serde_json::to_string_pretty(&manifest)
                .unwrap_or_default()
                .as_bytes(),
        )?;
        for (name, path) in &files {
            let meta = fs::symlink_metadata(path)?;
            if !meta.is_file() {
                return Err(std::io::Error::other(format!(
                    "{name} is not a regular file"
                )));
            }
            if meta.len() > MAX_ENTRY_BYTES {
                return Err(std::io::Error::other(format!(
                    "{name} is larger than the {} MB backup limit",
                    MAX_ENTRY_BYTES / (1024 * 1024)
                )));
            }
            let limit = MAX_ENTRY_BYTES.min(MAX_TOTAL_BYTES - total);
            let f = File::open(path)?;
            zip.start_file(name.as_str(), opts)
                .map_err(std::io::Error::other)?;
            let copied = std::io::copy(&mut f.take(limit + 1), &mut zip)?;
            if copied > limit {
                return Err(std::io::Error::other("backup exceeds size limit"));
            }
            total += copied;
            written += 1;
        }
        zip.finish().map_err(std::io::Error::other)?;
        Ok(())
    })
    .map_err(|e| AppError::Io(format!("could not write backup: {e}")))?;
    Ok(BackupReport {
        path: dest.to_string_lossy().into_owned(),
        files: written,
        bytes: total,
    })
}

/// Validates, stages, moves the current data aside and installs the backup. The previous data
/// stays in the returned `aside_path` folder.
pub fn restore(persistence: &Persistence, archive: &Path) -> Result<RestoreReport, AppError> {
    const FORMAT_MANIFEST: &str = "slate-backup.json";
    let file = File::open(archive)
        .map_err(|e| AppError::Io(format!("could not open backup {}: {e}", archive.display())))?;
    let mut zip = zip::ZipArchive::new(file)
        .map_err(|e| AppError::Config(format!("not a valid backup zip: {e}")))?;

    // 1. Validate every entry before touching any user data.
    struct Planned {
        index: usize,
        name: String,
        kind: EntryKind,
    }
    let mut planned: Vec<Planned> = Vec::new();
    let mut total_size: u64 = 0;
    let mut has_manifest = false;
    let mut names = std::collections::HashSet::new();
    if zip.len() > MAX_ENTRIES + 1 {
        return Err(AppError::Config("backup contains too many files".into()));
    }
    for i in 0..zip.len() {
        let entry = zip
            .by_index(i)
            .map_err(|e| AppError::Config(format!("unreadable backup entry: {e}")))?;
        let name = entry
            .name()
            .map_err(|e| AppError::Config(format!("backup entry has an invalid name: {e}")))?
            .replace('\\', "/");
        if entry.is_dir() {
            continue;
        }
        // Duplicate ZIP paths can overwrite earlier staged data; reject them first.
        let key = if cfg!(windows) {
            name.to_lowercase()
        } else {
            name.clone()
        };
        if !names.insert(key) {
            return Err(AppError::Config(format!("duplicate backup entry `{name}`")));
        }
        if name == FORMAT_MANIFEST {
            has_manifest = true;
            continue;
        }
        let kind = classify_entry(&name).ok_or_else(|| {
            AppError::Config(format!(
                "backup contains an unexpected entry `{}`",
                name.chars().take(80).collect::<String>()
            ))
        })?;
        let size = entry.size();
        if size > MAX_ENTRY_BYTES {
            return Err(AppError::Config(format!(
                "backup entry `{name}` is larger than the {} MB limit",
                MAX_ENTRY_BYTES / (1024 * 1024)
            )));
        }
        total_size = total_size.saturating_add(size);
        if total_size > MAX_TOTAL_BYTES {
            return Err(AppError::Config(
                "backup is larger than the 2 GB restore limit".into(),
            ));
        }
        planned.push(Planned {
            index: i,
            name,
            kind,
        });
    }
    if planned.is_empty() {
        return Err(AppError::Config(
            "backup does not contain any Slate data".into(),
        ));
    }
    let _ = has_manifest;

    // 2. Unpack into a staging folder next to the data folder.
    let staging = tempfile::Builder::new()
        .prefix(".slate-restore-")
        .tempdir_in(persistence.data_dir())?;
    let mut staged: Vec<(String, EntryKind)> = Vec::with_capacity(planned.len());
    let mut unpacked = 0;
    for item in &planned {
        let entry = zip
            .by_index(item.index)
            .map_err(|e| AppError::Config(format!("unreadable backup entry: {e}")))?;
        let out_path = staging.path().join(&item.name);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = File::create(&out_path)?;
        let limit = MAX_ENTRY_BYTES.min(MAX_TOTAL_BYTES - unpacked);
        let copied = std::io::copy(&mut entry.take(limit + 1), &mut out)?;
        if copied > limit {
            return Err(AppError::Config(format!(
                "backup entry `{}` exceeded the size limit while unpacking",
                item.name
            )));
        }
        unpacked += copied;
        out.flush()?;
        staged.push((item.name.clone(), item.kind));
    }

    // 3. Move the current data aside (settings, tabs, drafts, conversations, attachments).
    let aside = persistence
        .data_dir()
        .join(format!("pre-restore-{}", timestamp()));
    // Never reuse a previously saved recovery directory.
    fs::create_dir(&aside)?;
    fs::create_dir(aside.join("config"))?;
    fs::create_dir_all(aside.join("data"))?;
    let mut moved_aside: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut move_aside = |from: PathBuf, to: PathBuf| -> Result<(), AppError> {
        if from.exists() {
            if let Some(parent) = to.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::rename(&from, &to)?;
            moved_aside.push((from, to));
        }
        Ok(())
    };
    // Moving old data is itself fallible: restore it if any later move fails.
    let prepare = (|| -> Result<(), AppError> {
        move_aside(
            persistence.settings_path(),
            aside.join("config").join("settings.json"),
        )?;
        for name in ["tabs.json", "prompts.json"] {
            move_aside(
                persistence.data_dir().join(name),
                aside.join("data").join(name),
            )?;
        }
        for dir in ["conversations", "attachments"] {
            move_aside(
                persistence.data_dir().join(dir),
                aside.join("data").join(dir),
            )?;
        }
        Ok(())
    })();
    if let Err(error) = prepare {
        return Err(rollback_error(error, &aside, moved_aside));
    }

    // 4. Install the staged files; on failure put the previous data back.
    let install = || -> Result<u32, AppError> {
        let mut installed = 0u32;
        for (name, kind) in &staged {
            let from = staging.path().join(name);
            let to = target_path(persistence, name, *kind);
            if let Some(parent) = to.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::rename(&from, &to).or_else(|_| {
                fs::copy(&from, &to)?;
                fs::remove_file(&from)
            })?;
            installed += 1;
        }
        Ok(installed)
    };
    match install() {
        Ok(files) => Ok(RestoreReport {
            files,
            aside_path: aside.to_string_lossy().into_owned(),
            restart_required: true,
        }),
        Err(e) => {
            // Roll back: remove partly installed new files and move the aside data back.
            for dir in ["conversations", "attachments"] {
                let _ = fs::remove_dir_all(persistence.data_dir().join(dir));
            }
            for name in ["tabs.json", "prompts.json"] {
                let _ = fs::remove_file(persistence.data_dir().join(name));
            }
            let _ = fs::remove_file(persistence.settings_path());
            Err(rollback_error(e, &aside, moved_aside))
        }
    }
}

// Keep the recovery directory if rollback fails and tell the user where the original files are.
fn rollback_error(cause: AppError, aside: &Path, moved: Vec<(PathBuf, PathBuf)>) -> AppError {
    let mut failed = false;
    for (from, to) in moved.into_iter().rev() {
        if let Some(parent) = from.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::rename(&to, &from).is_err() {
            failed = true;
        }
    }
    if failed {
        AppError::Io(format!(
            "{}; rollback incomplete, original data retained at {}",
            cause.message(),
            aside.display()
        ))
    } else {
        cause
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_ambiguous_attachment_names() {
        for name in [
            "attachments/name.",
            "attachments/name ",
            "attachments/a?b",
            "attachments/NUL.txt",
            "conversations/CON.json",
        ] {
            assert!(classify_entry(name).is_none());
        }
        assert!(classify_entry("attachments/file.png").is_some());
    }

    #[test]
    fn rollback_reports_recovery_location_on_failure() {
        let dir = tempfile::tempdir().unwrap();
        let aside = dir.path().join("aside");
        fs::create_dir(&aside).unwrap();
        let original = aside.join("settings.json");
        fs::write(&original, "original").unwrap();
        let destination = dir.path().join("blocked");
        fs::create_dir(&destination).unwrap();
        let error = rollback_error(
            AppError::Io("restore failed".into()),
            &aside,
            vec![(destination, original.clone())],
        );
        assert!(error.message().contains("rollback incomplete"));
        assert_eq!(fs::read_to_string(original).unwrap(), "original");
    }
}
