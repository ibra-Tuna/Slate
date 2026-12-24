//! Create and remove `.lnk` shortcuts through the Shell Link COM interfaces.

use std::path::Path;

use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
    CoUninitialize, IPersistFile,
};
use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
use windows::core::{Interface, PCWSTR};

use crate::win::wide;

struct ComGuard;
impl Drop for ComGuard {
    fn drop(&mut self) {
        unsafe {
            CoUninitialize();
        }
    }
}

fn com_init() -> Option<ComGuard> {
    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    if hr.0 >= 0 { Some(ComGuard) } else { None }
}

pub fn create_shortcut(
    lnk: &Path,
    target: &Path,
    args: Option<&str>,
    description: &str,
    working_dir: Option<&Path>,
    icon: Option<(&Path, i32)>,
) -> Result<(), String> {
    if let Some(parent) = lnk.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create shortcut folder {}: {e}", parent.display()))?;
    }
    let _com = com_init();
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| format!("CoCreateInstance(ShellLink) failed: {e}"))?;

        let target_w = wide(&target.to_string_lossy());
        link.SetPath(PCWSTR(target_w.as_ptr()))
            .map_err(|e| format!("SetPath failed: {e}"))?;

        if let Some(a) = args {
            let args_w = wide(a);
            link.SetArguments(PCWSTR(args_w.as_ptr()))
                .map_err(|e| format!("SetArguments failed: {e}"))?;
        }
        let desc_w = wide(description);
        let _ = link.SetDescription(PCWSTR(desc_w.as_ptr()));
        if let Some(wd) = working_dir {
            let wd_w = wide(&wd.to_string_lossy());
            let _ = link.SetWorkingDirectory(PCWSTR(wd_w.as_ptr()));
        }
        if let Some((icon_path, index)) = icon {
            let icon_w = wide(&icon_path.to_string_lossy());
            let _ = link.SetIconLocation(PCWSTR(icon_w.as_ptr()), index);
        }

        let persist: IPersistFile = link
            .cast()
            .map_err(|e| format!("QueryInterface(IPersistFile) failed: {e}"))?;
        let lnk_w = wide(&lnk.to_string_lossy());

        let save = || persist.Save(PCWSTR(lnk_w.as_ptr()), true);
        if save().is_err() {
            // Overwrite a stale or read-only shortcut if a direct save failed.
            let _ = std::fs::remove_file(lnk);
            save().map_err(|e| format!("Could not save shortcut {}: {e}", lnk.display()))?;
        }
    }
    Ok(())
}

pub fn remove_shortcut(lnk: &Path) -> bool {
    match std::fs::remove_file(lnk) {
        Ok(()) => true,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_and_removes_a_shortcut_in_temp() {
        let dir =
            std::env::temp_dir().join(format!("slate-setup-shortcut-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let lnk = dir.join("Test.lnk");
        let target = std::env::current_exe().unwrap();
        create_shortcut(
            &lnk,
            &target,
            Some("--version"),
            "Slate test shortcut",
            dir.parent(),
            Some((&target, 0)),
        )
        .unwrap();
        assert!(lnk.exists());
        assert!(remove_shortcut(&lnk));
        assert!(!lnk.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
