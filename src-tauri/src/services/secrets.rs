//! API-key storage (Task 5.3): the OS keychain, never the webview or a JSON file.
//!
//! Keys are addressed by provider id under the keychain service [`SERVICE`]. No command
//! returns the raw secret: `secret_status` reports `{ stored, hint }` where `hint` is the last
//! four characters. Rust reads the key itself when a cloud turn starts
//! (`services/provider.rs`), so the key never crosses IPC.
//!
//! [`MemoryStore`] exists for tests and for platforms without a usable keychain (the commands
//! then report a clear `Secret` error instead of failing silently).

use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use crate::error::AppError;
use crate::models::SecretStatus;
use crate::services::persistence::validate_id;

/// Keychain service name shared by every Slate key.
pub const SERVICE: &str = "slate";
/// Longest secret accepted (provider keys are far smaller; this bounds keychain writes).
pub const MAX_SECRET_LEN: usize = 8192;
/// Characters shown by `secret_status`.
const HINT_CHARS: usize = 4;

/// Where secrets live. Implementations must never log the secret.
pub trait SecretStore: Send + Sync + std::fmt::Debug {
    fn set(&self, provider: &str, secret: &str) -> Result<(), AppError>;
    /// `None` when no entry exists.
    fn get(&self, provider: &str) -> Result<Option<String>, AppError>;
    /// Returns whether an entry existed.
    fn delete(&self, provider: &str) -> Result<bool, AppError>;
}

/// The OS keychain: Windows Credential Manager, macOS Keychain, Secret Service on Linux.
#[derive(Debug, Default)]
pub struct KeyringStore;

impl KeyringStore {
    fn entry(provider: &str) -> Result<keyring::Entry, AppError> {
        keyring::Entry::new(SERVICE, provider).map_err(map_keyring_error)
    }
}

/// Deliberately does **not** format the underlying error: `BadEncoding`/`BadDataFormat` carry
/// the stored bytes, which must never reach a log or the UI.
fn map_keyring_error(e: keyring::Error) -> AppError {
    let hint = match e {
        keyring::Error::NoDefaultStore | keyring::Error::PlatformFailure(_) => {
            "the OS keychain is not available on this machine; install a credential service or use a local model"
        }
        keyring::Error::NoStorageAccess(_) => "the OS keychain is locked; unlock it and try again",
        keyring::Error::TooLong(_, _) => "the keychain rejected a value that is too long",
        _ => "the OS keychain rejected the request",
    };
    AppError::Secret(hint.to_string())
}

impl SecretStore for KeyringStore {
    fn set(&self, provider: &str, secret: &str) -> Result<(), AppError> {
        Self::entry(provider)?
            .set_password(secret)
            .map_err(map_keyring_error)
    }

    fn get(&self, provider: &str) -> Result<Option<String>, AppError> {
        match Self::entry(provider)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(map_keyring_error(e)),
        }
    }

    fn delete(&self, provider: &str) -> Result<bool, AppError> {
        match Self::entry(provider)?.delete_credential() {
            Ok(()) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(e) => Err(map_keyring_error(e)),
        }
    }
}

/// In-memory store for tests (and a last-resort fallback). Never persisted.
#[derive(Debug, Default)]
pub struct MemoryStore {
    entries: RwLock<HashMap<String, String>>,
}

impl SecretStore for MemoryStore {
    fn set(&self, provider: &str, secret: &str) -> Result<(), AppError> {
        self.entries
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .insert(provider.to_string(), secret.to_string());
        Ok(())
    }

    fn get(&self, provider: &str) -> Result<Option<String>, AppError> {
        Ok(self
            .entries
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .get(provider)
            .cloned())
    }

    fn delete(&self, provider: &str) -> Result<bool, AppError> {
        Ok(self
            .entries
            .write()
            .unwrap_or_else(|p| p.into_inner())
            .remove(provider)
            .is_some())
    }
}

/// The secret service used by the commands and by cloud chat turns.
#[derive(Debug, Clone)]
pub struct Secrets {
    store: Arc<dyn SecretStore>,
}

impl Default for Secrets {
    fn default() -> Self {
        Self::os()
    }
}

impl Secrets {
    /// The OS keychain. Inert until the first call: no keychain probe at startup.
    pub fn os() -> Self {
        Self {
            store: Arc::new(KeyringStore),
        }
    }

    /// A specific store (tests use [`MemoryStore`]).
    pub fn with_store(store: Arc<dyn SecretStore>) -> Self {
        Self { store }
    }

    /// Stores (or, for an empty secret, deletes) the key for `provider`.
    pub fn set(&self, provider: &str, secret: &str) -> Result<(), AppError> {
        validate_id(provider)?;
        let secret = secret.trim();
        if secret.is_empty() {
            self.store.delete(provider)?;
            return Ok(());
        }
        if secret.len() > MAX_SECRET_LEN {
            return Err(AppError::Secret(format!(
                "that key is too long ({} bytes; the limit is {MAX_SECRET_LEN})",
                secret.len()
            )));
        }
        self.store.set(provider, secret)
    }

    /// The raw key, for outbound requests only.
    pub fn get(&self, provider: &str) -> Result<String, AppError> {
        validate_id(provider)?;
        self.store.get(provider)?.ok_or_else(|| {
            AppError::Secret(
                "no API key is saved for this provider; add one in Settings → Cloud".into(),
            )
        })
    }

    /// `{ stored, hint }`; the hint is the last four characters.
    pub fn status(&self, provider: &str) -> Result<SecretStatus, AppError> {
        validate_id(provider)?;
        let secret = self.store.get(provider)?;
        Ok(match secret {
            Some(s) if !s.is_empty() => SecretStatus {
                stored: true,
                hint: Some(last_chars(&s, HINT_CHARS)),
            },
            _ => SecretStatus {
                stored: false,
                hint: None,
            },
        })
    }

    /// Idempotent.
    pub fn delete(&self, provider: &str) -> Result<(), AppError> {
        validate_id(provider)?;
        self.store.delete(provider)?;
        Ok(())
    }
}

/// Last `n` characters (not bytes) of `s`.
fn last_chars(s: &str, n: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    chars[chars.len().saturating_sub(n)..].iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> Secrets {
        Secrets::with_store(Arc::new(MemoryStore::default()))
    }

    #[test]
    fn roundtrip_reports_only_the_last_four_characters() {
        let secrets = memory();
        secrets.set("cp-ab12", "  sk-test-9876  ").unwrap();
        let status = secrets.status("cp-ab12").unwrap();
        assert!(status.stored);
        assert_eq!(status.hint.as_deref(), Some("9876"));
        assert_eq!(secrets.get("cp-ab12").unwrap(), "sk-test-9876");

        secrets.delete("cp-ab12").unwrap();
        assert!(!secrets.status("cp-ab12").unwrap().stored);
        assert!(matches!(secrets.get("cp-ab12"), Err(AppError::Secret(_))));
        // idempotent
        secrets.delete("cp-ab12").unwrap();
    }

    #[test]
    fn empty_secret_clears_and_bad_ids_are_rejected() {
        let secrets = memory();
        secrets.set("cp-a", "key").unwrap();
        secrets.set("cp-a", "   ").unwrap();
        assert!(!secrets.status("cp-a").unwrap().stored);

        assert!(secrets.set("bad id", "key").is_err());
        assert!(secrets.status("../escape").is_err());
        assert!(
            secrets
                .set("cp-a", &"x".repeat(MAX_SECRET_LEN + 1))
                .is_err()
        );
    }

    #[test]
    fn hint_counts_characters_not_bytes() {
        assert_eq!(last_chars("abcdef", 4), "cdef");
        assert_eq!(last_chars("ab", 4), "ab");
        assert_eq!(last_chars("", 4), "");
        assert_eq!(last_chars("ключ", 2), "юч");
    }
}
