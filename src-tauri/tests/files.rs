//! Task 2.0 / 2.1: sandbox, directory listing, reader, watcher (temp dirs).

use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use slate_lib::AppError;
use slate_lib::services::file_watcher::{self, FsChangeKind};
use slate_lib::services::workspace::{
    Intent, MAX_READ_BYTES, Sandbox, check_path_syntax, is_windows_device_name, list_directory,
    read_text_file,
};

fn setup() -> (tempfile::TempDir, Sandbox) {
    let tmp = tempfile::tempdir().unwrap();
    let root =
        dunce::canonicalize(tmp.path().join("ws").to_owned().as_path()).unwrap_or_else(|_| {
            fs::create_dir_all(tmp.path().join("ws")).unwrap();
            dunce::canonicalize(tmp.path().join("ws")).unwrap()
        });
    fs::create_dir_all(root.join(".git/hooks")).unwrap();
    fs::create_dir_all(root.join("node_modules/x")).unwrap();
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/a.ts"), "export const a = 1;\nline2\nline3\n").unwrap();
    fs::write(root.join("README.md"), "hi\n").unwrap();
    fs::write(root.join(".git/config"), "[core]\n").unwrap();
    let sb = Sandbox::new(root, false, vec![]);
    (tmp, sb)
}

fn names(nodes: &[slate_lib::models::FileNode]) -> Vec<String> {
    nodes.iter().map(|n| n.name.clone()).collect()
}

#[test]
fn rejects_traversal_and_outside_absolute() {
    let (tmp, sb) = setup();
    fs::write(tmp.path().join("secret.txt"), "s").unwrap();
    for p in ["../secret.txt", "src/../../secret.txt", "src/../a.ts"] {
        assert!(
            matches!(sb.resolve(p, Intent::Read), Err(AppError::PathEscape(_))),
            "{p}"
        );
    }
    let abs = tmp.path().join("secret.txt");
    assert!(matches!(
        sb.resolve(abs.to_str().unwrap(), Intent::Read),
        Err(AppError::PathEscape(_))
    ));
    assert!(matches!(
        sb.resolve("a\0b", Intent::Read),
        Err(AppError::PathEscape(_))
    ));
}

#[test]
fn allows_inside_and_new_nested_create() {
    let (_tmp, sb) = setup();
    let r = sb.resolve("src/a.ts", Intent::Read).unwrap();
    assert_eq!(r.rel.as_deref(), Some(Path::new("src/a.ts")));
    let c = sb.resolve("new/deep/file.txt", Intent::Create).unwrap();
    assert!(c.abs.starts_with(sb.root()));
}

#[cfg(unix)]
#[test]
fn rejects_symlink_escape_and_create_through_symlinked_parent() {
    let (tmp, sb) = setup();
    let outside = tmp.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("id_rsa"), "k").unwrap();
    std::os::unix::fs::symlink(outside.join("id_rsa"), sb.root().join("link")).unwrap();
    std::os::unix::fs::symlink(&outside, sb.root().join("newdir")).unwrap();
    assert!(matches!(
        sb.resolve("link", Intent::Read),
        Err(AppError::PathEscape(_))
    ));
    assert!(matches!(
        sb.resolve("newdir/file.txt", Intent::Create),
        Err(AppError::PathEscape(_))
    ));
}

#[cfg(unix)]
#[test]
fn refuses_hardlink_writes() {
    let (_tmp, sb) = setup();
    fs::hard_link(sb.root().join("README.md"), sb.root().join("README2.md")).unwrap();
    assert!(matches!(
        sb.resolve("README2.md", Intent::Write),
        Err(AppError::PermissionDenied(_))
    ));
    assert!(sb.resolve("README2.md", Intent::Read).is_ok());
}

#[test]
fn git_dir_is_write_protected_even_with_outside_access() {
    let (tmp, sb) = setup();
    let sb2 = Sandbox::new(sb.root().to_path_buf(), true, vec![]);
    for p in [".git/config", ".git/hooks/pre-commit"] {
        for sb in [&sb, &sb2] {
            assert!(
                matches!(
                    sb.resolve(p, Intent::Write),
                    Err(AppError::PermissionDenied(_))
                ),
                "{p}"
            );
        }
    }
    assert!(sb.resolve(".git/config", Intent::Read).is_ok());
    // outside access on: /tmp-style absolute path is fine
    let abs = tmp.path().join("x.txt");
    let r = sb2.resolve(abs.to_str().unwrap(), Intent::Create).unwrap();
    assert!(r.rel.is_none());
}

#[test]
fn app_dirs_are_denied_for_read_even_with_outside_access() {
    let (tmp, sb) = setup();
    let cfg = tmp.path().join("appcfg");
    fs::create_dir_all(&cfg).unwrap();
    fs::write(cfg.join("settings.json"), "{}").unwrap();
    let sb2 = Sandbox::new(sb.root().to_path_buf(), true, vec![cfg.clone()]);
    assert!(matches!(
        sb2.resolve(cfg.join("settings.json").to_str().unwrap(), Intent::Read),
        Err(AppError::PermissionDenied(_))
    ));
}

#[test]
fn sensitive_names_are_flagged() {
    let (_tmp, sb) = setup();
    for n in [".env", ".env.local", "server.pem", "id_ed25519", "a.key"] {
        fs::write(sb.root().join(n), "x").unwrap();
        assert!(sb.resolve(n, Intent::Read).unwrap().sensitive, "{n}");
    }
    assert!(!sb.resolve("README.md", Intent::Read).unwrap().sensitive);
}

#[test]
fn windows_syntax_cases_as_pure_logic() {
    for bad in [
        "a.txt:evil",
        "C:\\ws\\a.txt:stream",
        "CON",
        "src\\NUL.txt",
        "com1.log",
        "\\\\server\\share\\x",
        "\\\\?\\UNC\\server\\share",
        "\\\\.\\PhysicalDrive0",
        "src\\..\\x",
        "name.",
        "name ",
    ] {
        assert!(check_path_syntax(bad, true).is_err(), "{bad}");
    }
    for ok in [
        "C:\\ws\\src\\a.ts",
        "\\\\?\\C:\\ws\\src\\a.ts",
        "src/a.ts",
        "console.ts",
        "dir/.env",
    ] {
        assert!(check_path_syntax(ok, true).is_ok(), "{ok}");
    }
    assert!(is_windows_device_name("lpt1.txt"));
    assert!(!is_windows_device_name("lpt10"));
    assert!(check_path_syntax("a/../b", false).is_err());
    assert!(check_path_syntax("", false).is_err());
}

#[test]
fn listing_skips_git_node_modules_and_gitignored() {
    let (_tmp, sb) = setup();
    fs::write(sb.root().join(".gitignore"), "dist/\n*.log\n").unwrap();
    fs::create_dir_all(sb.root().join("dist")).unwrap();
    fs::write(sb.root().join("dist/out.js"), "x").unwrap();
    fs::write(sb.root().join("debug.log"), "x").unwrap();
    let root = sb.resolve("", Intent::List).unwrap();
    let top = list_directory(&sb, &root, 1).unwrap();
    assert_eq!(names(&top.entries), ["src", ".gitignore", "README.md"]);
    assert!(!top.truncated);
    assert!(
        top.entries[0].is_dir && top.entries[0].children.is_none(),
        "lazy children"
    );
    let deep = list_directory(&sb, &root, 2).unwrap();
    assert_eq!(names(deep.entries[0].children.as_ref().unwrap()), ["a.ts"]);
    assert_eq!(
        deep.entries[0].children.as_ref().unwrap()[0].path,
        "src/a.ts"
    );
    let sub = sb.resolve("src", Intent::List).unwrap();
    assert_eq!(
        list_directory(&sb, &sub, 1).unwrap().entries[0].path,
        "src/a.ts"
    );
    // SPEED-8: hitting the entry cap sets `truncated`.
    let small =
        slate_lib::services::workspace::list_directory_with_limit(&sb, &root, 1, 1).unwrap();
    assert_eq!(small.entries.len(), 1);
    assert!(small.truncated);
    assert_eq!(small.limit, 1);
}

#[test]
fn listing_outside_root_is_path_escape() {
    let (_tmp, sb) = setup();
    assert!(matches!(
        sb.resolve("..", Intent::List),
        Err(AppError::PathEscape(_))
    ));
}

#[test]
fn listing_outside_root_works_with_outside_access() {
    let (tmp, sb) = setup();
    let outside = tmp.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("note.txt"), "hi").unwrap();
    let sb2 = Sandbox::new(sb.root().to_path_buf(), true, vec![]);
    let dir = sb2
        .resolve(outside.to_str().unwrap(), Intent::List)
        .unwrap();
    let nodes = list_directory(&sb2, &dir, 1).unwrap().entries;
    assert_eq!(names(&nodes), ["note.txt"]);
    assert!(nodes[0].path.ends_with("note.txt"));
}

#[test]
fn read_file_text_ranges_binary_and_cap() {
    let (_tmp, sb) = setup();
    let f = sb.resolve("src/a.ts", Intent::Read).unwrap();
    let all = read_text_file(&sb, &f, None, None).unwrap();
    assert_eq!(
        (all.total_lines, all.truncated, all.binary),
        (3, false, false)
    );
    assert_eq!(all.path, "src/a.ts");
    let mid = read_text_file(&sb, &f, Some(2), Some(2)).unwrap();
    assert_eq!(mid.content, "line2\n");
    assert_eq!(mid.start_line, 2);

    fs::write(sb.root().join("img.bin"), [0x89, b'P', 0, 1, 2]).unwrap();
    let b = read_text_file(
        &sb,
        &sb.resolve("img.bin", Intent::Read).unwrap(),
        None,
        None,
    )
    .unwrap();
    assert!(b.binary && b.content.is_empty());

    fs::write(
        sb.root().join("big.txt"),
        "x".repeat(MAX_READ_BYTES as usize + 10),
    )
    .unwrap();
    let big = read_text_file(
        &sb,
        &sb.resolve("big.txt", Intent::Read).unwrap(),
        None,
        None,
    )
    .unwrap();
    assert!(big.truncated);
    assert_eq!(big.content.len() as u64, MAX_READ_BYTES);
    assert!(read_text_file(&sb, &sb.resolve("src", Intent::Read).unwrap(), None, None).is_err());
}

#[test]
fn watcher_reports_create_once_and_rename_and_skips_git() {
    let (_tmp, sb) = setup();
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let w = file_watcher::start(
        sb.root(),
        Arc::new(move |b| {
            let _ = tx.lock().unwrap().send(b);
        }),
    )
    .unwrap();
    std::thread::sleep(Duration::from_millis(300));
    fs::write(sb.root().join(".git/HEAD"), "x").unwrap();
    fs::write(sb.root().join("src/x.ts"), "1").unwrap();
    let mut got = Vec::new();
    while let Ok(b) = rx.recv_timeout(Duration::from_millis(900)) {
        got.extend(b);
    }
    let created: Vec<_> = got
        .iter()
        .filter(|c| c.path == "src/x.ts" && c.kind == FsChangeKind::Created)
        .collect();
    assert_eq!(created.len(), 1, "{got:?}");
    assert!(got.iter().all(|c| !c.path.starts_with(".git")), "{got:?}");

    fs::rename(sb.root().join("src/x.ts"), sb.root().join("src/y.ts")).unwrap();
    let mut got = Vec::new();
    while let Ok(b) = rx.recv_timeout(Duration::from_millis(900)) {
        got.extend(b);
    }
    assert!(
        got.iter().any(|c| c.kind == FsChangeKind::Renamed),
        "{got:?}"
    );
    drop(w);
}
