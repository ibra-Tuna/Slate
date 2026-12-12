//! Task 2.3: pre-edit snapshots, change records, file / hunk / session revert (temp dirs).

use std::fs;
use std::path::Path;

use slate_lib::AppError;
use slate_lib::services::snapshots::{ChangeCtx, SnapshotStore, parse_snapshot_name, sha256_hex};
use slate_lib::services::workspace::Sandbox;

struct Env {
    _tmp: tempfile::TempDir,
    ws: std::path::PathBuf,
    sb: Sandbox,
    store: SnapshotStore,
}

fn env() -> Env {
    let tmp = tempfile::tempdir().unwrap();
    let ws = dunce::canonicalize(tmp.path()).unwrap().join("ws");
    fs::create_dir_all(ws.join("src")).unwrap();
    fs::create_dir_all(ws.join(".git")).unwrap();
    let store = SnapshotStore::new(tmp.path().join("data").join("snapshots"));
    let sb = Sandbox::new(ws.clone(), false, vec![]);
    Env {
        _tmp: tmp,
        ws,
        sb,
        store,
    }
}

fn ctx(conv: &str) -> ChangeCtx {
    ChangeCtx {
        tab_id: "tab1".into(),
        conversation_id: conv.into(),
        tool_call_id: Some("call-1".into()),
    }
}

fn read(p: &Path) -> String {
    fs::read_to_string(p).unwrap()
}

fn lines(n: usize, prefix: &str) -> String {
    (1..=n).map(|i| format!("{prefix}{i}\n")).collect()
}

#[test]
fn write_snapshots_original_and_revert_restores_exact_bytes() {
    let e = env();
    let original = b"keep\r\nme\xff\r\n".to_vec(); // CRLF + invalid UTF-8
    fs::write(e.ws.join("src/a.txt"), &original).unwrap();
    let rec = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "src/a.txt", b"new\n")
        .unwrap();

    assert_eq!(rec.pre_edit_hash, sha256_hex(&original));
    let snap = Path::new(&rec.snapshot_path);
    let name = snap.file_name().unwrap().to_string_lossy().into_owned();
    assert_eq!(parse_snapshot_name(&name).unwrap().1, rec.pre_edit_hash);
    assert_eq!(fs::read(snap).unwrap(), original);
    assert_eq!(rec.file_path, "src/a.txt");
    assert!(rec.hunks.is_empty(), "non-UTF-8 original: no hunks");

    assert_eq!(e.store.list_changes("tab1", Some("c1")).unwrap().len(), 1);
    e.store.revert_file(&e.sb, "tab1", &rec.id).unwrap();
    assert_eq!(fs::read(e.ws.join("src/a.txt")).unwrap(), original);
    assert!(e.store.list_changes("tab1", None).unwrap().is_empty());
}

#[test]
fn records_survive_a_new_store_instance() {
    let e = env();
    fs::write(e.ws.join("a.txt"), "one\n").unwrap();
    let rec = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "a.txt", b"two\n")
        .unwrap();
    let again = SnapshotStore::new(e.store.root().to_path_buf());
    assert_eq!(again.list_changes("tab1", None).unwrap(), vec![rec.clone()]);
    again.revert_file(&e.sb, "tab1", &rec.id).unwrap();
    assert_eq!(read(&e.ws.join("a.txt")), "one\n");
}

#[test]
fn created_file_is_deleted_on_revert() {
    let e = env();
    let rec = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "src/deep/new.txt", b"hello\n")
        .unwrap();
    assert!(rec.snapshot_path.is_empty() && rec.pre_edit_hash.is_empty());
    assert_eq!(read(&e.ws.join("src/deep/new.txt")), "hello\n");
    e.store.revert_file(&e.sb, "tab1", &rec.id).unwrap();
    assert!(!e.ws.join("src/deep/new.txt").exists());
}

#[test]
fn revert_hunk_keeps_other_hunks_and_conflicts_when_changed() {
    let e = env();
    let old = lines(30, "l");
    fs::write(e.ws.join("f.txt"), &old).unwrap();
    let new = old.replace("l2\n", "L2\n").replace("l28\n", "L28\n");
    let rec = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "f.txt", new.as_bytes())
        .unwrap();
    assert_eq!(rec.hunks.len(), 2);

    e.store.revert_hunk(&e.sb, "tab1", &rec.id, 1).unwrap();
    let after = read(&e.ws.join("f.txt"));
    assert!(after.contains("L2\n") && after.contains("l28\n") && !after.contains("L28"));
    // Already reverted.
    assert!(matches!(
        e.store.revert_hunk(&e.sb, "tab1", &rec.id, 1),
        Err(AppError::Conflict(_))
    ));

    // The user edits inside hunk 0: typed conflict, file untouched.
    let touched = after.replace("L2\n", "mine\n");
    fs::write(e.ws.join("f.txt"), &touched).unwrap();
    let err = e.store.revert_hunk(&e.sb, "tab1", &rec.id, 0).unwrap_err();
    assert!(matches!(err, AppError::Conflict(_)), "{err:?}");
    assert_eq!(read(&e.ws.join("f.txt")), touched);
    // Whole-file revert also conflicts (file changed since).
    assert!(matches!(
        e.store.revert_file(&e.sb, "tab1", &rec.id),
        Err(AppError::Conflict(_))
    ));
    assert!(matches!(
        e.store.revert_hunk(&e.sb, "tab1", &rec.id, 9),
        Err(AppError::Config(_))
    ));
}

#[test]
fn reverting_hunks_in_order_shifts_correctly_and_clears_the_change() {
    let e = env();
    let old = lines(30, "l");
    fs::write(e.ws.join("f.txt"), &old).unwrap();
    let new = old.replace("l2\n", "L2a\nL2b\n").replace("l28\n", "L28\n");
    let rec = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "f.txt", new.as_bytes())
        .unwrap();
    e.store.revert_hunk(&e.sb, "tab1", &rec.id, 0).unwrap();
    e.store.revert_hunk(&e.sb, "tab1", &rec.id, 1).unwrap();
    assert_eq!(read(&e.ws.join("f.txt")), old);
    assert!(e.store.list_changes("tab1", None).unwrap().is_empty());
}

#[test]
fn revert_session_is_newest_first_and_scoped_to_conversation() {
    let e = env();
    fs::write(e.ws.join("a.txt"), "v0\n").unwrap();
    fs::write(e.ws.join("other.txt"), "o0\n").unwrap();
    e.store
        .apply_write(&e.sb, &ctx("c1"), "a.txt", b"v1\n")
        .unwrap();
    e.store
        .apply_write(&e.sb, &ctx("c1"), "a.txt", b"v2\n")
        .unwrap();
    e.store
        .apply_write(&e.sb, &ctx("c1"), "made.txt", b"x\n")
        .unwrap();
    e.store
        .apply_write(&e.sb, &ctx("c2"), "other.txt", b"o1\n")
        .unwrap();

    e.store.revert_session(&e.sb, "tab1", "c1").unwrap();
    assert_eq!(read(&e.ws.join("a.txt")), "v0\n");
    assert!(!e.ws.join("made.txt").exists());
    assert_eq!(read(&e.ws.join("other.txt")), "o1\n");
    assert_eq!(e.store.list_changes("tab1", None).unwrap().len(), 1);
}

#[test]
fn revert_session_stops_at_conflict_and_keeps_earlier_reverts() {
    let e = env();
    fs::write(e.ws.join("a.txt"), "v0\n").unwrap();
    fs::write(e.ws.join("b.txt"), "b0\n").unwrap();
    e.store
        .apply_write(&e.sb, &ctx("c1"), "a.txt", b"v1\n")
        .unwrap();
    e.store
        .apply_write(&e.sb, &ctx("c1"), "b.txt", b"b1\n")
        .unwrap();
    fs::write(e.ws.join("a.txt"), "user\n").unwrap();
    let err = e.store.revert_session(&e.sb, "tab1", "c1").unwrap_err();
    assert!(matches!(err, AppError::Conflict(_)));
    assert_eq!(read(&e.ws.join("b.txt")), "b0\n");
    assert_eq!(read(&e.ws.join("a.txt")), "user\n");
    assert_eq!(e.store.list_changes("tab1", None).unwrap().len(), 1);
}

#[test]
fn edit_requires_exactly_one_match() {
    let e = env();
    fs::write(e.ws.join("a.txt"), "foo bar\nfoo baz\n").unwrap();
    for target in ["foo", "nope", ""] {
        let r = e.store.apply_edit(&e.sb, &ctx("c1"), "a.txt", target, "X");
        assert!(matches!(r, Err(AppError::Config(_))), "{target}");
        assert_eq!(read(&e.ws.join("a.txt")), "foo bar\nfoo baz\n");
    }
    assert!(e.store.list_changes("tab1", None).unwrap().is_empty());
    let rec = e
        .store
        .apply_edit(&e.sb, &ctx("c1"), "a.txt", "foo baz", "qux")
        .unwrap();
    assert_eq!(read(&e.ws.join("a.txt")), "foo bar\nqux\n");
    assert_eq!(rec.hunks.len(), 1);
    assert!(matches!(
        e.store
            .apply_edit(&e.sb, &ctx("c1"), "missing.txt", "a", "b"),
        Err(AppError::Config(_))
    ));
}

#[test]
fn sandbox_rules_apply_before_any_snapshot() {
    let e = env();
    fs::write(e.ws.join("../outside.txt"), "o").unwrap();
    for bad in ["../outside.txt", ".git/config", "src/../../outside.txt"] {
        assert!(
            e.store.apply_write(&e.sb, &ctx("c1"), bad, b"x").is_err(),
            "{bad}"
        );
    }
    assert_eq!(read(&e.ws.join("../outside.txt")), "o");
    assert!(!e.store.root().join("tab1").exists());
    // A folder is not a file.
    assert!(e.store.apply_write(&e.sb, &ctx("c1"), "src", b"x").is_err());
    // Bad ids never reach the disk.
    let bad = ChangeCtx {
        tab_id: "../x".into(),
        ..ctx("c1")
    };
    assert!(e.store.apply_write(&e.sb, &bad, "a.txt", b"x").is_err());
}

#[test]
fn binary_files_get_snapshot_but_no_hunks() {
    let e = env();
    let bin = vec![0u8, 1, 2, 3, 0, 255];
    fs::write(e.ws.join("b.bin"), &bin).unwrap();
    let rec = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "b.bin", &[9, 0, 9])
        .unwrap();
    assert!(rec.hunks.is_empty());
    assert!(matches!(
        e.store.revert_hunk(&e.sb, "tab1", &rec.id, 0),
        Err(AppError::Config(_))
    ));
    e.store.revert_file(&e.sb, "tab1", &rec.id).unwrap();
    assert_eq!(fs::read(e.ws.join("b.bin")).unwrap(), bin);
}

#[test]
fn large_text_skips_hunks_and_identical_write_is_a_noop() {
    let e = env();
    let big = "x\n".repeat(1_100_000); // 2.2 MB
    fs::write(e.ws.join("big.txt"), &big).unwrap();
    let rec = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "big.txt", b"small\n")
        .unwrap();
    assert!(rec.hunks.is_empty());
    e.store.revert_file(&e.sb, "tab1", &rec.id).unwrap();
    assert_eq!(read(&e.ws.join("big.txt")), big);

    fs::write(e.ws.join("same.txt"), "s\n").unwrap();
    let before = e.store.list_changes("tab1", None).unwrap().len();
    let rec = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "same.txt", b"s\n")
        .unwrap();
    assert!(rec.hunks.is_empty() && rec.snapshot_path.is_empty());
    assert_eq!(e.store.list_changes("tab1", None).unwrap().len(), before);
}

#[test]
fn identical_originals_share_one_snapshot_blob() {
    let e = env();
    fs::write(e.ws.join("a.txt"), "same\n").unwrap();
    fs::write(e.ws.join("b.txt"), "same\n").unwrap();
    let a = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "a.txt", b"1\n")
        .unwrap();
    let b = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "b.txt", b"2\n")
        .unwrap();
    assert_eq!(a.snapshot_path, b.snapshot_path);
}

#[test]
fn tampered_snapshot_is_refused() {
    let e = env();
    fs::write(e.ws.join("a.txt"), "orig\n").unwrap();
    let rec = e
        .store
        .apply_write(&e.sb, &ctx("c1"), "a.txt", b"new\n")
        .unwrap();
    fs::write(&rec.snapshot_path, "evil\n").unwrap();
    assert!(matches!(
        e.store.revert_file(&e.sb, "tab1", &rec.id),
        Err(AppError::Io(_))
    ));
    assert_eq!(read(&e.ws.join("a.txt")), "new\n");
}
