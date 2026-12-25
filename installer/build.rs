//! Build script for the Slate bootstrapper.
//!
//! Embeds the built Slate app binary as `payload.bin` in OUT_DIR, derives the app
//! version from the repository package.json (or `SLATE_APP_VERSION`), and compiles the
//! Windows icon + manifest resource script when rc.exe is available on the host.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let repo_root = manifest_dir
        .parent()
        .expect("installer crate must live under repo root")
        .to_path_buf();
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let profile = env::var("PROFILE").unwrap_or_default();
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();

    for var in [
        "SLATE_PAYLOAD_EXE",
        "SLATE_PAYLOAD_DIRECTML",
        "SLATE_APP_VERSION",
        "SLATE_INSTALLER_STUB_PAYLOAD",
        "RC",
        "WindowsSdkBinPath",
        "WindowsSdkDir",
    ] {
        println!("cargo:rerun-if-env-changed={var}");
    }

    // --- version -----------------------------------------------------------
    let version = env::var("SLATE_APP_VERSION")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .or_else(|| read_package_version(&repo_root.join("package.json")))
        .unwrap_or_else(|| "0.0.0".to_string());
    println!("cargo:rustc-env=SLATE_APP_VERSION={version}");
    println!(
        "cargo:rerun-if-changed={}",
        repo_root.join("package.json").display()
    );

    // --- payload -----------------------------------------------------------
    let payload_from_env = env::var_os("SLATE_PAYLOAD_EXE").map(PathBuf::from);
    let default_payload = repo_root
        .join("src-tauri")
        .join("target")
        .join("release")
        .join("slate.exe");
    let payload_path = payload_from_env
        .clone()
        .unwrap_or_else(|| default_payload.clone());
    let allow_stub_env = env::var("SLATE_INSTALLER_STUB_PAYLOAD")
        .map(|v| v == "1")
        .unwrap_or(false);
    let allow_stub = profile != "release" && (profile == "debug" || allow_stub_env);

    // Always emit the rerun hint: if the payload appears later, Cargo must rerun this script
    // instead of reusing an earlier stub build.
    println!("cargo:rerun-if-changed={}", payload_path.display());
    if default_payload != payload_path {
        println!("cargo:rerun-if-changed={}", default_payload.display());
    }

    let (payload, embedded) = match fs::read(&payload_path) {
        Ok(bytes) if bytes.len() > 1024 && bytes.starts_with(b"MZ") => (bytes, true),
        Ok(bytes) => {
            if allow_stub {
                eprintln!(
                    "slate-installer: payload at {} is not a Windows executable ({} bytes); embedding dev stub",
                    payload_path.display(),
                    bytes.len()
                );
                (stub_payload(), false)
            } else {
                panic!(
                    "Slate app payload at {} is not a Windows executable; run `npm run installer:build`",
                    payload_path.display()
                );
            }
        }
        Err(err) => {
            if allow_stub {
                (stub_payload(), false)
            } else {
                panic!(
                    "Cannot read Slate app payload at {}: {err}\n\
                     Build the app first or run `npm run installer:build` (which builds `slate.exe` and then SlateSetup.exe).\n\
                     For compile-only checks, set SLATE_INSTALLER_STUB_PAYLOAD=1 to embed a stub payload.",
                    payload_path.display()
                );
            }
        }
    };
    let payload_out = out_dir.join("payload.bin");
    fs::write(&payload_out, &payload).expect("write payload.bin");
    println!(
        "cargo:rustc-env=SLATE_PAYLOAD_EMBEDDED={}",
        if embedded { "1" } else { "0" }
    );
    println!(
        "cargo:rustc-env=SLATE_PAYLOAD_BYTES={}",
        if embedded { payload.len() } else { 0 }
    );

    // --- DirectML runtime DLL (shipped beside slate.exe for ONNX voice) ----
    let directml_default = payload_path
        .parent()
        .map(|p| p.join("DirectML.dll"))
        .unwrap_or_else(|| PathBuf::from("DirectML.dll"));
    let directml_path = env::var_os("SLATE_PAYLOAD_DIRECTML")
        .map(PathBuf::from)
        .unwrap_or_else(|| directml_default.clone());
    println!("cargo:rerun-if-changed={}", directml_path.display());
    if directml_default != directml_path {
        println!("cargo:rerun-if-changed={}", directml_default.display());
    }
    let (directml, directml_embedded) = match fs::read(&directml_path) {
        Ok(bytes) if bytes.len() > 10_000 && bytes.starts_with(b"MZ") => (bytes, true),
        Ok(bytes) => {
            if embedded {
                panic!(
                    "DirectML runtime at {} is not a Windows DLL ({} bytes); rebuild the app so ort-sys copies DirectML.dll, or set SLATE_PAYLOAD_DIRECTML",
                    directml_path.display(),
                    bytes.len()
                );
            }
            (Vec::new(), false)
        }
        Err(err) => {
            if embedded {
                panic!(
                    "Cannot read DirectML runtime at {}: {err}\n\
                     ONNX voice needs DirectML.dll beside slate.exe. Run `npm run installer:build` after a full app build, or set SLATE_PAYLOAD_DIRECTML.",
                    directml_path.display()
                );
            }
            (Vec::new(), false)
        }
    };
    fs::write(out_dir.join("directml.bin"), &directml).expect("write directml.bin");
    println!(
        "cargo:rustc-env=SLATE_DIRECTML_EMBEDDED={}",
        if directml_embedded { "1" } else { "0" }
    );

    // --- license and third-party notices (DATA-3) ---------------------------
    let license_path = repo_root.join("LICENSE");
    let notices_path = repo_root.join("THIRD-PARTY-NOTICES.txt");
    println!("cargo:rerun-if-changed={}", license_path.display());
    println!("cargo:rerun-if-changed={}", notices_path.display());
    let license = fs::read(&license_path).unwrap_or_else(|err| {
        if profile == "release" {
            panic!(
                "Cannot read {}: {err}. The release installer must ship Slate's MIT LICENSE beside slate.exe.",
                license_path.display()
            );
        }
        eprintln!(
            "slate-installer: LICENSE missing at {} ({err}); embedding empty license",
            license_path.display()
        );
        Vec::new()
    });
    let notices = fs::read(&notices_path).unwrap_or_else(|err| {
        if profile == "release" {
            panic!(
                "Cannot read {}: {err}. Run `node scripts/generate-notices.mjs` before building a release installer.",
                notices_path.display()
            );
        }
        eprintln!(
            "slate-installer: THIRD-PARTY-NOTICES.txt missing at {} ({err}); embedding empty notices",
            notices_path.display()
        );
        Vec::new()
    });
    fs::write(out_dir.join("license.bin"), &license).expect("write license.bin");
    fs::write(out_dir.join("notices.bin"), &notices).expect("write notices.bin");

    // --- resources (Windows / MSVC) ---------------------------------------
    if target_os == "windows" && target_env == "msvc" {
        // SEC-12: resolve dependent DLLs only from System32, never from the folder the
        // installer was launched from (for example Downloads).
        println!("cargo:rustc-link-arg-bins=/DEPENDENTLOADFLAG:0x800");
        compile_resources(&manifest_dir, &repo_root, &out_dir);
    }
}

fn read_package_version(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    // Prefer a line that starts the top-level `"version"` key, not a nested dependency field.
    for line in text.lines() {
        let trimmed = line.trim_start();
        if let Some(rest) = trimmed.strip_prefix("\"version\"") {
            let rest = rest.trim_start().strip_prefix(':')?.trim_start();
            let rest = rest.strip_prefix('"')?;
            let end = rest.find('"')?;
            let v = &rest[..end];
            if !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    let key = "\"version\"";
    let idx = text.find(key)?;
    let rest = &text[idx + key.len()..];
    let colon = rest.find(':')?;
    let rest = &rest[colon + 1..];
    let start = rest.find('"')? + 1;
    let end = rest[start..].find('"')? + start;
    let v = &rest[start..end];
    if v.is_empty() {
        None
    } else {
        Some(v.to_string())
    }
}

fn stub_payload() -> Vec<u8> {
    // Clearly not a real executable; runtime refuses to install this payload.
    let mut bytes = b"MZSLATE-STUB-PAYLOAD-NOT-FOR-RELEASE".to_vec();
    bytes.resize(2048, 0);
    bytes
}

fn compile_resources(manifest_dir: &Path, repo_root: &Path, out_dir: &Path) {
    let release = env::var("PROFILE").unwrap_or_default() == "release";
    let icon = repo_root.join("src-tauri").join("icons").join("icon.ico");
    let manifest = manifest_dir.join("resources").join("setup.manifest");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rerun-if-changed={}", icon.display());
    if !icon.exists() || !manifest.exists() {
        if release {
            panic!(
                "installer icon or manifest is missing; refusing to build a release installer without resources"
            );
        }
        println!(
            "cargo:warning=installer icon or manifest missing; building without embedded resources"
        );
        return;
    }

    let Some(rc) = find_rc() else {
        if release {
            panic!("rc.exe not found; refusing to build a release installer without icon/manifest");
        }
        println!(
            "cargo:warning=rc.exe not found; building SlateSetup.exe without embedded icon/manifest"
        );
        return;
    };

    // Keep the .rc, manifest and icon in OUT_DIR so relative paths in the .rc do not
    // depend on the working directory or machine-specific absolute paths.
    let rc_dir = out_dir.join("winres");
    let _ = fs::create_dir_all(&rc_dir);
    let _ = fs::copy(&icon, rc_dir.join("icon.ico"));
    let manifest_text = fs::read_to_string(&manifest).expect("read setup.manifest");
    let arch = match env::var("CARGO_CFG_TARGET_ARCH")
        .unwrap_or_default()
        .as_str()
    {
        "x86" | "i686" => "x86",
        "aarch64" => "arm64",
        _ => "amd64",
    };
    let manifest_text = manifest_text.replace(
        "processorArchitecture=\"amd64\"",
        &format!("processorArchitecture=\"{arch}\""),
    );
    fs::write(rc_dir.join("setup.manifest"), manifest_text)
        .expect("write architecture-matched setup.manifest");
    let rc_path = rc_dir.join("resources.rc");
    let rc_text = "1 ICON \"icon.ico\"\r\n1 24 \"setup.manifest\"\r\n";
    fs::write(&rc_path, rc_text).expect("write resources.rc");
    let res_path = rc_dir.join("resources.res");

    let status = Command::new(&rc)
        .arg("/nologo")
        .arg("/fo")
        .arg(&res_path)
        .arg(&rc_path)
        .current_dir(&rc_dir)
        .status();
    match status {
        Ok(s) if s.success() && res_path.exists() => {
            println!("cargo:rustc-link-arg-bins={}", res_path.display());
        }
        Ok(s) if release => panic!("rc.exe failed ({s}); cannot build release installer"),
        Ok(s) => println!(
            "cargo:warning=rc.exe failed ({s}); building SlateSetup.exe without embedded icon/manifest"
        ),
        Err(e) if release => panic!("failed to run rc.exe ({e}); cannot build release installer"),
        Err(e) => println!(
            "cargo:warning=failed to run rc.exe ({e}); building SlateSetup.exe without embedded icon/manifest"
        ),
    }
}

fn find_rc() -> Option<PathBuf> {
    if let Some(rc) = env::var_os("RC") {
        let p = PathBuf::from(rc);
        if p.is_file() {
            return Some(p);
        }
    }
    for key in ["WindowsSdkVerBinPath", "WindowsSdkBinPath"] {
        if let Some(base) = env::var_os(key) {
            for rel in ["x64/rc.exe", "rc.exe", "x86/rc.exe"] {
                let p = PathBuf::from(&base).join(rel);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    if let Some(sdk) = env::var_os("WindowsSdkDir")
        && let Some(p) = newest_in_kit_bin(Path::new(&sdk).join("bin"))
    {
        return Some(p);
    }
    let mut roots = Vec::new();
    if let Some(pf86) = env::var_os("ProgramFiles(x86)") {
        roots.push(
            PathBuf::from(pf86)
                .join("Windows Kits")
                .join("10")
                .join("bin"),
        );
    }
    if let Some(pf) = env::var_os("ProgramFiles") {
        roots.push(
            PathBuf::from(pf)
                .join("Windows Kits")
                .join("10")
                .join("bin"),
        );
    }
    for root in roots {
        if let Some(p) = newest_in_kit_bin(root) {
            return Some(p);
        }
    }
    // Fall back to PATH.
    if let Some(paths) = env::var_os("PATH") {
        for dir in env::split_paths(&paths) {
            let p = dir.join("rc.exe");
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn newest_in_kit_bin(kit_bin: PathBuf) -> Option<PathBuf> {
    let entries = fs::read_dir(&kit_bin).ok()?;
    let mut versions: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_dir())
        .collect();
    versions.sort();
    for v in versions.into_iter().rev() {
        for arch in ["x64", "x86", "arm64"] {
            let p = v.join(arch).join("rc.exe");
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}
