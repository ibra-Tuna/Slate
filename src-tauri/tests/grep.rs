//! Task 2.2: grep_search (temp fixture repos).

use std::fs;
use std::sync::atomic::AtomicBool;

use slate_lib::AppError;
use slate_lib::services::grep::{GrepOptions, MAX_HITS, grep_search};
use slate_lib::services::workspace::{Intent, Sandbox};

fn setup() -> (tempfile::TempDir, Sandbox) {
    let tmp = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(tmp.path()).unwrap().join("ws");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::create_dir_all(root.join("dist")).unwrap();
    fs::create_dir_all(root.join("node_modules/x")).unwrap();
    fs::write(root.join(".gitignore"), "dist/\n").unwrap();
    fs::write(
        root.join("src/a.rs"),
        "one\nneedle here\nthree\nfour\nfive\n",
    )
    .unwrap();
    fs::write(root.join("src/b.txt"), "NEEDLE upper\n").unwrap();
    fs::write(root.join("dist/out.js"), "needle ignored\n").unwrap();
    fs::write(root.join("node_modules/x/i.js"), "needle dep\n").unwrap();
    fs::write(root.join("bin.dat"), b"needle\0binary").unwrap();
    fs::write(root.join(".env"), "needle=secret\n").unwrap();
    (tmp, Sandbox::new(root, false, vec![]))
}

fn run(
    sb: &Sandbox,
    pat: &str,
    o: &GrepOptions,
) -> Result<slate_lib::services::grep::GrepResult, AppError> {
    let scope = sb.resolve(o.path.as_deref().unwrap_or(""), Intent::List)?;
    grep_search(sb, &scope, pat, o, &AtomicBool::new(false))
}

fn paths(r: &slate_lib::services::grep::GrepResult) -> Vec<String> {
    let mut p: Vec<_> = r.hits.iter().map(|h| h.path.clone()).collect();
    p.sort();
    p
}

#[test]
fn skips_ignored_binary_sensitive_and_is_case_insensitive() {
    let (_t, sb) = setup();
    let r = run(&sb, "needle", &GrepOptions::default()).unwrap();
    assert_eq!(paths(&r), ["src/a.rs", "src/b.txt"]);
    let r = run(
        &sb,
        "needle",
        &GrepOptions {
            case_sensitive: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(paths(&r), ["src/a.rs"]);
    assert_eq!((r.hits[0].line, r.hits[0].column), (2, 1));
}

#[test]
fn context_glob_and_literal() {
    let (_t, sb) = setup();
    let o = GrepOptions {
        context_lines: 1,
        include: vec!["*.rs".into()],
        ..Default::default()
    };
    let r = run(&sb, "needle", &o).unwrap();
    assert_eq!(r.hits.len(), 1);
    assert_eq!(r.hits[0].before, ["one"]);
    assert_eq!(r.hits[0].after, ["three"]);
    let o = GrepOptions {
        exclude: vec!["*.rs".into()],
        ..Default::default()
    };
    assert_eq!(paths(&run(&sb, "needle", &o).unwrap()), ["src/b.txt"]);
    fs::write(sb.root().join("src/c.txt"), "a.b(\n").unwrap();
    let o = GrepOptions {
        literal: true,
        ..Default::default()
    };
    assert_eq!(run(&sb, "a.b(", &o).unwrap().hits.len(), 1);
}

#[test]
fn caps_large_files_and_hits() {
    let (_t, sb) = setup();
    fs::write(sb.root().join("big.txt"), "needle\n".repeat(400_000)).unwrap();
    fs::write(sb.root().join("many.txt"), "hit\n".repeat(600)).unwrap();
    let r = run(&sb, "needle", &GrepOptions::default()).unwrap();
    assert!(!paths(&r).contains(&"big.txt".to_string()));
    let r = run(&sb, "hit", &GrepOptions::default()).unwrap();
    assert_eq!(r.hits.len(), MAX_HITS);
    assert!(r.truncated);
}

#[test]
fn invalid_regex_and_escape_and_cancel() {
    let (t, sb) = setup();
    assert!(matches!(
        run(&sb, "(", &GrepOptions::default()),
        Err(AppError::Config(_))
    ));
    let o = GrepOptions {
        path: Some("../".into()),
        ..Default::default()
    };
    assert!(matches!(run(&sb, "x", &o), Err(AppError::PathEscape(_))));
    let o = GrepOptions {
        path: Some(t.path().to_string_lossy().into()),
        ..Default::default()
    };
    assert!(matches!(run(&sb, "x", &o), Err(AppError::PathEscape(_))));
    let scope = sb.resolve("", Intent::List).unwrap();
    let r = grep_search(
        &sb,
        &scope,
        "needle",
        &GrepOptions::default(),
        &AtomicBool::new(true),
    )
    .unwrap();
    assert!(r.cancelled && r.hits.is_empty());
}

#[test]
fn single_file_scope() {
    let (_t, sb) = setup();
    let o = GrepOptions {
        path: Some("src/b.txt".into()),
        ..Default::default()
    };
    assert_eq!(paths(&run(&sb, "needle", &o).unwrap()), ["src/b.txt"]);
}
