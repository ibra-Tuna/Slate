//! Entry point for SlateSetup.exe: parse flags, run silent install/uninstall or
//! open the custom branded Win32 UI.

#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(not(windows))]
fn main() {
    eprintln!("SlateSetup is a Windows-only installer.");
    std::process::exit(1);
}

#[cfg(windows)]
fn main() {
    use slate_installer::cli::{Command, parse_args, usage};

    // SEC-12: first line of main: resolve DLL dependencies only from System32, never
    // from the folder SlateSetup.exe was launched from (build.rs sets the link flag too).
    unsafe {
        let _ = windows::Win32::System::LibraryLoader::SetDefaultDllDirectories(
            windows::Win32::System::LibraryLoader::LOAD_LIBRARY_SEARCH_SYSTEM32,
        );
    }

    let mut raw_args: Vec<String> = std::env::args().skip(1).collect();
    // The installed copy is named uninstall.exe: defaulting to uninstall avoids accidentally
    // reinstalling when a user double-clicks it or runs it without switches.
    let exe_stem = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned()))
        .unwrap_or_default();
    let explicit = raw_args.iter().any(|a| {
        matches!(
            a.as_str(),
            "--uninstall" | "/uninstall" | "--help" | "-h" | "/?" | "-?" | "--version" | "-V"
        )
    });
    if exe_stem.eq_ignore_ascii_case("uninstall") && !explicit {
        raw_args.insert(0, "--uninstall".to_string());
    }
    let mut opts = match parse_args(raw_args.clone()) {
        Ok(o) => o,
        Err(err) => {
            slate_installer::log::log(&format!("Argument error: {err}"));
            emit_console(&format!("SlateSetup: {err}\n\n{}", usage()));
            std::process::exit(2);
        }
    };

    // CODE-45: on an update, keep the desktop shortcut state that exists now.
    if opts.command == Command::Install && !opts.desktop_shortcut_set {
        let installed = slate_installer::detect::installed_info().is_some();
        let desktop_exists = slate_installer::paths::desktop_shortcut_path()
            .map(|p| p.exists())
            .unwrap_or(true);
        slate_installer::cli::apply_update_shortcut_default(&mut opts, installed, desktop_exists);
    }

    match opts.command {
        Command::Help => {
            emit_console(&usage());
            std::process::exit(0);
        }
        Command::Version => {
            emit_console(&format!(
                "SlateSetup {}\n",
                slate_installer::payload::VERSION
            ));
            std::process::exit(0);
        }
        Command::Install | Command::Uninstall => {
            if opts.silent {
                std::process::exit(run_silent(&opts));
            }
            if !slate_installer::payload::payload_valid() && opts.command == Command::Install {
                // The UI shows a clear fatal page for stub payloads; real release
                // builds always embed the app payload.
                let code = slate_installer::ui::run(opts);
                std::process::exit(code);
            }
            let code = slate_installer::ui::run(opts);
            std::process::exit(code);
        }
    }
}

/// In a GUI-subsystem binary there is no console by default. If stdout is piped
/// (CI, scripts) the inherited handle works; when run interactively from a terminal
/// attach to the parent console so `--help` / `--version` are visible.
#[cfg(windows)]
fn emit_console(text: &str) {
    use std::io::Write;
    use windows::Win32::System::Console::{ATTACH_PARENT_PROCESS, AttachConsole};

    // Piped/redirected stdout works even from a GUI-subsystem binary.
    let mut out = std::io::stdout();
    let _ = out.write_all(text.as_bytes());
    let _ = out.flush();

    // Interactive terminal launch: attach to the parent console and write CONOUT$.
    unsafe {
        let _ = AttachConsole(ATTACH_PARENT_PROCESS);
    }
    if let Ok(mut con) = std::fs::OpenOptions::new().write(true).open("CONOUT$") {
        let _ = con.write_all(text.as_bytes());
        let _ = con.flush();
    }
}

#[cfg(windows)]
fn run_silent(opts: &slate_installer::cli::Options) -> i32 {
    use slate_installer::cli::Command;
    use slate_installer::detect::{downgrade_from, installed_info};
    use slate_installer::envsetup::{ensure_ollama_silent, ensure_webview2_silent};
    use slate_installer::install::{
        InstallOptions, UninstallOptions, check_install_target, install, uninstall,
    };
    use slate_installer::log::log;
    use slate_installer::paths::{default_install_dir, validate_install_dir};
    use slate_installer::payload::{PAYLOAD, VERSION, directml_valid, payload_valid};

    match opts.command {
        Command::Install => {
            if !payload_valid() {
                log(
                    "Silent install failed: SlateSetup.exe has no embedded Slate payload (development build)",
                );
                return 1;
            }
            if !directml_valid() {
                log(
                    "Silent install failed: SlateSetup.exe has no embedded DirectML runtime (DirectML.dll) required by local ONNX voice",
                );
                return 1;
            }
            // CODE-44: silent installs refuse to replace a newer Slate without an explicit flag.
            let installed_version = installed_info().and_then(|i| i.version);
            if let Some(current) = downgrade_from(installed_version.as_deref(), VERSION) {
                if !opts.allow_downgrade {
                    log(&format!(
                        "Silent install failed: Slate {current} is already installed; this setup is the older version {VERSION}. Pass --allow-downgrade to install it anyway."
                    ));
                    return 1;
                }
                log(&format!(
                    "Warning: downgrading Slate from {current} to {VERSION} (--allow-downgrade)"
                ));
            }
            let dir = match opts
                .dir
                .clone()
                .or_else(|| installed_info().and_then(|i| i.install_location))
                .or_else(|| default_install_dir().ok())
            {
                Some(d) => d,
                None => {
                    log("Silent install failed: could not resolve install folder");
                    return 1;
                }
            };
            if let Err(e) = validate_install_dir(&dir) {
                log(&format!("Silent install failed: {e}"));
                return 1;
            }
            if let Err(e) = check_install_target(&dir) {
                log(&format!("Silent install failed: {e}"));
                return 1;
            }
            if slate_installer::detect::is_file_in_use(&dir.join(slate_installer::paths::APP_EXE)) {
                log(
                    "Silent install failed: Slate is currently running. Close Slate and try again.",
                );
                return 1;
            }
            let want_webview2 = opts.install_webview2.unwrap_or(true);
            if want_webview2 {
                if let Err(e) = ensure_webview2_silent(&opts.webview2_url) {
                    log(&format!("Silent install failed: {e}"));
                    return 1;
                }
            } else {
                log("WebView2: skipped (--no-webview2)");
            }
            if let Err(e) = ensure_ollama_silent(&opts.ollama_url, opts.install_ollama) {
                log(&format!("Silent install warning: Ollama: {e}"));
            }
            let iopts = InstallOptions {
                dir,
                desktop_shortcut: opts.desktop_shortcut,
                start_menu_shortcut: opts.start_menu_shortcut,
                launch: opts.launch,
            };
            match install(PAYLOAD, VERSION, &iopts, &|_, _| {}) {
                Ok(outcome) => {
                    log(&format!(
                        "Silent install succeeded: Slate {} at {} (updated={})",
                        outcome.version,
                        outcome.dir.display(),
                        outcome.was_existing
                    ));
                    0
                }
                Err(e) => {
                    log(&format!("Silent install failed: {e}"));
                    1
                }
            }
        }
        Command::Uninstall => {
            let dir = opts
                .dir
                .clone()
                .or_else(|| installed_info().and_then(|i| i.install_location))
                .or_else(|| default_install_dir().ok());
            let uopts = UninstallOptions {
                dir,
                purge_data: opts.purge_data,
            };
            match uninstall(&uopts, &|_, _| {}) {
                Ok(outcome) => {
                    log(&format!(
                        "Silent uninstall succeeded: installed={} removed_dir={} purged_data={} removed_credentials={}",
                        outcome.was_installed,
                        outcome.removed_dir,
                        outcome.purged_data,
                        outcome.removed_credentials
                    ));
                    for w in &outcome.warnings {
                        log(&format!("Silent uninstall warning: {w}"));
                    }
                    0
                }
                Err(e) => {
                    log(&format!("Silent uninstall failed: {e}"));
                    1
                }
            }
        }
        _ => 0,
    }
}
