//! Windows Credential Manager cleanup for a full uninstall (DATA-4).
//!
//! Slate stores cloud provider API keys through `keyring` (service `"slate"`), which
//! on Windows writes generic credentials whose target name is `<provider>.slate`
//! (the old default was the bare service name `slate`). Only those entries are touched;
//! credentials that belong to other programs are never listed into logs or deleted.

use windows::Win32::Security::Credentials::{
    CRED_TYPE_GENERIC, CredDeleteW, CredEnumerateW, CredFree,
};
use windows::core::PCWSTR;

use crate::win::wide;

/// True for a Windows Credential Manager target name created by Slate's keychain store.
/// Slate's keyring service is `"slate"` and provider ids use only ASCII alphanumerics,
/// `-` and `_` (`validate_id`), so the target is exactly `slate` (legacy) or
/// `<provider>.slate` with no further dots.
pub fn is_slate_credential_target(target: &str) -> bool {
    let lower = target.trim().to_ascii_lowercase();
    if lower == "slate" {
        return true;
    }
    let Some(provider) = lower.strip_suffix(".slate") else {
        return false;
    };
    !provider.is_empty()
        && provider.len() <= 128
        && provider
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Delete every Windows Credential Manager entry that belongs to Slate.
/// Returns `(removed_count, warnings)`; warnings never contain secret values.
pub fn delete_slate_credentials() -> (usize, Vec<String>) {
    let mut count: u32 = 0;
    let mut raw: *mut *mut windows::Win32::Security::Credentials::CREDENTIALW =
        std::ptr::null_mut();
    let enumerated = unsafe { CredEnumerateW(PCWSTR::null(), None, &mut count, &mut raw) };
    if let Err(err) = enumerated {
        // ERROR_NOT_FOUND means this user has no stored credentials at all.
        if err.code().0 as u32 == 0x8007_04A8u32 {
            return (0, Vec::new());
        }
        return (
            0,
            vec![format!(
                "Could not list Windows Credential Manager entries to remove saved API keys: {}",
                err.message()
            )],
        );
    }
    if raw.is_null() || count == 0 {
        return (0, Vec::new());
    }

    let mut targets: Vec<String> = Vec::new();
    unsafe {
        let entries = std::slice::from_raw_parts(raw, count as usize);
        for &entry in entries {
            if entry.is_null() {
                continue;
            }
            let target = &*entry;
            if target.TargetName.0.is_null() {
                continue;
            }
            if let Ok(name) = target.TargetName.to_string()
                && is_slate_credential_target(&name)
            {
                targets.push(name);
            }
        }
        CredFree(raw as *const core::ffi::c_void);
    }

    let mut removed = 0usize;
    let mut warnings = Vec::new();
    for target in targets {
        let name_w = wide(&target);
        match unsafe { CredDeleteW(PCWSTR(name_w.as_ptr()), CRED_TYPE_GENERIC, None) } {
            Ok(()) => removed += 1,
            Err(err) => warnings.push(format!(
                "Could not remove the saved API key for '{target}' from Windows Credential Manager: {}",
                err.message()
            )),
        }
    }
    (removed, warnings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_only_slate_credential_targets() {
        assert!(is_slate_credential_target("slate"));
        assert!(is_slate_credential_target("openai.slate"));
        assert!(is_slate_credential_target("cp-1234.slate"));
        assert!(is_slate_credential_target("OpenAI.SLATE"));
        assert!(!is_slate_credential_target("github"));
        assert!(!is_slate_credential_target("slate.example.com"));
        assert!(!is_slate_credential_target("notslate"));
        assert!(!is_slate_credential_target(".slate"));
        assert!(!is_slate_credential_target("foo.bar.slate"));
        assert!(!is_slate_credential_target(""));
    }
}
