//! Typed helpers over the Win32 registry for per-user ARP registration and
//! WebView2 / Ollama detection.

use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, WIN32_ERROR};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE, REG_DWORD, REG_EXPAND_SZ,
    REG_OPTION_NON_VOLATILE, REG_SZ, REG_VALUE_TYPE, RegCloseKey, RegCreateKeyExW, RegDeleteTreeW,
    RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
};
use windows::core::PCWSTR;

use crate::win::{from_wide, wide};

fn ok(err: WIN32_ERROR) -> bool {
    err == ERROR_SUCCESS
}

fn open_key(root: HKEY, subkey: &str) -> Option<HKEY> {
    let path = wide(subkey);
    let mut key = HKEY::default();
    let err = unsafe { RegOpenKeyExW(root, PCWSTR(path.as_ptr()), None, KEY_READ, &mut key) };
    if ok(err) { Some(key) } else { None }
}

pub fn read_string(root: HKEY, subkey: &str, value: &str) -> Option<String> {
    unsafe {
        let key = open_key(root, subkey)?;
        let name = wide(value);
        let mut ty = REG_VALUE_TYPE::default();
        let mut len: u32 = 0;
        let err = RegQueryValueExW(
            key,
            PCWSTR(name.as_ptr()),
            None,
            Some(&mut ty),
            None,
            Some(&mut len),
        );
        if !ok(err) || len == 0 {
            let _ = RegCloseKey(key);
            return None;
        }
        let mut buf = vec![0u8; len as usize];
        let err = RegQueryValueExW(
            key,
            PCWSTR(name.as_ptr()),
            None,
            Some(&mut ty),
            Some(buf.as_mut_ptr()),
            Some(&mut len),
        );
        let _ = RegCloseKey(key);
        if !ok(err) {
            return None;
        }
        if ty != REG_SZ && ty != REG_EXPAND_SZ {
            return None;
        }
        let bytes = &buf[..(len as usize).min(buf.len())];
        let mut utf16: Vec<u16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes(*c))
            .collect();
        if utf16.last() != Some(&0) {
            utf16.push(0);
        }
        let s = from_wide(&utf16);
        if s.is_empty() { None } else { Some(s) }
    }
}

pub fn read_u32(root: HKEY, subkey: &str, value: &str) -> Option<u32> {
    unsafe {
        let key = open_key(root, subkey)?;
        let name = wide(value);
        let mut ty = REG_VALUE_TYPE::default();
        let mut data = [0u8; 4];
        let mut len = data.len() as u32;
        let err = RegQueryValueExW(
            key,
            PCWSTR(name.as_ptr()),
            None,
            Some(&mut ty),
            Some(data.as_mut_ptr()),
            Some(&mut len),
        );
        let _ = RegCloseKey(key);
        if ok(err) && ty == REG_DWORD && len >= 4 {
            Some(u32::from_le_bytes(data))
        } else {
            None
        }
    }
}

pub fn key_exists(root: HKEY, subkey: &str) -> bool {
    if let Some(key) = open_key(root, subkey) {
        unsafe {
            let _ = RegCloseKey(key);
        }
        true
    } else {
        false
    }
}

fn create_key(root: HKEY, subkey: &str) -> Result<HKEY, String> {
    let path = wide(subkey);
    let mut key = HKEY::default();
    let err = unsafe {
        RegCreateKeyExW(
            root,
            PCWSTR(path.as_ptr()),
            None,
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut key,
            None,
        )
    };
    if ok(err) {
        Ok(key)
    } else {
        Err(format!("RegCreateKeyExW({subkey}) failed: {}", err.0))
    }
}

pub fn write_string(root: HKEY, subkey: &str, value: &str, data: &str) -> Result<(), String> {
    let key = create_key(root, subkey)?;
    let name = wide(value);
    let data_w = wide(data);
    let bytes = unsafe {
        std::slice::from_raw_parts(
            data_w.as_ptr() as *const u8,
            data_w.len() * std::mem::size_of::<u16>(),
        )
    };
    let err = unsafe { RegSetValueExW(key, PCWSTR(name.as_ptr()), None, REG_SZ, Some(bytes)) };
    unsafe {
        let _ = RegCloseKey(key);
    }
    if ok(err) {
        Ok(())
    } else {
        Err(format!(
            "RegSetValueExW({subkey}\\{value}) failed: {}",
            err.0
        ))
    }
}

pub fn write_u32(root: HKEY, subkey: &str, value: &str, data: u32) -> Result<(), String> {
    let key = create_key(root, subkey)?;
    let name = wide(value);
    let bytes = data.to_le_bytes();
    let err = unsafe { RegSetValueExW(key, PCWSTR(name.as_ptr()), None, REG_DWORD, Some(&bytes)) };
    unsafe {
        let _ = RegCloseKey(key);
    }
    if ok(err) {
        Ok(())
    } else {
        Err(format!(
            "RegSetValueExW({subkey}\\{value}) failed: {}",
            err.0
        ))
    }
}

/// Delete a registry key tree (values and subkeys). Missing keys are fine.
pub fn delete_tree(root: HKEY, subkey: &str) -> Result<(), String> {
    let path = wide(subkey);
    let err = unsafe { RegDeleteTreeW(root, PCWSTR(path.as_ptr())) };
    if ok(err) || err == ERROR_FILE_NOT_FOUND {
        Ok(())
    } else {
        Err(format!("RegDeleteTreeW({subkey}) failed: {}", err.0))
    }
}

pub fn current_user() -> HKEY {
    HKEY_CURRENT_USER
}

pub fn local_machine() -> HKEY {
    HKEY_LOCAL_MACHINE
}

#[cfg(test)]
mod tests {
    use super::*;

    // Registry tests only touch a throwaway key under HKCU\Software\SlateSetupTest.
    const TEST_KEY: &str = r"Software\SlateSetupTest\UnitTest";

    #[test]
    fn round_trips_strings_and_dwords() {
        let root = current_user();
        let _ = delete_tree(root, r"Software\SlateSetupTest");
        write_string(root, TEST_KEY, "Name", "Slate").unwrap();
        write_u32(root, TEST_KEY, "Count", 42).unwrap();
        assert_eq!(
            read_string(root, TEST_KEY, "Name").as_deref(),
            Some("Slate")
        );
        assert_eq!(read_u32(root, TEST_KEY, "Count"), Some(42));
        assert!(key_exists(root, TEST_KEY));
        delete_tree(root, r"Software\SlateSetupTest").unwrap();
        assert!(!key_exists(root, TEST_KEY));
        assert_eq!(read_string(root, TEST_KEY, "Name"), None);
    }
}
