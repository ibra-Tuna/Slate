//! Command-line parsing for SlateSetup.exe. Kept free of Win32 calls so it can be
//! unit-tested directly.

use std::path::PathBuf;

use crate::paths::{OLLAMA_INSTALLER_URL, WEBVIEW2_BOOTSTRAPPER_URL};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    Install,
    Uninstall,
    Help,
    Version,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Options {
    pub command: Command,
    pub silent: bool,
    pub dir: Option<PathBuf>,
    pub desktop_shortcut: bool,
    pub start_menu_shortcut: bool,
    pub launch: bool,
    pub purge_data: bool,
    pub webview2_url: String,
    pub ollama_url: String,
    pub install_webview2: Option<bool>,
    pub install_ollama: bool,
    pub relocated: bool,
    /// CODE-44: allow a silent install to replace a newer Slate with this older setup.
    pub allow_downgrade: bool,
    /// CODE-45: true when the user passed an explicit desktop-shortcut flag, so an
    /// update must not override their choice with the current shortcut state.
    pub desktop_shortcut_set: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            command: Command::Install,
            silent: false,
            dir: None,
            desktop_shortcut: true,
            start_menu_shortcut: true,
            launch: false,
            purge_data: false,
            webview2_url: default_webview2_url(),
            ollama_url: default_ollama_url(),
            install_webview2: None,
            install_ollama: false,
            relocated: false,
            allow_downgrade: false,
            desktop_shortcut_set: false,
        }
    }
}

/// CODE-45: on an update, start from the shortcut that exists now instead of forcing the
/// desktop shortcut back. A first install keeps the default (`true`); an explicit flag wins.
pub fn apply_update_shortcut_default(opts: &mut Options, installed: bool, desktop_exists: bool) {
    if opts.command == Command::Install && installed && !opts.desktop_shortcut_set {
        opts.desktop_shortcut = desktop_exists;
    }
}

// SEC-10: release builds ignore the SLATE_*_URL environment overrides so another program
// running as the same user cannot redirect the downloaded installers. Explicit CLI flags
// (--webview2-url / --ollama-url) still work and every URL is logged before download.
pub fn default_webview2_url() -> String {
    if cfg!(debug_assertions) {
        std::env::var("SLATE_WEBVIEW2_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| WEBVIEW2_BOOTSTRAPPER_URL.to_string())
    } else {
        WEBVIEW2_BOOTSTRAPPER_URL.to_string()
    }
}

pub fn default_ollama_url() -> String {
    if cfg!(debug_assertions) {
        std::env::var("SLATE_OLLAMA_INSTALLER_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| OLLAMA_INSTALLER_URL.to_string())
    } else {
        OLLAMA_INSTALLER_URL.to_string()
    }
}

pub fn usage() -> String {
    format!(
        "SlateSetup.exe {version} — Slate for Windows\n\
         \n\
         Usage:\n\
           SlateSetup.exe [options]              Interactive installer\n\
           SlateSetup.exe --silent [options]     Silent install (no UI)\n\
           SlateSetup.exe --uninstall [options]  Interactive uninstall\n\
         \n\
         Install options:\n\
           --dir <path>              Install folder (default: %LOCALAPPDATA%\\Programs\\Slate)\n\
           --no-desktop-shortcut     Do not create a Desktop shortcut (default on first install)\n\
           --desktop-shortcut        Create a Desktop shortcut\n\
           --no-start-menu-shortcut  Do not create a Start Menu shortcut\n\
           --start-menu-shortcut     Create a Start Menu shortcut (default)\n\
           --no-shortcuts            Do not create either shortcut\n\
           --launch                  Launch Slate after a silent install\n\
           --webview2-url <url>      Override the WebView2 bootstrapper URL (https only)\n\
           --ollama-url <url>        Override the Ollama installer URL (https only)\n\
           --no-webview2             Silent install: skip automatic WebView2 install\n\
           --install-webview2        Silent install: install WebView2 when missing (default)\n\
           --install-ollama          Silent install: download and install Ollama if missing\n\
           --allow-downgrade         Silent install: allow installing an older version over a newer one\n\
         \n\
         Uninstall options:\n\
           --purge-data              Also delete Slate settings, chat history and saved cloud API keys\n\
                                     (%APPDATA%\\dev.slate.workspace, %LOCALAPPDATA%\\dev.slate.workspace\n\
                                      and Slate's Windows Credential Manager entries).\n\
                                     Workspaces, models and Ollama data are never deleted.\n\
         \n\
         General options:\n\
           --silent, /S              No UI; writes results to the installer log\n\
           --help, -h, /?            Show this help\n\
           --version, -V             Show version\n\
         \n\
         Environment overrides (development builds only): SLATE_WEBVIEW2_URL, SLATE_OLLAMA_INSTALLER_URL\n\
         Log file: %LOCALAPPDATA%\\Slate\\Logs\\SlateSetup.log\n",
        version = env!("SLATE_APP_VERSION")
    )
}

pub fn parse_args<I, S>(args: I) -> Result<Options, String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let mut opts = Options::default();
    let args: Vec<String> = args.into_iter().map(Into::into).collect();
    let mut i = 0;
    let mut explicit_command: Option<Command> = None;
    let mut saw_help = false;
    let mut saw_version = false;

    while i < args.len() {
        let arg = args[i].as_str();
        match arg {
            "--help" | "-h" | "/?" | "-?" => saw_help = true,
            "--version" | "-V" => saw_version = true,
            "--uninstall" | "/uninstall" => {
                explicit_command = Some(Command::Uninstall);
                opts.command = Command::Uninstall;
            }
            "--silent" | "/S" | "/silent" => opts.silent = true,
            "--dir" | "--install-dir" => {
                i += 1;
                let value = args
                    .get(i)
                    .ok_or_else(|| "Missing value for --dir".to_string())?;
                opts.dir = Some(PathBuf::from(value));
            }
            "--no-desktop-shortcut" => {
                opts.desktop_shortcut = false;
                opts.desktop_shortcut_set = true;
            }
            "--desktop-shortcut" => {
                opts.desktop_shortcut = true;
                opts.desktop_shortcut_set = true;
            }
            "--no-start-menu-shortcut" => opts.start_menu_shortcut = false,
            "--start-menu-shortcut" => opts.start_menu_shortcut = true,
            "--no-shortcuts" => {
                opts.desktop_shortcut = false;
                opts.start_menu_shortcut = false;
                opts.desktop_shortcut_set = true;
            }
            "--launch" => opts.launch = true,
            "--purge-data" => opts.purge_data = true,
            "--no-webview2" => opts.install_webview2 = Some(false),
            "--install-webview2" => opts.install_webview2 = Some(true),
            "--install-ollama" => opts.install_ollama = true,
            "--relocated" => opts.relocated = true,
            "--allow-downgrade" => opts.allow_downgrade = true,
            "--webview2-url" => {
                i += 1;
                let value = args
                    .get(i)
                    .ok_or_else(|| "Missing value for --webview2-url".to_string())?;
                opts.webview2_url = value.clone();
            }
            "--ollama-url" => {
                i += 1;
                let value = args
                    .get(i)
                    .ok_or_else(|| "Missing value for --ollama-url".to_string())?;
                opts.ollama_url = value.clone();
            }
            other => {
                if let Some(v) = other.strip_prefix("--dir=") {
                    opts.dir = Some(PathBuf::from(v));
                } else if let Some(v) = other.strip_prefix("--webview2-url=") {
                    opts.webview2_url = v.to_string();
                } else if let Some(v) = other.strip_prefix("--ollama-url=") {
                    opts.ollama_url = v.to_string();
                } else {
                    return Err(format!("Unknown argument: {other}"));
                }
            }
        }
        i += 1;
    }

    // Help/version win regardless of argument order and do not depend on URL validation.
    if saw_help {
        opts.command = Command::Help;
        return Ok(opts);
    }
    if saw_version {
        opts.command = Command::Version;
        return Ok(opts);
    }
    let _ = explicit_command;
    if !opts.webview2_url.starts_with("https://") {
        return Err("--webview2-url must be an https URL".into());
    }
    if !opts.ollama_url.starts_with("https://") {
        return Err("--ollama-url must be an https URL".into());
    }
    if let Some(dir) = &opts.dir
        && dir.as_os_str().is_empty()
    {
        return Err("--dir cannot be empty".into());
    }
    Ok(opts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_to_interactive_install() {
        let o = parse_args(Vec::<String>::new()).unwrap();
        assert_eq!(o.command, Command::Install);
        assert!(!o.silent);
        assert!(o.desktop_shortcut);
        assert!(o.start_menu_shortcut);
        assert!(!o.purge_data);
        assert_eq!(o.webview2_url, default_webview2_url());
    }

    #[test]
    fn parses_silent_install_flags() {
        let o = parse_args([
            "--silent",
            "--dir",
            "D:\\Apps\\Slate",
            "--no-desktop-shortcut",
            "--launch",
            "--webview2-url=https://example.test/wv2.exe",
        ])
        .unwrap();
        assert!(o.silent);
        assert_eq!(o.dir.unwrap().to_string_lossy(), "D:\\Apps\\Slate");
        assert!(!o.desktop_shortcut);
        assert!(o.start_menu_shortcut);
        assert!(o.launch);
        assert_eq!(o.webview2_url, "https://example.test/wv2.exe");
    }

    #[test]
    fn parses_uninstall_with_purge() {
        let o = parse_args(["--uninstall", "--silent", "--purge-data", "--relocated"]).unwrap();
        assert_eq!(o.command, Command::Uninstall);
        assert!(o.silent);
        assert!(o.purge_data);
        assert!(o.relocated);
    }

    #[test]
    fn help_and_version_win() {
        assert_eq!(parse_args(["--help"]).unwrap().command, Command::Help);
        assert_eq!(parse_args(["--version"]).unwrap().command, Command::Version);
        assert_eq!(parse_args(["/?"]).unwrap().command, Command::Help);
        assert_eq!(
            parse_args(["--help", "--uninstall", "--silent", "--purge-data"])
                .unwrap()
                .command,
            Command::Help
        );
    }

    #[test]
    fn update_shortcut_default_follows_the_existing_shortcut() {
        let mut o = parse_args(Vec::<String>::new()).unwrap();
        assert!(!o.desktop_shortcut_set);
        apply_update_shortcut_default(&mut o, false, false);
        assert!(
            o.desktop_shortcut,
            "first install defaults to a desktop shortcut"
        );
        apply_update_shortcut_default(&mut o, true, false);
        assert!(!o.desktop_shortcut, "an update keeps the shortcut deleted");
        let mut explicit = parse_args(["--desktop-shortcut"]).unwrap();
        apply_update_shortcut_default(&mut explicit, true, false);
        assert!(explicit.desktop_shortcut, "an explicit flag wins");
    }

    #[test]
    fn parses_allow_downgrade() {
        assert!(!parse_args(Vec::<String>::new()).unwrap().allow_downgrade);
        assert!(
            parse_args(["--silent", "--allow-downgrade"])
                .unwrap()
                .allow_downgrade
        );
    }

    #[test]
    fn rejects_unknown_and_missing_values() {
        assert!(parse_args(["--bogus"]).is_err());
        assert!(parse_args(["--dir"]).is_err());
        assert!(parse_args(["--webview2-url", "ftp://nope"]).is_err());
        assert!(parse_args(["--webview2-url", "http://insecure.test/setup.exe"]).is_err());
        assert!(parse_args(["--ollama-url", "http://insecure.test/setup.exe"]).is_err());
    }
}
