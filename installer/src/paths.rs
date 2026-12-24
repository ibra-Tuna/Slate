//! Identity constants and path helpers. No machine-specific paths live here:
//! every directory is resolved through Windows known folders at runtime.

use std::path::{Path, PathBuf};

use windows::Win32::UI::Shell::{
    FOLDERID_Desktop, FOLDERID_LocalAppData, FOLDERID_Programs, FOLDERID_RoamingAppData,
    FOLDERID_UserProgramFiles, FOLDERID_Windows,
};

use crate::win::known_folder;

pub const APP_NAME: &str = "Slate";
pub const APP_IDENTIFIER: &str = "dev.slate.workspace";
pub const APP_PUBLISHER: &str = "Slate contributors";
pub const APP_URL: &str = "https://github.com/ibra-Tuna/Slate";
pub const APP_EXE: &str = "slate.exe";
pub const DIRECTML_DLL: &str = "DirectML.dll";
pub const UNINSTALLER_EXE: &str = "uninstall.exe";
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
