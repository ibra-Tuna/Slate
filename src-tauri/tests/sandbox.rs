//! Task 2.0: capability handles (TOCTOU) and path-syntax property tests.

use std::fs;
use std::io::{Read, Write};

use proptest::prelude::*;
#[cfg(unix)]
use slate_lib::AppError;
use slate_lib::services::workspace::{Intent, Sandbox, check_path_syntax};

fn setup() -> (tempfile::TempDir, Sandbox) {
    let tmp = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(tmp.path()).unwrap().join("ws");
    fs::create_dir_all(root.join("d")).unwrap();
    fs::write(root.join("d/f.txt"), "inside").unwrap();
    let sb = Sandbox::new(root, false, vec![]);
    (tmp, sb)
}

fn read_all(mut f: cap_std::fs::File) -> String {
    let mut s = String::new();
    f.read_to_string(&mut s).unwrap();
    s
}

#[test]
fn open_read_and_create_work_inside() {
    let (_tmp, sb) = setup();
    let r = sb.resolve("d/f.txt", Intent::Read).unwrap();
    assert_eq!(read_all(sb.open_read(&r).unwrap()), "inside");
    let c = sb.resolve("new/deep/x.txt", Intent::Create).unwrap();
    let mut f = sb.create(&c).unwrap();
    f.write_all(b"hi").unwrap();
    assert_eq!(
        fs::read_to_string(sb.root().join("new/deep/x.txt")).unwrap(),
        "hi"
    );
    assert!(sb.create(&c).is_err(), "create_new must not overwrite");
    let w = sb.resolve("new/deep/x.txt", Intent::Write).unwrap();
    assert!(sb.open_write(&w).is_ok());
}

#[cfg(unix)]
#[test]
fn symlink_swapped_after_resolve_is_refused() {
    let (tmp, sb) = setup();
    let outside = tmp.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("f.txt"), "SECRET").unwrap();
    let r = sb.resolve("d/f.txt", Intent::Read).unwrap();
    // Swap the directory for a symlink to the outside folder after resolve.
    fs::rename(sb.root().join("d"), sb.root().join("d.moved")).unwrap();
    std::os::unix::fs::symlink(&outside, sb.root().join("d")).unwrap();
    assert!(sb.open_read(&r).is_err());
    // Swap for a symlink to a different file inside the root: final-path check catches it.
    fs::remove_file(sb.root().join("d")).unwrap();
    fs::create_dir_all(sb.root().join("d")).unwrap();
    fs::write(sb.root().join("other.txt"), "other").unwrap();
    std::os::unix::fs::symlink("../other.txt", sb.root().join("d/f.txt")).unwrap();
    let e = sb.open_read(&r).err();
    assert!(matches!(e, Some(AppError::PathEscape(_))), "{e:?}");
}

#[cfg(unix)]
#[test]
fn symlink_flip_race_never_leaks_outside_content() {
    let (tmp, sb) = setup();
    let outside = tmp.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("f.txt"), "SECRET").unwrap();
    let r = sb.resolve("d/f.txt", Intent::Read).unwrap();
    let root = sb.root().to_path_buf();
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let flag = stop.clone();
    let flipper = std::thread::spawn(move || {
        let tmp_link = root.join("d.tmp");
        while !flag.load(std::sync::atomic::Ordering::Relaxed) {
            let _ = fs::rename(root.join("d"), root.join("d.real"));
            let _ = std::os::unix::fs::symlink(&outside, &tmp_link);
            let _ = fs::rename(&tmp_link, root.join("d"));
            let _ = fs::remove_file(root.join("d"));
            let _ = fs::rename(root.join("d.real"), root.join("d"));
        }
    });
    for _ in 0..2000 {
        if let Ok(f) = sb.open_read(&r) {
            assert_eq!(read_all(f), "inside");
        }
    }
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    flipper.join().unwrap();
}

#[cfg(unix)]
#[test]
fn hardlink_refused_on_handle_even_if_linked_after_resolve() {
    let (_tmp, sb) = setup();
    let w = sb.resolve("d/f.txt", Intent::Write).unwrap();
    fs::hard_link(sb.root().join("d/f.txt"), sb.root().join("alias.txt")).unwrap();
    assert!(matches!(
        sb.open_write(&w),
        Err(AppError::PermissionDenied(_))
    ));
}

proptest! {
    #[test]
    fn syntax_check_never_panics(s in "\\PC{0,40}", win in any::<bool>()) {
        let _ = check_path_syntax(&s, win);
    }

    #[test]
    fn random_paths_never_resolve_outside(parts in proptest::collection::vec(
        prop_oneof![Just("..".to_string()), Just(".".to_string()), Just("/".to_string()),
            Just("\\".to_string()), "[a-zü ]{1,4}"], 0..8)) {
        let (tmp, sb) = setup();
        let raw: String = parts.join("/");
        for intent in [Intent::Read, Intent::Create, Intent::List] {
            if let Ok(r) = sb.resolve(&raw, intent) {
                prop_assert!(r.abs.starts_with(sb.root()), "{raw:?} -> {:?}", r.abs);
            }
        }
        drop(tmp);
    }
}
