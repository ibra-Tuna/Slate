//! Core install / uninstall operations. All operations are per-user (HKCU +
//! `%LOCALAPPDATA%\Programs\Slate` by default), require no elevation, and never
//! touch user workspaces, model files or Ollama data.

use std::path::{Path, PathBuf};
use std::process::Command;

use windows::Win32::Storage::FileSystem::{MOVEFILE_DELAY_UNTIL_REBOOT, MoveFileExW};
use windows::Win32::UI::Shell::{SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify};
use windows::core::PCWSTR;

use crate::detect::{installed_info, is_file_in_use};
use crate::log::{local_date_compact, log};
use crate::paths::{
    APP_EXE, APP_NAME, APP_PATHS_SUBKEY, APP_PUBLISHER, APP_URL, ARP_SUBKEY, DIRECTML_DLL,
    UNINSTALLER_EXE, default_install_dir, desktop_shortcut_path, normalize_for_compare,
    path_is_under, slate_user_data_dirs, start_menu_shortcut_path, validate_install_dir,
};
use crate::registry;
use crate::shortcuts::{create_shortcut, remove_shortcut};
use crate::win::wide;

#[derive(Debug, Clone)]
pub struct InstallOptions {
    pub dir: PathBuf,
    pub desktop_shortcut: bool,
    pub start_menu_shortcut: bool,
    pub launch: bool,
}

#[derive(Debug, Clone)]
pub struct InstallOutcome {
    pub version: String,
    pub dir: PathBuf,
    pub previous_version: Option<String>,
    pub was_existing: bool,
    pub launched: bool,
    pub desktop_shortcut: bool,
    pub start_menu_shortcut: bool,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct UninstallOptions {
    pub dir: Option<PathBuf>,
    pub purge_data: bool,
}

#[derive(Debug, Clone)]
pub struct UninstallOutcome {
    pub dir: PathBuf,
    pub was_installed: bool,
    pub removed_dir: bool,
    pub purged_data: bool,
    pub removed_data_dirs: Vec<PathBuf>,
    pub kept_data_dirs: Vec<PathBuf>,
    pub moved_self_to: Option<PathBuf>,
    pub warnings: Vec<String>,
}

pub fn quote_arg(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\\\""))
}

pub fn uninstall_command(uninstaller: &Path, quiet: bool) -> String {
    let args = if quiet {
        " --uninstall --silent"
    } else {
        " --uninstall"
    };
    format!("{}{}", quote_arg(&uninstaller.to_string_lossy()), args)
}

fn notify_shell() {
    unsafe {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
}

fn spawn_detached(exe: &Path, dir: Option<&Path>, args: &[&str]) -> Result<(), String> {
    let mut cmd = Command::new(exe);
    cmd.args(args);
    if let Some(d) = dir {
        cmd.current_dir(d);
    }
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not start {}: {e}", exe.display()))
}

fn write_file_atomic(dest: &Path, bytes: &[u8], staging_name: &str) -> Result<(), String> {
    let staging = dest
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(staging_name);
    if let Err(e) = std::fs::write(&staging, bytes) {
        let _ = std::fs::remove_file(&staging);
        return Err(format!("Could not write {}: {e}", staging.display()));
    }
    if let Err(e) = std::fs::rename(&staging, dest) {
        let _ = std::fs::remove_file(&staging);
        return Err(format!(
            "Could not replace {} (is Slate still running?): {e}",
            dest.display()
        ));
    }
    Ok(())
}

fn copy_self_to_uninstaller(dest: &Path) -> Result<(), String> {
    let current =
        std::env::current_exe().map_err(|e| format!("Could not locate SlateSetup.exe: {e}"))?;
    if normalize_for_compare(&current) == normalize_for_compare(dest) {
        return Ok(());
    }
    let bytes = std::fs::read(&current)
        .map_err(|e| format!("Could not read {}: {e}", current.display()))?;
    write_file_atomic(dest, &bytes, "uninstall.exe.new")
}

pub fn install(
    payload: &[u8],
    version: &str,
    opts: &InstallOptions,
    report: &dyn Fn(f32, &str),
) -> Result<InstallOutcome, String> {
    if payload.len() <= 1024 || !payload.starts_with(b"MZ") || payload.starts_with(b"MZSLATE-STUB")
    {
        return Err(
            "This SlateSetup.exe was built without the Slate app payload. Build it with `npm run installer:build`."
                .to_string(),
        );
    }
    if !crate::payload::directml_valid() {
        return Err(
            "This SlateSetup.exe was built without the DirectML runtime (DirectML.dll) required by local ONNX voice. Build it with `npm run installer:build`."
                .to_string(),
        );
    }
    validate_install_dir(&opts.dir)?;

    log(&format!(
        "Install started: version={version} dir={} desktop={} start_menu={} launch={} payload={} bytes",
        opts.dir.display(),
        opts.desktop_shortcut,
        opts.start_menu_shortcut,
        opts.launch,
        payload.len()
    ));
    if !crate::payload::payload_valid() && version == crate::payload::VERSION {
        log("Warning: payload embedded at compile time does not match runtime payload check");
    }

    let existing = installed_info();
    let previous_version = existing.as_ref().and_then(|i| i.version.clone());
    let existing_dir = existing.as_ref().and_then(|i| i.install_location.clone());
    let default_dir = default_install_dir().unwrap_or_else(|_| opts.dir.clone());
    let was_existing = existing.is_some()
        && (existing_dir
            .as_ref()
            .map(|d| d.join(APP_EXE).is_file())
            .unwrap_or(false)
            || default_dir.join(APP_EXE).is_file());

    report(0.04, "Preparing install folder…");
    let target_exe = opts.dir.join(APP_EXE);
    let target_directml = opts.dir.join(DIRECTML_DLL);
    if is_file_in_use(&target_exe) || is_file_in_use(&target_directml) {
        let msg = "Slate is currently running. Close Slate and try again.".to_string();
        log(&format!("Install failed: {msg}"));
        return Err(msg);
    }
    std::fs::create_dir_all(&opts.dir)
        .map_err(|e| format!("Could not create {}: {e}", opts.dir.display()))?;

    let mut warnings: Vec<String> = Vec::new();

    report(0.12, "Copying uninstaller…");
    let uninstaller = opts.dir.join(UNINSTALLER_EXE);
    if let Err(e) = copy_self_to_uninstaller(&uninstaller) {
        log(&format!("Install failed: {e}"));
        return Err(e);
    }

    report(0.28, "Installing Slate application files…");
    // Write the DirectML runtime first; an old slate.exe can load a newer DirectML.dll, while a
    // failed DLL swap after replacing slate.exe would leave a mixed install.
    if let Err(e) = write_file_atomic(
        &target_directml,
        crate::payload::DIRECTML,
        "DirectML.dll.new",
    ) {
        log(&format!("Install failed: {e}"));
        return Err(e);
    }
    if let Err(e) = write_file_atomic(&target_exe, payload, "slate.exe.new") {
        log(&format!("Install failed: {e}"));
        return Err(e);
    }

    report(0.58, "Creating shortcuts…");
    if opts.start_menu_shortcut {
        match start_menu_shortcut_path() {
            Ok(lnk) => {
                if let Err(e) = create_shortcut(
                    &lnk,
                    &target_exe,
                    None,
                    "Slate — local-first AI workspace",
                    Some(&opts.dir),
                    Some((&target_exe, 0)),
                ) {
                    let w = format!("Start Menu shortcut was not created: {e}");
                    log(&format!("Warning: {w}"));
                    warnings.push(w);
                } else {
                    log(&format!("Created Start Menu shortcut: {}", lnk.display()));
                }
            }
            Err(e) => {
                let w = format!("Start Menu folder unavailable: {e}");
                log(&format!("Warning: {w}"));
                warnings.push(w);
            }
        }
    } else if let Ok(lnk) = start_menu_shortcut_path()
        && remove_shortcut(&lnk)
    {
        log(&format!("Removed Start Menu shortcut: {}", lnk.display()));
    }
    if opts.desktop_shortcut {
        match desktop_shortcut_path() {
            Ok(lnk) => {
                if let Err(e) = create_shortcut(
                    &lnk,
                    &target_exe,
                    None,
                    "Slate — local-first AI workspace",
                    Some(&opts.dir),
                    Some((&target_exe, 0)),
                ) {
                    let w = format!("Desktop shortcut was not created: {e}");
                    log(&format!("Warning: {w}"));
                    warnings.push(w);
                } else {
                    log(&format!("Created Desktop shortcut: {}", lnk.display()));
                }
            }
            Err(e) => {
                let w = format!("Desktop folder unavailable: {e}");
                log(&format!("Warning: {w}"));
                warnings.push(w);
            }
        }
    } else if let Ok(lnk) = desktop_shortcut_path()
        && remove_shortcut(&lnk)
    {
        log(&format!("Removed Desktop shortcut: {}", lnk.display()));
    }

    report(0.82, "Registering Slate in Windows…");
    let dir_str = opts.dir.to_string_lossy().to_string();
    let exe_str = target_exe.to_string_lossy().to_string();
    let icon_str = format!("{exe_str},0");
    let uninstall_str = uninstall_command(&uninstaller, false);
    let quiet_uninstall_str = uninstall_command(&uninstaller, true);
    let installed_bytes = payload.len() as u64
        + crate::payload::DIRECTML.len() as u64
        + std::fs::metadata(&uninstaller)
            .map(|m| m.len())
            .unwrap_or(0);
    let estimated_kb = installed_bytes.div_ceil(1024) as u32;

    let arp = registry::current_user();
    let reg_result: Result<(), String> = (|| {
        registry::write_string(arp, ARP_SUBKEY, "DisplayName", APP_NAME)?;
        registry::write_string(arp, ARP_SUBKEY, "DisplayVersion", version)?;
        registry::write_string(arp, ARP_SUBKEY, "Publisher", APP_PUBLISHER)?;
        registry::write_string(arp, ARP_SUBKEY, "InstallLocation", &dir_str)?;
        registry::write_string(arp, ARP_SUBKEY, "DisplayIcon", &icon_str)?;
        registry::write_string(arp, ARP_SUBKEY, "UninstallString", &uninstall_str)?;
        registry::write_string(
            arp,
            ARP_SUBKEY,
            "QuietUninstallString",
            &quiet_uninstall_str,
        )?;
        registry::write_string(arp, ARP_SUBKEY, "InstallDate", &local_date_compact())?;
        registry::write_string(arp, ARP_SUBKEY, "URLInfoAbout", APP_URL)?;
        registry::write_string(arp, ARP_SUBKEY, "Comments", "Local-first AI workspace")?;
        registry::write_u32(arp, ARP_SUBKEY, "EstimatedSize", estimated_kb)?;
        registry::write_u32(arp, ARP_SUBKEY, "NoModify", 1)?;
        registry::write_u32(arp, ARP_SUBKEY, "NoRepair", 1)?;
        registry::write_string(arp, APP_PATHS_SUBKEY, "", &exe_str)?;
        registry::write_string(arp, APP_PATHS_SUBKEY, "Path", &dir_str)?;
        Ok(())
    })();
    if let Err(e) = reg_result {
        log(&format!("Install failed: registry registration: {e}"));
        return Err(format!("Could not register Slate in Windows: {e}"));
    }

    // Do not leave files from a previous install location when the user chose a new
    // folder during an update; only clean an old folder that held our executable and
    // no longer is the target.
    if let Some(old_dir) = &existing_dir
        && !path_is_under(&opts.dir, old_dir)
        && !path_is_under(old_dir, &opts.dir)
        && normalize_for_compare(old_dir) != normalize_for_compare(&opts.dir)
    {
        // Leave old folder in place if it still contains user files; only remove a
        // stale duplicate slate.exe/uninstall.exe if it is clearly an old Slate dir.
        for name in [APP_EXE, DIRECTML_DLL, UNINSTALLER_EXE] {
            let stale = old_dir.join(name);
            if stale.is_file() && !is_file_in_use(&stale) && std::fs::remove_file(&stale).is_ok() {
                log(&format!("Removed old file {}", stale.display()));
            }
        }
        let _ = std::fs::remove_dir(old_dir);
    }

    notify_shell();

    let mut launched = false;
    if opts.launch {
        match spawn_detached(&target_exe, Some(&opts.dir), &[]) {
            Ok(()) => {
                launched = true;
                log("Launched Slate");
            }
            Err(e) => {
                let w = format!("Slate was installed but could not be launched: {e}");
                log(&format!("Warning: {w}"));
                warnings.push(w);
            }
        }
    }

    let action = if was_existing { "updated" } else { "installed" };
    log(&format!(
        "Install {action}: Slate {version} at {} (previous={:?}, payload={} bytes)",
        opts.dir.display(),
        previous_version,
        payload.len()
    ));
    report(1.0, "Done");
    Ok(InstallOutcome {
        version: version.to_string(),
        dir: opts.dir.clone(),
        previous_version,
        was_existing,
        launched,
        desktop_shortcut: opts.desktop_shortcut,
        start_menu_shortcut: opts.start_menu_shortcut,
        warnings,
    })
}

fn schedule_delete_on_reboot(path: &Path) -> bool {
    let w = wide(&path.to_string_lossy());
    unsafe {
        MoveFileExW(
            PCWSTR(w.as_ptr()),
            PCWSTR::null(),
            MOVEFILE_DELAY_UNTIL_REBOOT,
        )
        .is_ok()
    }
}

/// If the running uninstaller lives inside the install folder, move it out to a
/// temporary name first. Windows allows renaming a running executable, which lets
/// us remove the install folder completely right away; the moved copy is scheduled
/// for deletion at the next reboot.
fn move_self_out_of_install_dir(install_dir: &Path) -> Result<Option<PathBuf>, String> {
    let current = std::env::current_exe().map_err(|e| format!("current_exe: {e}"))?;
    let Some(parent) = current.parent() else {
        return Ok(None);
    };
    if normalize_for_compare(parent) != normalize_for_compare(install_dir) {
        return Ok(None);
    }
    let pid = std::process::id();
    let mut candidates = vec![std::env::temp_dir().join(format!("Slate-setup-removed-{pid}.exe"))];
    if let Some(parent) = install_dir.parent() {
        candidates.push(parent.join(format!("Slate-setup-removed-{pid}.exe")));
    }
    let mut last_err = String::new();
    for dest in candidates {
        match std::fs::rename(&current, &dest) {
            Ok(()) => {
                if schedule_delete_on_reboot(&dest) {
                    log(&format!(
                        "Scheduled temporary uninstaller copy for deletion: {}",
                        dest.display()
                    ));
                } else {
                    log(&format!(
                        "Could not schedule deletion for {}; it may remain in the temp folder",
                        dest.display()
                    ));
                }
                return Ok(Some(dest));
            }
            Err(e) => last_err = e.to_string(),
        }
    }
    Ok(Some(PathBuf::new())).map(|_| {
        log(&format!(
            "Could not move running uninstaller out of install folder: {last_err}"
        ));
        None
    })
}

pub fn uninstall(
    opts: &UninstallOptions,
    report: &dyn Fn(f32, &str),
) -> Result<UninstallOutcome, String> {
    let info = installed_info();
    let dir = opts
        .dir
        .clone()
        .or_else(|| info.as_ref().and_then(|i| i.install_location.clone()))
        .unwrap_or(default_install_dir()?);
    let exe_path = dir.join(APP_EXE);
    let uninstaller_path = dir.join(UNINSTALLER_EXE);
    let was_installed = info.is_some() || exe_path.is_file() || uninstaller_path.is_file();

    log(&format!(
        "Uninstall started: dir={} purge_data={} was_installed={was_installed}",
        dir.display(),
        opts.purge_data
    ));

    if !was_installed {
        log("Uninstall: Slate is not installed for this user");
        return Ok(UninstallOutcome {
            dir,
            was_installed: false,
            removed_dir: false,
            purged_data: false,
            removed_data_dirs: Vec::new(),
            kept_data_dirs: slate_user_data_dirs()
                .into_iter()
                .filter(|p| p.exists())
                .collect(),
            moved_self_to: None,
            warnings: Vec::new(),
        });
    }

    if is_file_in_use(&exe_path) {
        let msg = "Slate is currently running. Close Slate and try again.".to_string();
        log(&format!("Uninstall failed: {msg}"));
        return Err(msg);
    }

    let mut warnings = Vec::new();
    report(0.08, "Removing shortcuts…");
    if let Ok(lnk) = start_menu_shortcut_path()
        && remove_shortcut(&lnk)
    {
        log(&format!("Removed shortcut {}", lnk.display()));
    }
    if let Ok(lnk) = desktop_shortcut_path()
        && remove_shortcut(&lnk)
    {
        log(&format!("Removed shortcut {}", lnk.display()));
    }

    report(0.22, "Unregistering Slate…");
    let hkcu = registry::current_user();
    if let Err(e) = registry::delete_tree(hkcu, ARP_SUBKEY) {
        warnings.push(format!("Could not remove Add/Remove Programs entry: {e}"));
    }
    if let Err(e) = registry::delete_tree(hkcu, APP_PATHS_SUBKEY) {
        log(&format!("Warning: could not remove App Paths entry: {e}"));
    }

    report(0.4, "Removing application files…");
    let moved_self_to = match move_self_out_of_install_dir(&dir) {
        Ok(p) => p,
        Err(e) => {
            warnings.push(format!(
                "Could not move uninstaller out of install folder: {e}"
            ));
            None
        }
    };

    for name in [
        APP_EXE,
        DIRECTML_DLL,
        UNINSTALLER_EXE,
        "slate.exe.new",
        "DirectML.dll.new",
        "uninstall.exe.new",
    ] {
        let p = dir.join(name);
        match std::fs::remove_file(&p) {
            Ok(()) => log(&format!("Removed {}", p.display())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                let w = format!("Could not remove {}: {e}", p.display());
                log(&format!("Warning: {w}"));
                warnings.push(w);
            }
        }
    }
    if warnings.iter().any(|w| w.contains(APP_EXE)) {
        report(1.0, "Failed");
        return Err(format!(
            "Could not remove {APP_EXE}; close Slate and run the uninstaller again."
        ));
    }

    let mut removed_dir = false;
    if dir.is_dir() {
        match std::fs::remove_dir(&dir) {
            Ok(()) => {
                removed_dir = true;
                log(&format!("Removed install folder {}", dir.display()));
            }
            Err(e) => {
                if !dir.exists() {
                    removed_dir = true;
                } else {
                    let w = format!(
                        "Install folder {} was left in place ({}); it may contain non-Slate files.",
                        dir.display(),
                        e
                    );
                    log(&format!("Warning: {w}"));
                    warnings.push(w);
                }
            }
        }
    } else {
        removed_dir = true;
    }

    report(0.68, "Cleaning up user data…");
    let data_dirs = slate_user_data_dirs();
    let mut removed_data_dirs = Vec::new();
    let mut kept_data_dirs = Vec::new();
    if opts.purge_data {
        for d in &data_dirs {
            if d.exists() {
                match std::fs::remove_dir_all(d) {
                    Ok(()) => {
                        removed_data_dirs.push(d.clone());
                        log(&format!("Removed user data folder {}", d.display()));
                    }
                    Err(e) => {
                        let w = format!("Could not remove {}: {e}", d.display());
                        log(&format!("Warning: {w}"));
                        warnings.push(w);
                    }
                }
            }
        }
    } else {
        for d in data_dirs {
            if d.exists() {
                kept_data_dirs.push(d);
            }
        }
    }

    notify_shell();
    log(&format!(
        "Uninstall finished: removed_dir={removed_dir} purged_data={} moved_self={:?}",
        opts.purge_data, moved_self_to
    ));
    report(1.0, "Done");
    Ok(UninstallOutcome {
        dir,
        was_installed,
        removed_dir,
        purged_data: opts.purge_data,
        removed_data_dirs,
        kept_data_dirs,
        moved_self_to,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_uninstall_commands() {
        let p = Path::new(r"C:\Users\Test User\AppData\Local\Programs\Slate\uninstall.exe");
        assert_eq!(
            uninstall_command(p, false),
            r#""C:\Users\Test User\AppData\Local\Programs\Slate\uninstall.exe" --uninstall"#
        );
        assert_eq!(
            uninstall_command(p, true),
            r#""C:\Users\Test User\AppData\Local\Programs\Slate\uninstall.exe" --uninstall --silent"#
        );
    }

    #[test]
    fn rejects_stub_payloads() {
        let mut stub = b"MZSLATE-STUB-PAYLOAD".to_vec();
        stub.resize(2048, 0);
        let opts = InstallOptions {
            dir: std::env::temp_dir().join("slate-should-not-install"),
            desktop_shortcut: false,
            start_menu_shortcut: false,
            launch: false,
        };
        let err = install(&stub, "0.4.0", &opts, &|_, _| {}).unwrap_err();
        assert!(err.contains("without the Slate app payload"));
        assert!(!opts.dir.exists());
    }
}
