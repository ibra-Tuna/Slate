//! `MANIFEST.json` verification for the local model folder (mirrors the lenient parsing in
//! `scripts/import-local-models.sh`): list or map shapes, entries keyed by `path`/`file`/`name`
//! with a `sha256` string, or `"rel/path": "<64 hex>"`. Files are stream-hashed with a fixed
//! buffer (never read whole into memory) and every path stays inside the model root.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::error::AppError;
use crate::models::{ManifestFileStatus, ManifestState};

const MANIFEST_NAME: &str = "MANIFEST.json";
const HASH_BUF: usize = 1024 * 1024;
const MAX_UNLISTED_SCAN: usize = 5000;

/// Normalises a manifest path: forward slashes, no leading `./`.
fn norm(s: &str) -> String {
    let s = s.replace('\\', "/");
    let mut s = s.as_str();
    while let Some(rest) = s.strip_prefix("./") {
        s = rest;
    }
    s.to_string()
}

fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn hash_of(o: &serde_json::Map<String, Value>) -> Option<String> {
    o.iter().find_map(|(k, v)| {
        let k = k.to_ascii_lowercase();
        match (k.as_str(), v) {
            ("sha256" | "sha-256", Value::String(h)) => Some(h.to_ascii_lowercase()),
            _ => None,
        }
    })
}

fn name_of(o: &serde_json::Map<String, Value>) -> Option<String> {
    ["path", "file", "name", "relpath", "relativePath"]
        .iter()
        .find_map(|k| o.get(*k).and_then(Value::as_str).map(str::to_string))
}

fn walk(v: &Value, key: Option<&str>, out: &mut Vec<(String, String)>) {
    match v {
        Value::Array(items) => items.iter().for_each(|x| walk(x, None, out)),
        Value::Object(o) => {
            let name = name_of(o).or_else(|| key.map(str::to_string));
            if let (Some(h), Some(n)) = (hash_of(o), name) {
                out.push((norm(&n), h));
            }
            for (k, child) in o {
                walk(child, Some(k), out);
            }
        }
        Value::String(s) => {
            if let Some(k) = key
                && is_hex64(s)
            {
                out.push((norm(k), s.to_ascii_lowercase()));
            }
        }
        _ => {}
    }
}

/// Entries `(relative path, expected sha256)` in manifest order, de-duplicated by path.
pub fn parse_manifest(text: &str) -> Result<Vec<(String, String)>, AppError> {
    let json: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| AppError::Config(format!("MANIFEST.json is not valid JSON: {e}")))?;
    let mut raw = Vec::new();
    walk(&json, None, &mut raw);
    let mut seen = BTreeMap::new();
    let mut out = Vec::new();
    for (p, h) in raw {
        if seen.insert(p.clone(), ()).is_none() {
            out.push((p, h));
        }
    }
    Ok(out)
}

/// True for relative paths made only of normal components (no `..`, root, prefix).
fn is_safe_relative(rel: &str) -> bool {
    !rel.is_empty()
        && Path::new(rel)
            .components()
            .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
}

/// Resolves `rel` against the candidate bases, returning a regular file that canonicalises
/// inside `canon_root` (blocks `..` and symlink escapes).
fn resolve_inside(bases: &[&Path], canon_root: &Path, rel: &str) -> Option<PathBuf> {
    if !is_safe_relative(rel) {
        return None;
    }
    bases.iter().find_map(|b| {
        let full = dunce::canonicalize(b.join(rel)).ok()?;
        (full.starts_with(canon_root) && full.is_file()).then_some(full)
    })
}

pub fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut f = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; HASH_BUF];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

/// Lists files under `root` (no symlink following), relative with `/`, capped.
fn list_files(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in rd.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            let p = entry.path();
            if ft.is_dir() {
                stack.push(p);
            } else if ft.is_file()
                && let Ok(rel) = p.strip_prefix(root)
            {
                out.push(rel.to_string_lossy().replace('\\', "/"));
                if out.len() >= MAX_UNLISTED_SCAN {
                    return out;
                }
            }
        }
    }
    out.sort();
    out
}

/// Verifies every manifest entry against disk and reports unlisted files. Blocking.
pub fn verify_manifest(root: &Path) -> Result<Vec<ManifestFileStatus>, AppError> {
    let canon_root = dunce::canonicalize(root)
        .map_err(|e| AppError::Io(format!("models folder {}: {e}", root.display())))?;
    let manifest_path = [
        canon_root.join(MANIFEST_NAME),
        canon_root.join("..").join(MANIFEST_NAME),
    ]
    .into_iter()
    .find(|p| p.is_file())
    .ok_or_else(|| AppError::Config(format!("no {MANIFEST_NAME} in {}", root.display())))?;
    let text = std::fs::read_to_string(&manifest_path)?;
    let entries = parse_manifest(&text)?;
    let manifest_dir = manifest_path.parent().unwrap_or(&canon_root).to_path_buf();
    let bases: [&Path; 2] = [&canon_root, &manifest_dir];

    let mut results = Vec::new();
    let mut listed = Vec::new();
    for (rel, expected) in entries {
        let status = match resolve_inside(&bases, &canon_root, &rel) {
            None => ManifestFileStatus {
                path: rel.clone(),
                expected: Some(expected),
                actual: None,
                state: ManifestState::Missing,
            },
            Some(full) => {
                if let Ok(r) = full.strip_prefix(&canon_root) {
                    listed.push(r.to_string_lossy().replace('\\', "/"));
                }
                let actual =
                    sha256_file(&full).map_err(|e| AppError::Io(format!("hash {rel}: {e}")))?;
                let state = if actual == expected {
                    ManifestState::Ok
                } else {
                    ManifestState::Mismatch
                };
                ManifestFileStatus {
                    path: rel.clone(),
                    expected: Some(expected),
                    actual: Some(actual),
                    state,
                }
            }
        };
        results.push(status);
    }
    for rel in list_files(&canon_root) {
        if rel == MANIFEST_NAME || listed.contains(&rel) {
            continue;
        }
        results.push(ManifestFileStatus {
            path: rel,
            expected: None,
            actual: None,
            state: ManifestState::Unlisted,
        });
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    fn write(dir: &Path, rel: &str, body: &str) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, body).unwrap();
    }

    fn state_of(r: &[ManifestFileStatus], path: &str) -> ManifestState {
        r.iter().find(|s| s.path == path).unwrap().state.clone()
    }

    #[test]
    fn list_shape_ok_mismatch_missing_unlisted() {
        let d = tempfile::tempdir().unwrap();
        write(d.path(), "a/good.gguf", "abc");
        write(d.path(), "bad.gguf", "abd");
        write(d.path(), "extra.bin", "x");
        let m = format!(
            r#"{{"files":[{{"path":"a\\good.gguf","sha256":"{ABC}"}},{{"path":"bad.gguf","sha256":"{ABC}"}},{{"path":"gone.gguf","sha256":"{ABC}"}}]}}"#
        );
        write(d.path(), "MANIFEST.json", &m);
        let r = verify_manifest(d.path()).unwrap();
        assert_eq!(state_of(&r, "a/good.gguf"), ManifestState::Ok);
        assert_eq!(state_of(&r, "bad.gguf"), ManifestState::Mismatch);
        assert_eq!(state_of(&r, "gone.gguf"), ManifestState::Missing);
        assert_eq!(state_of(&r, "extra.bin"), ManifestState::Unlisted);
        assert!(r.iter().all(|s| s.path != "MANIFEST.json"));
        let bad = r.iter().find(|s| s.path == "bad.gguf").unwrap();
        assert_eq!(bad.expected.as_deref(), Some(ABC));
        assert_ne!(bad.actual.as_deref(), Some(ABC));
    }

    #[test]
    fn map_shapes_and_parent_manifest() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("models");
        write(&root, "m.gguf", "abc");
        write(&root, "n.gguf", "abc");
        write(
            d.path(),
            "MANIFEST.json",
            &format!(
                r#"{{"models/m.gguf":"{}","n.gguf":{{"sha256":"{}"}}}}"#,
                ABC.to_uppercase(),
                ABC
            ),
        );
        let r = verify_manifest(&root).unwrap();
        assert_eq!(state_of(&r, "n.gguf"), ManifestState::Ok);
        // "models/m.gguf" is relative to the manifest's folder (the parent).
        assert_eq!(state_of(&r, "models/m.gguf"), ManifestState::Ok);
    }

    #[test]
    fn traversal_and_absolute_entries_are_never_read() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("root");
        write(&root, "ok.gguf", "abc");
        write(d.path(), "secret.txt", "abc");
        write(
            &root,
            "MANIFEST.json",
            &format!(
                r#"[{{"path":"../secret.txt","sha256":"{ABC}"}},{{"path":"/etc/passwd","sha256":"{ABC}"}},{{"path":"ok.gguf","sha256":"{ABC}"}}]"#
            ),
        );
        let r = verify_manifest(&root).unwrap();
        assert_eq!(state_of(&r, "../secret.txt"), ManifestState::Missing);
        assert_eq!(state_of(&r, "/etc/passwd"), ManifestState::Missing);
        assert_eq!(state_of(&r, "ok.gguf"), ManifestState::Ok);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_escape_is_missing() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("root");
        write(&root, "x", "");
        write(d.path(), "outside.bin", "abc");
        std::os::unix::fs::symlink(d.path().join("outside.bin"), root.join("link.gguf")).unwrap();
        write(
            &root,
            "MANIFEST.json",
            &format!(r#"[{{"path":"link.gguf","sha256":"{ABC}"}}]"#),
        );
        let r = verify_manifest(&root).unwrap();
        assert_eq!(state_of(&r, "link.gguf"), ManifestState::Missing);
    }

    #[test]
    fn streams_large_file_and_errors_without_manifest() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("big.bin");
        let mut h = Sha256::new();
        let chunk = vec![7u8; 700_000];
        let mut file = File::create(&f).unwrap();
        for _ in 0..5 {
            std::io::Write::write_all(&mut file, &chunk).unwrap();
            h.update(&chunk);
        }
        drop(file);
        let want: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(sha256_file(&f).unwrap(), want);
        assert!(matches!(
            verify_manifest(d.path()),
            Err(AppError::Config(_))
        ));
        write(d.path(), "MANIFEST.json", "{nope");
        assert!(matches!(
            verify_manifest(d.path()),
            Err(AppError::Config(_))
        ));
    }
}
