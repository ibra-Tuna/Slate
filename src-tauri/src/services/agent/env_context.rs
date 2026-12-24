//! OS-aware environment context appended to the latest user message (never the frozen prompt).
//! Mirrors OpenCode's built-in `<env>` instructions: platform, shell, workspace/root, date and
//! allowed action roots, so the model never has to guess the operating system.

use std::path::Path;

fn home_dir() -> Option<std::path::PathBuf> {
    #[cfg(windows)]
    let var = std::env::var_os("USERPROFILE");
    #[cfg(not(windows))]
    let var = std::env::var_os("HOME");
    var.filter(|v| !v.is_empty()).map(std::path::PathBuf::from)
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn windows_version() -> Option<String> {
    use windows::Win32::System::Registry::{HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW};
    use windows::core::PCWSTR;

    let read = |name: &str| -> Option<String> {
        let sub = wide("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion");
        let val = wide(name);
        let mut buf = [0u16; 256];
        let mut size = (buf.len() * 2) as u32;
        let ok = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                PCWSTR(sub.as_ptr()),
                PCWSTR(val.as_ptr()),
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr() as *mut core::ffi::c_void),
                Some(&mut size),
            )
        };
        if ok.is_err() {
            return None;
        }
        let len = (size as usize / 2).saturating_sub(1).min(buf.len());
        let s = String::from_utf16_lossy(&buf[..len]);
        let s = s.trim().to_string();
        (!s.is_empty()).then_some(s)
    };
    let product = read("ProductName");
    let build = read("CurrentBuildNumber");
    let display = read("DisplayVersion");
    match (product, build) {
        (Some(p), Some(b)) => {
            // Windows 11 still reports ProductName "Windows 10" in the registry for compatibility.
            let name = if b.parse::<u32>().is_ok_and(|n| n >= 22000) && p.contains("Windows 10") {
                p.replace("Windows 10", "Windows 11")
            } else {
                p
            };
            Some(match display {
                Some(d) => format!("{name} (build {b}, {d})"),
                None => format!("{name} (build {b})"),
            })
        }
        _ => None,
    }
}

pub fn os_description() -> String {
    #[cfg(windows)]
    {
        if let Some(v) = windows_version() {
            return format!("Windows ({v}) [windows]");
        }
        "Windows [windows]".to_string()
    }
    #[cfg(not(windows))]
    {
        format!("{} [{}]", std::env::consts::OS, std::env::consts::OS)
    }
}

pub fn shell_description() -> &'static str {
    #[cfg(windows)]
    {
        "PowerShell (run_shell prefers pwsh, then Windows PowerShell, then cmd.exe fallback; use PowerShell syntax unless cmd fallback is active)"
    }
    #[cfg(not(windows))]
    {
        "POSIX shell (run_shell uses bash/zsh/sh -c)"
    }
}

fn home_roots() -> Vec<std::path::PathBuf> {
    let Some(home) = home_dir() else {
        return Vec::new();
    };
    let mut roots = vec![home.clone()];
    for dir in ["Documents", "Desktop", "Downloads"] {
        let p = home.join(dir);
        if p.is_dir() {
            roots.push(p);
        }
    }
    roots
}

/// Human-readable allowed roots for the env block (home, Documents, Desktop, Downloads + workspace).
pub fn allowed_roots_summary(workspace_root: Option<&Path>) -> String {
    let mut parts: Vec<String> = home_roots()
        .into_iter()
        .map(|p| p.display().to_string())
        .collect();
    if let Some(w) = workspace_root {
        parts.push(format!("{} (workspace)", w.display()));
    }
    if parts.is_empty() {
        "none".into()
    } else {
        parts.join("; ")
    }
}

/// Dynamic environment block appended to the latest user message. Keep it small and factual.
pub fn env_context(workspace_root: Option<&Path>) -> String {
    let today = chrono::Local::now().format("%Y-%m-%d");
    let cwd = workspace_root
        .map(|p| p.display().to_string())
        .unwrap_or_else(|| {
            home_dir()
                .map(|p| p.display().to_string())
                .unwrap_or_else(|| ".".into())
        });
    let git = workspace_root
        .map(|p| p.join(".git").exists())
        .unwrap_or(false);
    let ws = workspace_root
        .map(|p| p.display().to_string())
        .unwrap_or_else(|| "none (no project folder open; OS action tools still work)".into());
    let home = home_dir()
        .map(|p| p.display().to_string())
        .unwrap_or_else(|| "unknown".into());
    format!(
        "<env>\n  Today's date: {today}\n  OS: {}\n  Architecture: {}\n  Shell: {}\n  Home folder: {home}\n  Working directory: {cwd}\n  Workspace root: {ws}\n  Is directory a git repo: {}\n  Allowed action roots: {}\n  System actions: allowed with per-action approval (create_folder, open_app, open_path, run_shell)\n</env>",
        os_description(),
        std::env::consts::ARCH,
        shell_description(),
        if git { "yes" } else { "no" },
        allowed_roots_summary(workspace_root),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn env_context_names_platform_workspace_and_actions() {
        let tmp = tempfile::tempdir().unwrap();
        let ctx = env_context(Some(tmp.path()));
        assert!(ctx.contains("<env>") && ctx.contains("</env>"));
        assert!(ctx.contains("OS:"));
        assert!(ctx.contains(&tmp.path().display().to_string()));
        assert!(ctx.contains("create_folder"));
        assert!(ctx.contains("open_app"));
        assert!(ctx.contains("run_shell"));
        assert!(ctx.contains("Today's date:"));
    }

    #[test]
    fn no_workspace_still_reports_home_actions() {
        let ctx = env_context(None);
        assert!(ctx.contains("Workspace root: none"));
        assert!(ctx.contains("System actions: allowed"));
    }
}
