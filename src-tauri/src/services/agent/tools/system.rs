//! Dedicated OS actions with explicit policy: folder creation, opening apps/paths, and a
//! platform shell. Everything here is approval-gated by the agent loop; these functions only
//! enforce path/root safety and perform the action after approval.

use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use serde_json::Value;
use tokio_util::sync::CancellationToken;

use super::{ToolOutput, shell};
use crate::error::AppError;
use crate::services::agent::registry::{arg_str, arg_str_vec, arg_u32};
use crate::services::workspace::check_path_syntax;

fn home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    let var = std::env::var_os("USERPROFILE");
    #[cfg(not(windows))]
    let var = std::env::var_os("HOME");
    var.filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn canonicalize_deepest(path: &Path) -> Result<PathBuf, AppError> {
    let mut missing: Vec<std::ffi::OsString> = Vec::new();
    let mut cur = path.to_path_buf();
    loop {
        if cur.exists() {
            let mut real = dunce::canonicalize(&cur)
                .map_err(|e| AppError::Io(format!("cannot resolve {}: {e}", cur.display())))?;
            for part in missing.into_iter().rev() {
                real.push(part);
            }
            return Ok(real);
        }
        let Some(name) = cur.file_name().map(|n| n.to_os_string()) else {
            return Err(AppError::PathEscape(format!(
                "{} has no existing parent",
                path.display()
            )));
        };
        missing.push(name);
        if !cur.pop() {
            return Err(AppError::PathEscape(format!(
                "{} has no existing parent",
                path.display()
            )));
        }
    }
}

/// Home folder tree + optional workspace root. Used for create_folder/open_path/open_app files.
pub fn allowed_roots(workspace_root: Option<&Path>) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(home) = home_dir() {
        for candidate in [
            home.clone(),
            home.join("Documents"),
            home.join("Desktop"),
            home.join("Downloads"),
        ] {
            if candidate.is_dir() {
                roots.push(dunce::canonicalize(&candidate).unwrap_or(candidate));
            }
        }
    }
    if let Some(ws) = workspace_root {
        roots.push(dunce::canonicalize(ws).unwrap_or_else(|_| ws.to_path_buf()));
    }
    roots
}

fn forbidden_roots() -> Vec<PathBuf> {
    #[cfg(windows)]
    let mut out = Vec::new();
    #[cfg(not(windows))]
    let out: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    for key in ["WINDIR", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"] {
        if let Some(v) = std::env::var_os(key) {
            let p = PathBuf::from(v);
            if p.is_dir() {
                out.push(dunce::canonicalize(&p).unwrap_or(p));
            }
        }
    }
    out
}

fn expand_user(raw: &str) -> String {
    let trimmed = raw.trim();
    let rest = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"));
    match rest {
        Some(tail) => home_dir()
            .map(|h| h.join(tail).to_string_lossy().into_owned())
            .unwrap_or_else(|| trimmed.to_string()),
        None if trimmed == "~" => home_dir()
            .map(|h| h.to_string_lossy().into_owned())
            .unwrap_or_else(|| trimmed.to_string()),
        None => trimmed.to_string(),
    }
}

/// Resolve a user/model path under the allowed roots. Relative paths resolve against the
/// workspace root when open, else the home folder.
pub fn resolve_allowed(raw: &str, workspace_root: Option<&Path>) -> Result<PathBuf, AppError> {
    let expanded = expand_user(raw);
    if expanded.trim().is_empty() {
        return Err(AppError::Config("path is empty".into()));
    }
    check_path_syntax(&expanded, cfg!(windows))?;
    let p = Path::new(&expanded);
    let base = workspace_root
        .map(Path::to_path_buf)
        .or_else(home_dir)
        .ok_or_else(|| AppError::Config("no home folder or workspace is available".into()))?;
    let joined = if p.is_absolute() {
        p.to_path_buf()
    } else {
        base.join(p)
    };
    let abs = canonicalize_deepest(&joined)?;
    let roots = allowed_roots(workspace_root);
    if !roots.iter().any(|root| abs.starts_with(root)) {
        return Err(AppError::PermissionDenied(format!(
            "{} is outside the allowed folders (home, Documents, Desktop, Downloads, workspace)",
            abs.display()
        )));
    }
    if forbidden_roots().iter().any(|f| abs.starts_with(f)) {
        return Err(AppError::PermissionDenied(format!(
            "{} is in a protected system folder",
            abs.display()
        )));
    }
    // Defense in depth: no lexical parent traversal left.
    if abs.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(AppError::PathEscape("path contains `..`".into()));
    }
    Ok(abs)
}

/// Resolve an existing directory under allowed roots for `run_shell` (`cwd`).
pub fn resolve_cwd(raw: Option<&str>, workspace_root: Option<&Path>) -> Result<PathBuf, AppError> {
    let fallback = workspace_root
        .map(Path::to_path_buf)
        .or_else(home_dir)
        .ok_or_else(|| AppError::Config("no working directory is available".into()))?;
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(fallback);
    };
    let abs = resolve_allowed(raw, workspace_root)?;
    if !abs.is_dir() {
        return Err(AppError::Config(format!(
            "cwd is not a directory: {}",
            abs.display()
        )));
    }
    Ok(abs)
}

pub fn create_folder(args: &Value, workspace_root: Option<&Path>) -> ToolOutput {
    let Some(raw) = arg_str(args, "path") else {
        return ToolOutput::error("missing required argument `path`");
    };
    match resolve_allowed(raw, workspace_root) {
        Ok(abs) => {
            if abs.is_dir() {
                return ToolOutput::ok(format!("Folder already exists: {}", abs.display()));
            }
            if abs.exists() {
                return ToolOutput::error(format!("A file already exists at {}", abs.display()));
            }
            match std::fs::create_dir_all(&abs) {
                Ok(()) => ToolOutput::ok(format!("Created folder {}", abs.display())),
                Err(e) => ToolOutput::error(format!("Could not create {}: {e}", abs.display())),
            }
        }
        Err(e) => ToolOutput::error(format!("{}: {}", e.kind(), e.message())),
    }
}

pub fn open_path(args: &Value, workspace_root: Option<&Path>) -> ToolOutput {
    let Some(raw) = arg_str(args, "path") else {
        return ToolOutput::error("missing required argument `path`");
    };
    let abs = match resolve_allowed(raw, workspace_root) {
        Ok(a) => a,
        Err(e) => return ToolOutput::error(format!("{}: {}", e.kind(), e.message())),
    };
    if !abs.exists() {
        return ToolOutput::error(format!("Path does not exist: {}", abs.display()));
    }
    if let Err(why) = check_open_path_allowed(&abs) {
        return ToolOutput::error(why);
    }
    match tauri_plugin_opener::open_path(&abs, None::<&str>) {
        Ok(()) => ToolOutput::ok(format!("Opened {}", abs.display())),
        Err(e) => ToolOutput::error(format!("Could not open {}: {e}", abs.display())),
    }
}

/// Find an executable on PATH (includes PATHEXT variants on Windows).
pub fn which_in_path(name: &str) -> Option<PathBuf> {
    let candidate = Path::new(name);
    if candidate.is_absolute() && candidate.is_file() {
        return Some(candidate.to_path_buf());
    }
    let path = std::env::var_os("PATH")?;
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
            .split(';')
            .filter(|s| !s.is_empty())
            .map(|s| s.to_ascii_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };
    let has_ext = candidate.extension().is_some();
    for dir in std::env::split_paths(&path) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        let direct = dir.join(name);
        if direct.is_file() {
            return Some(direct);
        }
        if cfg!(windows) && !has_ext {
            for ext in &exts {
                let p = dir.join(format!("{name}{ext}"));
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    None
}

#[cfg(windows)]
fn app_paths_lookup(app: &str) -> Option<PathBuf> {
    use windows::Win32::System::Registry::{
        HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW,
    };
    use windows::core::PCWSTR;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    let exe_name = if app.to_ascii_lowercase().ends_with(".exe") {
        app.to_string()
    } else {
        format!("{app}.exe")
    };
    let sub = wide(&format!(
        "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{exe_name}"
    ));
    for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let mut buf = [0u16; 1024];
        let mut size = (buf.len() * 2) as u32;
        let ok = unsafe {
            RegGetValueW(
                root,
                PCWSTR(sub.as_ptr()),
                PCWSTR::null(),
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr() as *mut core::ffi::c_void),
                Some(&mut size),
            )
        };
        if ok.is_ok() {
            let len = (size as usize / 2).saturating_sub(1).min(buf.len());
            let path = String::from_utf16_lossy(&buf[..len])
                .trim()
                .trim_matches('"')
                .to_string();
            let p = PathBuf::from(path);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

const SHELL_HOSTS: &[&str] = &[
    "cmd",
    "cmd.exe",
    "powershell",
    "powershell.exe",
    "pwsh",
    "pwsh.exe",
    "wscript",
    "wscript.exe",
    "cscript",
    "cscript.exe",
    "mshta",
    "mshta.exe",
    "regsvr32",
    "regsvr32.exe",
    "rundll32",
    "rundll32.exe",
    "bash",
    "bash.exe",
    "sh",
    "sh.exe",
    "wsl",
    "wsl.exe",
    "wt",
    "wt.exe",
];

/// Extensions `open_path` may hand to the OS default handler (SEC-22 allow-list: folders plus
/// known document, image, spreadsheet, presentation and media types — not executables, scripts,
/// installers, help files or macro-enabled formats).
pub const OPEN_DOCUMENT_EXTENSIONS: &[&str] = &[
    "txt", "md", "markdown", "log", "csv", "tsv", "rtf", "pdf", "epub", "png", "jpg", "jpeg",
    "gif", "webp", "bmp", "ico", "tif", "tiff", "svg", "docx", "xlsx", "pptx", "odt", "ods", "odp",
    "mp3", "wav", "m4a", "ogg", "mp4", "webm", "mov", "mkv",
];

fn lower_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

fn extension_of(p: &Path) -> String {
    p.extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

fn is_shell_host(p: &Path) -> bool {
    let name = lower_name(p);
    SHELL_HOSTS.contains(&name.as_str())
}

fn has_executable_bit(p: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = p.metadata() {
            return meta.permissions().mode() & 0o111 != 0;
        }
    }
    #[cfg(not(unix))]
    let _ = p;
    false
}

/// SEC-22: folders and an explicit allow-list of document/image/media types may be opened with
/// the OS default handler. Everything else (scripts, installers, help files, macro documents,
/// unknown types) is refused with a clear message.
pub fn check_open_path_allowed(p: &Path) -> Result<(), String> {
    if p.is_dir() {
        return Ok(());
    }
    let ext = extension_of(p);
    if ext.is_empty() || !OPEN_DOCUMENT_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "Refusing to open {} with the default handler: Slate only opens folders and document, image and media files (txt, md, pdf, png, jpg, csv, docx, xlsx, ...). Use open_app with approval or run_shell for other types",
            p.display()
        ));
    }
    if has_executable_bit(p) {
        return Err(format!(
            "Refusing to open executable {} with the default handler",
            p.display()
        ));
    }
    Ok(())
}

/// True for executables/scripts/installers/other types that must not be silently opened via the
/// default handler (SEC-22 allow-list based).
pub fn is_risky_path(p: &Path) -> bool {
    if p.is_dir() {
        return false;
    }
    if check_open_path_allowed(p).is_err() {
        return true;
    }
    false
}

fn is_plain_exe(p: &Path) -> bool {
    let ext = extension_of(p);
    if ext == "exe" || ext == "com" {
        return true;
    }
    #[cfg(unix)]
    if let Ok(meta) = p.metadata() {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 != 0 {
            return true;
        }
    }
    #[cfg(not(unix))]
    let _ = p;
    false
}

pub(crate) enum OpenAppTarget {
    Exe(PathBuf),
    Path(PathBuf),
}

fn resolve_exe_path(path: PathBuf) -> Result<PathBuf, AppError> {
    let path = dunce::canonicalize(&path).unwrap_or(path);
    if is_shell_host(&path) {
        return Err(AppError::PermissionDenied(format!(
            "{} is a shell/script host; use the approval-gated run_shell tool for shell commands",
            path.display()
        )));
    }
    if is_risky_path(&path) && !is_plain_exe(&path) {
        return Err(AppError::PermissionDenied(format!(
            "Refusing to launch script/installer {} directly; use run_shell with approval",
            path.display()
        )));
    }
    if !is_plain_exe(&path) {
        return Err(AppError::Config(format!(
            "{} is not an executable",
            path.display()
        )));
    }
    Ok(path)
}

/// Rejects argument forms that could smuggle URL/script schemes to a launched app.
pub(crate) fn validate_open_app_args(extra: &[String]) -> Result<(), AppError> {
    for arg in extra {
        let lower = arg.to_ascii_lowercase();
        let bad = arg.contains('\0')
            || lower.contains("://")
            || lower.starts_with("mailto:")
            || lower.starts_with("javascript:")
            || lower.starts_with("data:")
            || lower.starts_with("file:");
        if bad {
            return Err(AppError::PermissionDenied(format!(
                "Refusing unsafe open_app argument `{arg}`"
            )));
        }
    }
    Ok(())
}

pub(crate) fn resolve_open_app_target(
    app: &str,
    workspace_root: Option<&Path>,
) -> Result<OpenAppTarget, AppError> {
    let expanded = expand_user(app);
    let direct = Path::new(&expanded);
    let path_like = direct.is_absolute()
        || expanded.contains('\\')
        || expanded.contains('/')
        || expanded.starts_with('~');
    if path_like {
        // Relative/absolute folders and documents under allowed roots open with the OS handler.
        if let Ok(abs) = resolve_allowed(app, workspace_root) {
            if abs.is_dir() {
                return Ok(OpenAppTarget::Path(abs));
            }
            if abs.is_file() {
                if is_shell_host(&abs) {
                    return Err(AppError::PermissionDenied(format!(
                        "{} is a shell/script host; use the approval-gated run_shell tool for shell commands",
                        abs.display()
                    )));
                }
                if is_plain_exe(&abs) {
                    return Ok(OpenAppTarget::Exe(resolve_exe_path(abs)?));
                }
                if is_risky_path(&abs) {
                    return Err(AppError::PermissionDenied(format!(
                        "Refusing to launch script/installer {} directly; use run_shell with approval",
                        abs.display()
                    )));
                }
                return Ok(OpenAppTarget::Path(abs));
            }
        }
        if direct.is_file() {
            return Ok(OpenAppTarget::Exe(resolve_exe_path(direct.to_path_buf())?));
        }
        return Err(AppError::Config(format!(
            "Application or path not found: {expanded}"
        )));
    }
    if let Some(found) = which_in_path(&expanded) {
        return Ok(OpenAppTarget::Exe(resolve_exe_path(found)?));
    }
    #[cfg(windows)]
    if let Some(found) = app_paths_lookup(&expanded) {
        return Ok(OpenAppTarget::Exe(resolve_exe_path(found)?));
    }
    Err(AppError::Config(format!(
        "Application `{app}` was not found on PATH or in Windows App Paths"
    )))
}

pub fn open_app(args: &Value, workspace_root: Option<&Path>) -> ToolOutput {
    let Some(app) = arg_str(args, "app") else {
        return ToolOutput::error("missing required argument `app`");
    };
    let app = app.trim();
    if app.is_empty() {
        return ToolOutput::error("application name is empty");
    }
    let target = match resolve_open_app_target(app, workspace_root) {
        Ok(t) => t,
        Err(e) => return ToolOutput::error(format!("{}: {}", e.kind(), e.message())),
    };
    let exe = match target {
        OpenAppTarget::Path(abs) => {
            return match tauri_plugin_opener::open_path(&abs, None::<&str>) {
                Ok(()) => ToolOutput::ok(format!("Opened {}", abs.display())),
                Err(e) => ToolOutput::error(format!("Could not open {}: {e}", abs.display())),
            };
        }
        OpenAppTarget::Exe(exe) => exe,
    };
    let extra = arg_str_vec(args, "args");
    if let Err(e) = validate_open_app_args(&extra) {
        return ToolOutput::error(format!("{}: {}", e.kind(), e.message()));
    }
    let mut cmd = std::process::Command::new(&exe);
    cmd.args(&extra)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    match cmd.spawn() {
        Ok(_) => {
            let shown = if extra.is_empty() {
                exe.display().to_string()
            } else {
                format!("{} {}", exe.display(), extra.join(" "))
            };
            ToolOutput::ok(format!("Launched {shown}"))
        }
        Err(e) => ToolOutput::error(format!("Could not launch {}: {e}", exe.display())),
    }
}

fn timeout_of(args: &Value) -> Duration {
    let secs = ["timeout_secs", "timeout"]
        .iter()
        .find_map(|k| arg_u32(args, k))
        .unwrap_or(shell::DEFAULT_TIMEOUT_SECS)
        .clamp(1, shell::MAX_TIMEOUT_SECS);
    Duration::from_secs(secs.into())
}

pub async fn run_shell(
    args: &Value,
    workspace_root: Option<&Path>,
    cancel: &CancellationToken,
) -> ToolOutput {
    let Some(command) = arg_str(args, "command")
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return ToolOutput::error("missing required argument `command`");
    };
    let cwd = match resolve_cwd(arg_str(args, "cwd"), workspace_root) {
        Ok(c) => c,
        Err(e) => return ToolOutput::error(format!("{}: {}", e.kind(), e.message())),
    };
    shell::run_command_line(command, &cwd, timeout_of(args), cancel).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn create_folder_stays_inside_workspace_and_rejects_escape() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path();
        let ok = create_folder(&json!({"path": "nested/new folder"}), Some(ws));
        assert!(!ok.is_error, "{}", ok.text);
        assert!(ws.join("nested/new folder").is_dir());
        let bad = create_folder(&json!({"path": "../outside-escape"}), Some(ws));
        assert!(bad.is_error);
    }

    #[test]
    fn open_path_rejects_missing_and_outside_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let missing = open_path(&json!({"path": "nope.txt"}), Some(tmp.path()));
        assert!(missing.is_error);
        #[cfg(windows)]
        let outside = resolve_allowed("C:\\Windows\\System32", Some(tmp.path()));
        #[cfg(not(windows))]
        let outside = resolve_allowed("/etc", Some(tmp.path()));
        assert!(outside.is_err());
    }

    #[test]
    fn open_path_allows_only_document_image_and_media_types() {
        for (name, ok) in [
            ("x.pdf", true),
            ("x.png", true),
            ("x.md", true),
            ("x.docx", true),
            ("x.xlsx", true),
            ("x.csv", true),
            ("x.txt", true),
            ("x.msc", false),
            ("x.chm", false),
            ("x.appref-ms", false),
            ("x.msp", false),
            ("x.wsc", false),
            ("x.exe", false),
            ("x.bat", false),
            ("x.docm", false),
            ("x.ps1", false),
            ("x.iso", false),
            ("x.vhdx", false),
            ("x.xll", false),
            ("x.unknown", false),
        ] {
            assert_eq!(
                check_open_path_allowed(Path::new(name)).is_ok(),
                ok,
                "{name}"
            );
        }
        let dir = tempfile::tempdir().unwrap();
        assert!(
            check_open_path_allowed(dir.path()).is_ok(),
            "folders allowed"
        );
    }

    #[test]
    fn which_finds_an_absolute_executable() {
        let tmp = tempfile::tempdir().unwrap();
        let exe = tmp
            .path()
            .join(if cfg!(windows) { "tool.exe" } else { "tool" });
        std::fs::write(&exe, b"x").unwrap();
        let found = which_in_path(&exe.to_string_lossy()).unwrap();
        assert_eq!(found, exe);
    }

    #[tokio::test]
    async fn run_shell_runs_in_allowed_cwd_and_shows_argv_target() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path();
        let out = run_shell(
            &json!({"command": "echo slate-ok"}),
            Some(ws),
            &CancellationToken::new(),
        )
        .await;
        assert!(!out.is_error, "{}", out.text);
        assert!(out.text.contains("slate-ok"), "{}", out.text);

        let sb = crate::services::workspace::Sandbox::new(
            dunce::canonicalize(ws).unwrap(),
            false,
            vec![],
        );
        let target = crate::services::agent::registry::resolve_target(
            &sb,
            Some(ws),
            "run_shell",
            &json!({"command": "echo hi", "cwd": "."}),
        )
        .unwrap();
        assert!(target.argv.as_ref().is_some_and(|a| a.len() >= 3));
        assert!(target.abs.is_some());
    }
}
