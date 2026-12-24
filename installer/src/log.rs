//! Installer log in `%LOCALAPPDATA%\Slate\Logs\SlateSetup.log`.
//! Every line is timestamped; failures to log are ignored so they never block an
//! install or uninstall.

use std::fs::OpenOptions;
use std::io::Write;

use windows::Win32::System::SystemInformation::GetLocalTime;

use crate::paths::installer_log_file;

pub fn timestamp() -> String {
    let st = unsafe { GetLocalTime() };
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond
    )
}

pub fn local_date_compact() -> String {
    let st = unsafe { GetLocalTime() };
    format!("{:04}{:02}{:02}", st.wYear, st.wMonth, st.wDay)
}

pub fn log(line: &str) {
    let Some(path) = installer_log_file() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "[{}] {line}", timestamp());
    }
}

pub fn log_path_display() -> String {
    installer_log_file()
        .map(|p| p.display().to_string())
        .unwrap_or_else(|| "%LOCALAPPDATA%\\Slate\\Logs\\SlateSetup.log".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_to_installer_log() {
        let marker = format!("unit-test-{}", std::process::id());
        log(&marker);
        if let Some(path) = installer_log_file()
            && let Ok(text) = std::fs::read_to_string(&path)
        {
            assert!(text.contains(&marker));
        }
    }
}
