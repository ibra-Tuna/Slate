//! Identity constants and path helpers. No machine-specific paths live here:
//! every directory is resolved through Windows known folders at runtime.

use std::path::{Path, PathBuf};

use windows::Win32::UI::Shell::{
    FOLDERID_Desktop, FOLDERID_LocalAppData, FOLDERID_Programs, FOLDERID_RoamingAppData,
    FOLDERID_UserProgramFiles, FOLDERID_Windows,
};

use crate::win::{known_folder, wide};

pub const APP_NAME: &str = "Slate";
pub const APP_IDENTIFIER: &str = "dev.slate.workspace";
pub const APP_PUBLISHER: &str = "Slate contributors";
pub const APP_URL: &str = "https://github.com/ibra-Tuna/Slate";
pub const APP_EXE: &str = "slate.exe";
pub const DIRECTML_DLL: &str = "DirectML.dll";
pub const UNINSTALLER_EXE: &str = "uninstall.exe";
pub const LICENSE_FILE: &str = "LICENSE";
pub const NOTICES_FILE: &str = "THIRD-PARTY-NOTICES.txt";
pub const SHORTCUT_NAME: &str = "Slate.lnk";
pub const ARP_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Slate";
pub const APP_PATHS_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\App Paths\slate.exe";

/// Microsoft's official Evergreen WebView2 bootstrapper (stable fwlink, redirects to
/// the current bootstrapper). Override with `--webview2-url` or `SLATE_WEBVIEW2_URL`.
pub const WEBVIEW2_BOOTSTRAPPER_URL: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
pub const WEBVIEW2_DOWNLOAD_PAGE: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";
/// WebView2 EdgeUpdate client GUID used by Microsoft's registry detection recipe.
pub const WEBVIEW2_CLIENT_GUID: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

/// Ollama's official Windows installer and download page. Override with
/// `--ollama-url` / `SLATE_OLLAMA_INSTALLER_URL` when mirroring.
pub const OLLAMA_INSTALLER_URL: &str = "https://ollama.com/download/OllamaSetup.exe";
pub const OLLAMA_DOWNLOAD_PAGE: &str = "https://ollama.com/download/windows";
pub const OLLAMA_DAEMON_ADDR: &str = "127.0.0.1:11434";

/// Per-user default: `%LOCALAPPDATA%\Programs\Slate` via FOLDERID_UserProgramFiles.
pub fn default_install_dir() -> Result<PathBuf, String> {
    let base = known_folder(&FOLDERID_UserProgramFiles)
        .or_else(|_| known_folder(&FOLDERID_LocalAppData).map(|p| p.join("Programs")))?;
    Ok(base.join(APP_NAME))
}

pub fn local_app_data() -> Result<PathBuf, String> {
    known_folder(&FOLDERID_LocalAppData)
}

pub fn roaming_app_data() -> Result<PathBuf, String> {
    known_folder(&FOLDERID_RoamingAppData)
}

pub fn start_menu_programs() -> Result<PathBuf, String> {
    known_folder(&FOLDERID_Programs)
}

pub fn desktop_dir() -> Result<PathBuf, String> {
    known_folder(&FOLDERID_Desktop)
}

pub fn windows_dir() -> Option<PathBuf> {
    known_folder(&FOLDERID_Windows).ok()
}

/// Tauri's user data locations for `identifier = dev.slate.workspace`:
/// config/roaming (`%APPDATA%\dev.slate.workspace`) and local data
/// (`%LOCALAPPDATA%\dev.slate.workspace`). User workspaces, model files and
/// Ollama's own store are never inside these folders.
pub fn slate_user_data_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(p) = roaming_app_data() {
        dirs.push(p.join(APP_IDENTIFIER));
    }
    if let Ok(p) = local_app_data() {
        dirs.push(p.join(APP_IDENTIFIER));
    }
    dirs
}

/// Installer-owned logs live in `%LOCALAPPDATA%\Slate\Logs` (separate from app data).
pub fn installer_log_dir() -> Result<PathBuf, String> {
    Ok(local_app_data()?.join(APP_NAME).join("Logs"))
}

pub fn installer_log_file() -> Option<PathBuf> {
    installer_log_dir().ok().map(|d| d.join("SlateSetup.log"))
}

/// Installer scratch files in `%TEMP%\SlateSetup`.
pub fn temp_work_dir() -> PathBuf {
    std::env::temp_dir().join("SlateSetup")
}

/// SEC-10: a fresh, unguessable per-run folder under the installer scratch directory.
/// Downloads go here instead of a fixed `%TEMP%\SlateSetup\<name>` path that another
/// program running as the same user could pre-create or swap.
pub fn fresh_temp_work_dir() -> PathBuf {
    use windows::Win32::Security::Cryptography::{
        BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom,
    };
    let mut bytes = [0u8; 16];
    let status = unsafe { BCryptGenRandom(None, &mut bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) };
    let unique = if status.0 >= 0 {
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    } else {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        format!("{nanos:032x}")
    };
    temp_work_dir().join(format!("run-{}-{unique}", std::process::id()))
}

/// True when `dir` is the default per-user install folder (already private to the user).
pub fn is_default_install_dir(dir: &Path) -> bool {
    default_install_dir()
        .map(|d| normalize_for_compare(&d) == normalize_for_compare(dir))
        .unwrap_or(false)
}

/// SEC-13: for a custom install folder, replace inherited permissions with an explicit
/// DACL that only allows the current user, SYSTEM and Administrators (inheritable) to
/// write. The default folder in the user's own profile is left untouched.
/// Returns `true` when the folder was hardened, `false` for the default folder.
pub fn harden_install_dir(dir: &Path) -> Result<bool, String> {
    if is_default_install_dir(dir) {
        return Ok(false);
    }
    tighten_install_dir_acl(dir)?;
    Ok(true)
}

fn tighten_install_dir_acl(dir: &Path) -> Result<(), String> {
    use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, HANDLE, HLOCAL, LocalFree};
    use windows::Win32::Security::Authorization::{
        EXPLICIT_ACCESS_W, SE_FILE_OBJECT, SET_ACCESS, SetEntriesInAclW, SetNamedSecurityInfoW,
        TRUSTEE_IS_SID, TRUSTEE_IS_USER, TRUSTEE_IS_WELL_KNOWN_GROUP, TRUSTEE_W,
    };
    use windows::Win32::Security::{
        ACE_FLAGS, ACL, CreateWellKnownSid, DACL_SECURITY_INFORMATION, GetTokenInformation,
        PROTECTED_DACL_SECURITY_INFORMATION, PSID, TOKEN_QUERY, TOKEN_USER, TokenUser,
        WinBuiltinAdministratorsSid, WinLocalSystemSid,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    use windows::core::{PCWSTR, PWSTR};

    const FILE_ALL_ACCESS: u32 = 0x001F_01FF;
    // OBJECT_INHERIT_ACE (0x1) | CONTAINER_INHERIT_ACE (0x2)
    const INHERIT: ACE_FLAGS = ACE_FLAGS(0x3);

    struct Token(HANDLE);
    impl Drop for Token {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)
            .map_err(|e| format!("Could not open the current user token: {e}"))?;
        let token = Token(token);
        let mut len = 0u32;
        let _ = GetTokenInformation(token.0, TokenUser, None, 0, &mut len);
        if len == 0 {
            return Err("Could not read the current user SID".to_string());
        }
        let mut user_buf = vec![0u8; len as usize];
        GetTokenInformation(
            token.0,
            TokenUser,
            Some(user_buf.as_mut_ptr() as *mut core::ffi::c_void),
            len,
            &mut len,
        )
        .map_err(|e| format!("Could not read the current user SID: {e}"))?;
        let user_sid = (*(user_buf.as_ptr() as *const TOKEN_USER)).User.Sid;

        let mut system_buf = [0u8; 68];
        let mut system_len = system_buf.len() as u32;
        CreateWellKnownSid(
            WinLocalSystemSid,
            None,
            Some(PSID(system_buf.as_mut_ptr() as *mut core::ffi::c_void)),
            &mut system_len,
        )
        .map_err(|e| format!("Could not build the SYSTEM SID: {e}"))?;
        let system_sid = PSID(system_buf.as_mut_ptr() as *mut core::ffi::c_void);

        let mut admins_buf = [0u8; 68];
        let mut admins_len = admins_buf.len() as u32;
        CreateWellKnownSid(
            WinBuiltinAdministratorsSid,
            None,
            Some(PSID(admins_buf.as_mut_ptr() as *mut core::ffi::c_void)),
            &mut admins_len,
        )
        .map_err(|e| format!("Could not build the Administrators SID: {e}"))?;
        let admins_sid = PSID(admins_buf.as_mut_ptr() as *mut core::ffi::c_void);

        let entry = |sid: PSID, kind: windows::Win32::Security::Authorization::TRUSTEE_TYPE| {
            EXPLICIT_ACCESS_W {
                grfAccessPermissions: FILE_ALL_ACCESS,
                grfAccessMode: SET_ACCESS,
                grfInheritance: INHERIT,
                Trustee: TRUSTEE_W {
                    TrusteeForm: TRUSTEE_IS_SID,
                    TrusteeType: kind,
                    ptstrName: PWSTR(sid.0 as *mut u16),
                    ..Default::default()
                },
            }
        };
        let entries = [
            entry(user_sid, TRUSTEE_IS_USER),
            entry(system_sid, TRUSTEE_IS_WELL_KNOWN_GROUP),
            entry(admins_sid, TRUSTEE_IS_WELL_KNOWN_GROUP),
        ];
        let mut new_acl: *mut ACL = std::ptr::null_mut();
        let err = SetEntriesInAclW(Some(&entries), None, &mut new_acl);
        if err != ERROR_SUCCESS {
            return Err(format!(
                "Could not build the install folder permissions (error {})",
                err.0
            ));
        }
        let path_w = wide(&dir.to_string_lossy());
        let res = SetNamedSecurityInfoW(
            PCWSTR(path_w.as_ptr()),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            None,
            None,
            Some(new_acl),
            None,
        );
        let _ = LocalFree(Some(HLOCAL(new_acl as *mut core::ffi::c_void)));
        if res != ERROR_SUCCESS {
            return Err(format!(
                "Could not restrict permissions on {} (error {})",
                dir.display(),
                res.0
            ));
        }
    }
    Ok(())
}

pub fn start_menu_shortcut_path() -> Result<PathBuf, String> {
    Ok(start_menu_programs()?.join(SHORTCUT_NAME))
}

pub fn desktop_shortcut_path() -> Result<PathBuf, String> {
    Ok(desktop_dir()?.join(SHORTCUT_NAME))
}

/// Reject obviously unsafe install targets (drive roots, files, Windows dir). Paths are
/// normalized lexically first so `..`, `.` and duplicate separators cannot bypass the checks.
pub fn validate_install_dir(dir: &Path) -> Result<(), String> {
    if dir.as_os_str().is_empty() {
        return Err("Install location is empty.".into());
    }
    if !dir.is_absolute() {
        return Err("Install location must be an absolute path.".into());
    }
    let dir = normalize_lexical(dir)
        .ok_or_else(|| "Install location escapes its drive root.".to_string())?;
    if dir.parent().is_none() {
        return Err("Install location cannot be a drive root.".into());
    }
    if dir.exists() && !dir.is_dir() {
        return Err("Install location points to a file, not a folder.".into());
    }
    let normal = normalize_for_compare(&dir);
    if let Some(win) = windows_dir() {
        let win_norm = normalize_for_compare(&win);
        if normal == win_norm || normal.starts_with(&(win_norm + "\\")) {
            return Err("Install location cannot be inside the Windows folder.".into());
        }
    }
    Ok(())
}

/// Lexically resolve `.` and `..` components without touching the filesystem.
fn normalize_lexical(path: &Path) -> Option<PathBuf> {
    use std::path::Component;
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Prefix(p) => out.push(p.as_os_str()),
            Component::RootDir => out.push(Component::RootDir.as_os_str()),
            Component::CurDir => {}
            Component::Normal(n) => out.push(n),
            Component::ParentDir => {
                if !out.pop() {
                    return None;
                }
            }
        }
    }
    Some(out)
}

pub fn normalize_for_compare(p: &Path) -> String {
    let s = p.to_string_lossy().replace('/', "\\");
    let trimmed = s.trim_end_matches('\\');
    trimmed.to_ascii_lowercase()
}

/// True when `child` is the same path as, or nested under, `parent`.
pub fn path_is_under(child: &Path, parent: &Path) -> bool {
    let c = normalize_for_compare(child);
    let p = normalize_for_compare(parent);
    c == p || c.starts_with(&(p + "\\"))
}

/// Append a subfolder name to a directory, or use the directory as-is when the user
/// already selected a folder named Slate.
pub fn resolve_destination(selected: &Path) -> PathBuf {
    let ends_with_slate = selected
        .file_name()
        .map(|n| n.to_string_lossy().eq_ignore_ascii_case(APP_NAME))
        .unwrap_or(false);
    if ends_with_slate {
        selected.to_path_buf()
    } else {
        selected.join(APP_NAME)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_destination_adds_slate_subfolder() {
        assert_eq!(
            resolve_destination(Path::new(r"D:\Programs")),
            PathBuf::from(r"D:\Programs\Slate")
        );
        assert_eq!(
            resolve_destination(Path::new(r"D:\Programs\Slate")),
            PathBuf::from(r"D:\Programs\Slate")
        );
        assert_eq!(
            resolve_destination(Path::new(r"D:\Programs\slate")),
            PathBuf::from(r"D:\Programs\slate")
        );
    }

    #[test]
    fn custom_install_folder_permissions_are_restricted() {
        let dir = std::env::temp_dir().join(format!("slate-acl-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let hardened = harden_install_dir(&dir).unwrap();
        assert!(
            hardened,
            "a folder outside the default profile location is hardened"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fresh_temp_dirs_are_unique_and_under_scratch_root() {
        let a = fresh_temp_work_dir();
        let b = fresh_temp_work_dir();
        assert_ne!(a, b);
        let base = temp_work_dir();
        assert!(a.starts_with(&base));
        assert!(b.starts_with(&base));
    }
}
