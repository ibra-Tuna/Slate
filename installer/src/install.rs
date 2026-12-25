//! Core install / uninstall operations. All operations are per-user (HKCU +
//! `%LOCALAPPDATA%\Programs\Slate` by default), require no elevation, and never
//! touch user workspaces, model files or Ollama data.

use std::path::{Path, PathBuf};
use std::process::Command;

use windows::Win32::Storage::FileSystem::{MOVEFILE_DELAY_UNTIL_REBOOT, MoveFileExW};
use windows::Win32::UI::Shell::{SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify};
use windows::core::PCWSTR;

use crate::detect::{installed_info, is_file_in_use, is_file_in_use_error};
use crate::log::{local_date_compact, log};
use crate::paths::{
    APP_EXE, APP_NAME, APP_PATHS_SUBKEY, APP_PUBLISHER, APP_URL, ARP_SUBKEY, DIRECTML_DLL,
    LICENSE_FILE, NOTICES_FILE, UNINSTALLER_EXE, default_install_dir, desktop_shortcut_path,
    harden_install_dir, normalize_for_compare, path_is_under, slate_user_data_dirs,
    start_menu_shortcut_path, validate_install_dir,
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
    pub removed_credentials: usize,
    pub warnings: Vec<String>,
}

/// CODE-35: returned when the user cancels before any installed file was replaced.
pub const INSTALL_CANCELLED: &str = "Install cancelled before any files were changed.";

/// CODE-37: refuse a folder that holds another program's `uninstall.exe` or
/// `DirectML.dll` but no `slate.exe`; installing there would overwrite and later delete
/// files that belong to someone else.
pub fn check_install_target(dir: &Path) -> Result<(), String> {
    if dir.join(APP_EXE).is_file() {
        return Ok(());
    }
    let foreign: Vec<&str> = [UNINSTALLER_EXE, DIRECTML_DLL]
        .into_iter()
        .filter(|name| dir.join(name).is_file())
        .collect();
    if foreign.is_empty() {
        return Ok(());
    }
    Err(format!(
        "{} already contains {} but not {APP_EXE}, so it does not look like a Slate install folder. Pick a different folder (for example its parent, where Slate can create its own subfolder) or the existing Slate folder.",
        dir.display(),
        foreign.join(" and ")
    ))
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
    install_cancellable(payload, version, opts, report, &|| false)
}

/// Like [`install`], but calls `cancelled()` before any installed file is replaced.
/// Once the first file is written, cancellation is no longer honoured (the UI disables
/// Cancel at that point) so an update can never be rolled back into a half-removed state.
pub fn install_cancellable(
    payload: &[u8],
    version: &str,
    opts: &InstallOptions,
    report: &dyn Fn(f32, &str),
    cancelled: &dyn Fn() -> bool,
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
    check_install_target(&opts.dir)?;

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
    if cancelled() {
        log("Install cancelled before replacing any files");
        return Err(INSTALL_CANCELLED.to_string());
    }
    let target_exe = opts.dir.join(APP_EXE);
    let target_directml = opts.dir.join(DIRECTML_DLL);
    let target_uninstaller = opts.dir.join(UNINSTALLER_EXE);
    if is_file_in_use(&target_exe)
        || is_file_in_use(&target_directml)
        || is_file_in_use(&target_uninstaller)
    {
        let msg = "Slate is currently running. Close Slate and try again.".to_string();
        log(&format!("Install failed: {msg}"));
        return Err(msg);
    }
    std::fs::create_dir_all(&opts.dir)
        .map_err(|e| format!("Could not create {}: {e}", opts.dir.display()))?;

    let mut warnings: Vec<String> = Vec::new();

    // SEC-13: a custom folder outside the user's profile may be writable by other
    // Windows users; restrict it to the current user, SYSTEM and Administrators.
    match harden_install_dir(&opts.dir) {
        Ok(true) => log(&format!(
            "Restricted install folder permissions to the current user: {}",
            opts.dir.display()
        )),
        Ok(false) => {}
        Err(e) => {
            let w = format!(
                "Install folder {} may be writable by other users, and its permissions could not be restricted: {e}",
                opts.dir.display()
            );
            log(&format!("Warning: {w}"));
            warnings.push(w);
        }
    }

    if cancelled() {
        log("Install cancelled before replacing any files");
        return Err(INSTALL_CANCELLED.to_string());
    }

    report(0.12, "Copying uninstaller…");
    let uninstaller = target_uninstaller;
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

    // DATA-3: ship Slate's MIT licence and third-party notices beside slate.exe.
    report(0.68, "Installing licence notices…");
    if let Err(e) = write_file_atomic(
        &opts.dir.join(LICENSE_FILE),
        crate::payload::LICENSE_TEXT,
        "LICENSE.new",
    ) {
        log(&format!("Install failed: {e}"));
        return Err(e);
    }
    if let Err(e) = write_file_atomic(
        &opts.dir.join(NOTICES_FILE),
        crate::payload::THIRD_PARTY_NOTICES,
        "THIRD-PARTY-NOTICES.txt.new",
    ) {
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
        for name in [
            APP_EXE,
            DIRECTML_DLL,
            UNINSTALLER_EXE,
            LICENSE_FILE,
            NOTICES_FILE,
        ] {
            let stale = old_dir.join(name);
            if stale.is_file() && !is_file_in_use(&stale) && std::fs::remove_file(&stale).is_ok() {
                log(&format!("Removed old file {}", stale.display()));
            }
        }
        let _ = std::fs::remove_dir(old_dir);
    }

    notify_shell();

    let mut launched = false;
    if opts.launch && !cancelled() {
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
            removed_credentials: 0,
            warnings: Vec::new(),
        });
    }

    if is_file_in_use(&exe_path) {
        let msg = "Slate is currently running. Close Slate and try again.".to_string();
        log(&format!("Uninstall failed: {msg}"));
        return Err(msg);
    }

    let mut warnings = Vec::new();

    // CODE-36: delete (or move aside) slate.exe first. If that fails, stop before touching
    // shortcuts, registry entries or the uninstaller so the user can retry cleanly.
    report(0.08, "Removing Slate application…");
    let mut renamed_exe: Option<PathBuf> = None;
    match std::fs::remove_file(&exe_path) {
        Ok(()) => log(&format!("Removed {}", exe_path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            let aside = dir.join(format!("slate.exe.old-{}", std::process::id()));
            match std::fs::rename(&exe_path, &aside) {
                Ok(()) => {
                    log(&format!(
                        "Moved {} aside to {}",
                        exe_path.display(),
                        aside.display()
                    ));
                    renamed_exe = Some(aside);
                }
                Err(_) if is_file_in_use_error(&e) => {
                    let msg = "Slate is currently running. Close Slate and try again.".to_string();
                    log(&format!("Uninstall failed: {msg}"));
                    return Err(msg);
                }
                Err(_) => {
                    let msg = format!(
                        "Could not remove {}; close Slate and run the uninstaller again. ({e})",
                        exe_path.display()
                    );
                    log(&format!("Uninstall failed: {msg}"));
                    return Err(msg);
                }
            }
        }
    }

    report(0.32, "Removing application files…");
    let moved_self_to = match move_self_out_of_install_dir(&dir) {
        Ok(p) => p,
        Err(e) => {
            warnings.push(format!(
                "Could not move uninstaller out of install folder: {e}"
            ));
            None
        }
    };
    if let Some(aside) = &renamed_exe {
        match std::fs::remove_file(aside) {
            Ok(()) => log(&format!("Removed {}", aside.display())),
            Err(e) => {
                let _ = schedule_delete_on_reboot(aside);
                let w = format!(
                    "Could not delete the moved {}: {e}; it will be removed at the next restart",
                    aside.display()
                );
                log(&format!("Warning: {w}"));
                warnings.push(w);
            }
        }
    }

    let mut fatal_file_errors: Vec<String> = Vec::new();
    for name in [
        DIRECTML_DLL,
        UNINSTALLER_EXE,
        LICENSE_FILE,
        NOTICES_FILE,
        "slate.exe.new",
        "DirectML.dll.new",
        "uninstall.exe.new",
        "LICENSE.new",
        "THIRD-PARTY-NOTICES.txt.new",
    ] {
        let p = dir.join(name);
        match std::fs::remove_file(&p) {
            Ok(()) => log(&format!("Removed {}", p.display())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                let w = format!("Could not remove {}: {e}", p.display());
                log(&format!("Warning: {w}"));
                warnings.push(w.clone());
                fatal_file_errors.push(w);
            }
        }
    }
    if !fatal_file_errors.is_empty() {
        report(1.0, "Failed");
        return Err(format!(
            "Could not remove all Slate program files; close Slate and run the uninstaller again. ({})",
            fatal_file_errors.join("; ")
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

    // CODE-36: shortcuts and registry entries go only after the program files are gone.
    report(0.52, "Removing shortcuts…");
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

    report(0.62, "Unregistering Slate…");
    let hkcu = registry::current_user();
    if let Err(e) = registry::delete_tree(hkcu, ARP_SUBKEY) {
        warnings.push(format!("Could not remove Add/Remove Programs entry: {e}"));
    }
    if let Err(e) = registry::delete_tree(hkcu, APP_PATHS_SUBKEY) {
        log(&format!("Warning: could not remove App Paths entry: {e}"));
    }

    report(0.74, "Cleaning up user data…");
    let data_dirs = slate_user_data_dirs();
    let mut removed_data_dirs = Vec::new();
    let mut kept_data_dirs = Vec::new();
    let mut removed_credentials = 0usize;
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
        // DATA-4: a full removal also deletes Slate's cloud API keys from Credential Manager.
        let (count, cred_warnings) = crate::credentials::delete_slate_credentials();
        removed_credentials = count;
        if count > 0 {
            log(&format!(
                "Removed {count} saved Slate API key(s) from Windows Credential Manager"
            ));
        }
        for w in cred_warnings {
            log(&format!("Warning: {w}"));
            warnings.push(w);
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
        "Uninstall finished: removed_dir={removed_dir} purged_data={} removed_credentials={removed_credentials} moved_self={:?}",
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
        removed_credentials,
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
    fn refuses_folder_with_foreign_uninstaller_or_directml() {
        let base = std::env::temp_dir().join(format!("slate-target-test-{}", std::process::id()));
        let foreign = base.join("foreign");
        let ours = base.join("ours");
        let empty = base.join("empty");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&foreign).unwrap();
        std::fs::create_dir_all(&ours).unwrap();
        std::fs::create_dir_all(&empty).unwrap();
        std::fs::write(foreign.join(UNINSTALLER_EXE), b"other program").unwrap();
        let err = check_install_target(&foreign).unwrap_err();
        assert!(err.contains("does not look like a Slate install folder"));
        assert!(check_install_target(&empty).is_ok());
        std::fs::write(ours.join(UNINSTALLER_EXE), b"slate uninstaller").unwrap();
        std::fs::write(ours.join(APP_EXE), b"slate").unwrap();
        assert!(
            check_install_target(&ours).is_ok(),
            "an existing Slate folder is accepted"
        );
        let _ = std::fs::remove_dir_all(&base);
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
