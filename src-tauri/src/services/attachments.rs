//! Attachment store (Task 2.4): binary files under `$APPLOCALDATA/attachments/<id>.<ext>`.
//!
//! Conversations store only ids and metadata, never bytes. The extension comes from the
//! sniffed content type, never from the user's file name, and ids are generated here
//! (`[0-9a-f]{32}`), so nothing the webview sends can name a path outside the folder.

use std::path::{Path, PathBuf};

use crate::error::AppError;
use crate::models::AttachmentMeta;
use crate::services::persistence::{validate_id, write_atomic};
use crate::services::request_builder::{AttachmentSource, MAX_IMAGE_BYTES};

/// Largest file the store accepts.
pub const MAX_ATTACHMENT_BYTES: u64 = 50 * 1024 * 1024;

/// `(mime, extension)` for content the store accepts.
const TEXT: (&str, &str) = ("text/plain", "txt");

#[derive(Debug, Clone)]
pub struct AttachmentStore {
    dir: PathBuf,
}

impl AttachmentStore {
    pub fn new(dir: impl Into<PathBuf>) -> Result<Self, AppError> {
        let dir = dir.into();
        std::fs::create_dir_all(&dir)?;
        Ok(Self { dir })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Stores `bytes`. `file_name` is display metadata only. `mime_hint` is ignored: the type
    /// is sniffed from the content.
    pub fn put(
        &self,
        file_name: &str,
        _mime_hint: Option<&str>,
        bytes: &[u8],
    ) -> Result<AttachmentMeta, AppError> {
        let size = bytes.len() as u64;
        if size == 0 {
            return Err(AppError::Config("the file is empty".into()));
        }
        if size > MAX_ATTACHMENT_BYTES {
            return Err(AppError::Config(format!(
                "the file is too large ({} MB, limit {} MB)",
                size / (1024 * 1024),
                MAX_ATTACHMENT_BYTES / (1024 * 1024)
            )));
        }
        let (mime, ext) = sniff(bytes).ok_or_else(|| {
            AppError::Config(
                "unsupported file type (images, PDF and plain text are accepted)".into(),
            )
        })?;
        if mime.starts_with("image/") && size > MAX_IMAGE_BYTES {
            return Err(AppError::Config(format!(
                "the image is too large ({} MB, limit {} MB)",
                size / (1024 * 1024),
                MAX_IMAGE_BYTES / (1024 * 1024)
            )));
        }
        let id = uuid::Uuid::new_v4().simple().to_string();
        let relative_path = format!("{id}.{ext}");
        write_atomic(&self.dir.join(&relative_path), bytes)?;
        Ok(AttachmentMeta {
            id,
            file_name: clean_name(file_name),
            mime_type: mime.to_string(),
            relative_path,
            size_bytes: size,
        })
    }

    /// Copies the file at `path` (e.g. from the open dialog or a drop) into the store.
    pub fn add_from_path(&self, path: &Path) -> Result<AttachmentMeta, AppError> {
        let meta = std::fs::metadata(path)?;
        if !meta.is_file() {
            return Err(AppError::Config("not a file".into()));
        }
        if meta.len() > MAX_ATTACHMENT_BYTES {
            return Err(AppError::Config(format!(
                "the file is too large ({} MB, limit {} MB)",
                meta.len() / (1024 * 1024),
                MAX_ATTACHMENT_BYTES / (1024 * 1024)
            )));
        }
        let bytes = std::fs::read(path)?;
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("attachment");
        self.put(name, None, &bytes)
    }

    /// Absolute path of attachment `id`.
    pub fn path_of(&self, id: &str) -> Result<PathBuf, AppError> {
        validate_id(id)?;
        for entry in std::fs::read_dir(&self.dir)?.flatten() {
            let path = entry.path();
            if path.file_stem().and_then(|s| s.to_str()) == Some(id) && path.is_file() {
                return Ok(path);
            }
        }
        Err(AppError::Io(format!("attachment {id} not found")))
    }

    /// Deletes attachment `id`. Missing is not an error.
    pub fn remove(&self, id: &str) -> Result<(), AppError> {
        match self.path_of(id) {
            Ok(path) => Ok(std::fs::remove_file(path)?),
            Err(AppError::Io(_)) => Ok(()),
            Err(e) => Err(e),
        }
    }
}

impl AttachmentSource for AttachmentStore {
    fn read(&self, id: &str) -> Result<Vec<u8>, AppError> {
        let path = self.path_of(id)?;
        if std::fs::metadata(&path)?.len() > MAX_IMAGE_BYTES {
            return Err(AppError::Config(format!("attachment {id} is too large")));
        }
        let bytes = std::fs::read(path)?;
        match sniff(&bytes) {
            Some((mime, _)) if mime.starts_with("image/") => Ok(bytes),
            _ => Err(AppError::Config(format!(
                "attachment {id} is not an image and cannot be sent as an image input"
            ))),
        }
    }
}

/// Content type from magic bytes; valid UTF-8 without NUL is plain text.
pub fn sniff(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some(("image/png", "png"))
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(("image/jpeg", "jpg"))
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(("image/gif", "gif"))
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("image/webp", "webp"))
    } else if bytes.starts_with(b"%PDF-") {
        Some(("application/pdf", "pdf"))
    } else if !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok() {
        Some(TEXT)
    } else {
        None
    }
}

/// Display name: last path component, no control characters, at most 200 chars.
fn clean_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let cleaned: String = base.chars().filter(|c| !c.is_control()).take(200).collect();
    if cleaned.trim().is_empty() {
        "attachment".into()
    } else {
        cleaned
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];

    #[test]
    fn put_sniffs_type_and_ignores_file_name_extension() {
        let dir = tempfile::tempdir().unwrap();
        let store = AttachmentStore::new(dir.path().join("a")).unwrap();
        let meta = store
            .put("../../evil.exe", Some("application/x-msdownload"), PNG)
            .unwrap();
        assert_eq!(meta.mime_type, "image/png");
        assert!(meta.relative_path.ends_with(".png"));
        assert_eq!(meta.file_name, "evil.exe");
        assert_eq!(store.read(&meta.id).unwrap(), PNG);
        assert!(store.path_of(&meta.id).unwrap().starts_with(store.dir()));
    }

    #[test]
    fn rejects_empty_binary_unknown_and_oversize() {
        let dir = tempfile::tempdir().unwrap();
        let store = AttachmentStore::new(dir.path()).unwrap();
        assert!(store.put("a", None, b"").is_err());
        assert!(store.put("a", None, &[0, 1, 2, 3]).is_err());
        let big = vec![b'a'; (MAX_ATTACHMENT_BYTES + 1) as usize];
        assert!(store.put("a", None, &big).is_err());
        let mut big_png = PNG.to_vec();
        big_png.resize((MAX_IMAGE_BYTES + 1) as usize, 0);
        assert!(store.put("a.png", None, &big_png).is_err());
        assert_eq!(
            store.put("n.md", None, b"hello").unwrap().mime_type,
            "text/plain"
        );
    }

    #[test]
    fn remove_is_idempotent_and_traversal_safe() {
        let dir = tempfile::tempdir().unwrap();
        let store = AttachmentStore::new(dir.path()).unwrap();
        let meta = store.put("a.png", None, PNG).unwrap();
        store.remove(&meta.id).unwrap();
        store.remove(&meta.id).unwrap();
        assert!(store.path_of(&meta.id).is_err());
        assert!(store.remove("../x").is_err());
        assert!(store.path_of("a/b").is_err());
    }

    #[test]
    fn image_source_rejects_non_images() {
        let dir = tempfile::tempdir().unwrap();
        let store = AttachmentStore::new(dir.path()).unwrap();
        let text = store.put("note.txt", None, b"hello").unwrap();
        assert!(store.read(&text.id).is_err());
        let png = store.put("a.png", None, PNG).unwrap();
        assert_eq!(store.read(&png.id).unwrap(), PNG);
    }

    #[test]
    fn add_from_path_copies() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("shot.bin");
        std::fs::write(&src, PNG).unwrap();
        let store = AttachmentStore::new(dir.path().join("store")).unwrap();
        let meta = store.add_from_path(&src).unwrap();
        assert_eq!(meta.file_name, "shot.bin");
        assert_eq!(meta.mime_type, "image/png");
        assert!(src.exists());
        assert!(store.add_from_path(dir.path()).is_err());
    }
}
