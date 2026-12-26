//! Tasks 3.4 / 3.5: hardened git, status, anchored checkpoints, undoable restore.
//! Real `git` against temp repos; a `git` shim on PATH records every subcommand so we can
//! assert `clean` is never invoked.
#![cfg(unix)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Once;

use slate_lib::AppError;
use slate_lib::services::git::GitService;

static SHIM: Once = Once::new();
static mut SHIM_LOG: Option<PathBuf> = None;

fn real_git() -> String {
    static REAL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    REAL.get_or_init(|| {
        let o = Command::new("sh")
            .args(["-c", "command -v git"])
            .output()
            .unwrap();
        String::from_utf8(o.stdout).unwrap().trim().to_string()
    })
    .clone()
}

/// Installs the logging shim once for the whole test binary.
fn shim() {
    let _ = real_git();
    SHIM.call_once(|| {
        let real = real_git();
        let dir = Box::leak(Box::new(tempfile::tempdir().unwrap()));
        let log = dir.path().join("calls.log");
        let script = dir.path().join("git");
        fs::write(
            &script,
            format!(
                "#!/bin/sh\necho \"$@\" >> '{}'\nexec '{}' \"$@\"\n",
                log.display(),
                real
            ),
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!(
            "{}:{}",
            dir.path().display(),
            std::env::var("PATH").unwrap()
        );
        // SAFETY: runs once, before any test in this binary spawns git.
        unsafe {
            std::env::set_var("PATH", path);
            SHIM_LOG = Some(log);
        }
    });
}

fn shim_log() -> String {
    #[allow(static_mut_refs)]
    let log = unsafe { SHIM_LOG.clone().unwrap() };
    fs::read_to_string(log).unwrap_or_default()
}

fn g(dir: &Path, args: &[&str]) -> String {
    let o = Command::new(real_git())
        .current_dir(dir)
        .args(args)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_AUTHOR_NAME", "t")
        .env("GIT_AUTHOR_EMAIL", "t@t")
        .env("GIT_COMMITTER_NAME", "t")
        .env("GIT_COMMITTER_EMAIL", "t@t")
        .output()
        .unwrap();
    assert!(
        o.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&o.stderr)
    );
    String::from_utf8_lossy(&o.stdout).trim().to_string()
}

fn write(root: &Path, rel: &str, body: &str) {
    let p = root.join(rel);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, body).unwrap();
}

fn read(root: &Path, rel: &str) -> String {
    fs::read_to_string(root.join(rel)).unwrap()
}

/// Repo with a commit of a.ts + b.ts and a `.gitignore` for `.env`.
fn repo() -> (tempfile::TempDir, PathBuf) {
    shim();
    let td = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(td.path()).unwrap();
    g(&root, &["init", "-q", "-b", "main"]);
    write(&root, ".gitignore", ".env\n");
    write(&root, "a.ts", "a1\n");
    write(&root, "b.ts", "b1\n");
    g(&root, &["add", "-A"]);
    g(&root, &["commit", "-q", "-m", "init"]);
    (td, root)
}

fn svc() -> (tempfile::TempDir, GitService) {
    shim();
    let td = tempfile::tempdir().unwrap();
    let s = GitService::new(td.path().join("shadow-git"));
    (td, s)
}

#[tokio::test(flavor = "multi_thread")]
async fn status_reports_branch_and_changes() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    write(&root, "a.ts", "a2\n");
    write(&root, "sub/new.ts", "n\n");
    write(&root, ".env", "SECRET=1\n");
    let st = git.status(&root).await.unwrap();
    assert!(st.is_repo);
    assert_eq!(st.branch.as_deref(), Some("main"));
    assert_eq!(st.changed_files, vec!["a.ts", "sub/new.ts"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn status_scopes_to_a_subfolder_and_handles_non_repos() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    write(&root, "sub/x.ts", "x\n");
    write(&root, "top.ts", "t\n");
    let st = git.status(&root.join("sub")).await.unwrap();
    assert_eq!(st.changed_files, vec!["x.ts"]);

    let plain = tempfile::tempdir().unwrap();
    let st = git.status(plain.path()).await.unwrap();
    assert!(!st.is_repo && st.changed_files.is_empty() && st.branch.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn checkpoint_leaves_real_index_and_branch_alone() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    write(&root, "b.ts", "b2 staged\n");
    g(&root, &["add", "b.ts"]);
    write(&root, "a.ts", "a2 unstaged\n");
    write(&root, "untracked.ts", "u\n");
    write(&root, ".env", "SECRET=1\n");
    let idx = root.join(".git/index");
    let bytes = fs::read(&idx).unwrap();
    let mtime = fs::metadata(&idx).unwrap().modified().unwrap();
    let head = g(&root, &["rev-parse", "HEAD"]);

    let c = git
        .create_checkpoint(&root, "tab-1", "before agent")
        .await
        .unwrap();
    assert!(
        c.ref_name.starts_with("refs/slate/checkpoints/tab-1/"),
        "{c:?}"
    );
    assert_eq!(c.label, "before agent");
    assert!(!c.is_pre_restore);
    assert_eq!(g(&root, &["rev-parse", &c.ref_name]), c.commit_sha);
    // the snapshot holds tracked, modified and untracked files, but not ignored ones
    let files = g(&root, &["ls-tree", "-r", "--name-only", &c.commit_sha]);
    assert!(files.contains("untracked.ts") && files.contains("a.ts"));
    assert!(!files.contains(".env"));
    assert_eq!(
        g(&root, &["show", &format!("{}:a.ts", c.commit_sha)]),
        "a2 unstaged"
    );

    assert_eq!(fs::read(&idx).unwrap(), bytes);
    assert_eq!(fs::metadata(&idx).unwrap().modified().unwrap(), mtime);
    assert_eq!(g(&root, &["rev-parse", "HEAD"]), head);
    assert_eq!(g(&root, &["branch", "--show-current"]), "main");
    assert!(g(&root, &["stash", "list"]).is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn identical_tree_is_skipped_and_gc_keeps_checkpoints() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    write(&root, "a.ts", "a2\n");
    let c1 = git.create_checkpoint(&root, "t", "one").await.unwrap();
    let c2 = git.create_checkpoint(&root, "t", "two").await.unwrap();
    assert_eq!(c1, c2);
    assert_eq!(git.list_checkpoints(&root, "t").await.unwrap().len(), 1);

    write(&root, "a.ts", "a3\n");
    let c3 = git.create_checkpoint(&root, "t", "three").await.unwrap();
    assert_ne!(c3.commit_sha, c1.commit_sha);
    assert_eq!(c3.id, "2");
    // other tabs have their own namespace
    assert!(
        git.list_checkpoints(&root, "other")
            .await
            .unwrap()
            .is_empty()
    );

    g(
        &root,
        &["-c", "gc.pruneExpire=now", "gc", "-q", "--prune=now"],
    );
    for c in [&c1, &c3] {
        g(
            &root,
            &["cat-file", "-e", &format!("{}^{{commit}}", c.commit_sha)],
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn checkpoint_keeps_same_size_edit_from_a_racy_index() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    g(&root, &["config", "core.trustctime", "false"]);
    let path = root.join("a.ts");
    let mtime = fs::metadata(&path).unwrap().modified().unwrap();

    // Same size, same mtime as the index entry: only Git's racy-git check can see the edit.
    write(&root, "a.ts", "a2\n");
    fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(mtime)
        .unwrap();
    fs::File::options()
        .write(true)
        .open(root.join(".git/index"))
        .unwrap()
        .set_modified(mtime)
        .unwrap();

    let c = git.create_checkpoint(&root, "t", "racy").await.unwrap();
    assert_eq!(g(&root, &["show", &format!("{}:a.ts", c.commit_sha)]), "a2");
}

#[tokio::test(flavor = "multi_thread")]
async fn more_than_fifty_checkpoints_prune_the_oldest() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    for i in 0..53 {
        write(&root, "a.ts", &format!("v{i}\n"));
        git.create_checkpoint(&root, "t", &format!("c{i}"))
            .await
            .unwrap();
    }
    let list = git.list_checkpoints(&root, "t").await.unwrap();
    assert_eq!(list.len(), 50);
    assert_eq!(list[0].label, "c52");
    assert_eq!(list[49].label, "c3");
}

#[tokio::test(flavor = "multi_thread")]
async fn linked_worktree_uses_its_own_index() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    let wt_parent = tempfile::tempdir().unwrap();
    let wt = dunce::canonicalize(wt_parent.path()).unwrap().join("wt");
    g(
        &root,
        &["worktree", "add", "-q", "-b", "feat", wt.to_str().unwrap()],
    );
    write(&wt, "b.ts", "wt staged\n");
    g(&wt, &["add", "b.ts"]);
    write(&wt, "w.ts", "w\n");
    let wt_index = g(
        &wt,
        &["rev-parse", "--path-format=absolute", "--git-path", "index"],
    );
    let before = fs::read(&wt_index).unwrap();
    let main_before = fs::read(root.join(".git/index")).unwrap();

    let c = git.create_checkpoint(&wt, "t", "wt").await.unwrap();
    assert!(g(&wt, &["ls-tree", "-r", "--name-only", &c.commit_sha]).contains("w.ts"));
    assert_eq!(fs::read(&wt_index).unwrap(), before);
    assert_eq!(fs::read(root.join(".git/index")).unwrap(), main_before);
}

#[tokio::test(flavor = "multi_thread")]
async fn non_git_folder_uses_a_shadow_gitdir() {
    let (_s, git) = svc();
    let plain = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(plain.path()).unwrap();
    write(&root, "x.txt", "1\n");
    assert!(git.list_checkpoints(&root, "t").await.unwrap().is_empty());
    assert!(matches!(
        git.restore_checkpoint(&root, "t", "1").await,
        Err(AppError::NotAGitRepo(_))
    ));

    let c = git.create_checkpoint(&root, "t", "first").await.unwrap();
    assert!(!root.join(".git").exists(), "user's folder must stay clean");
    write(&root, "x.txt", "2\n");
    write(&root, "y.txt", "y\n");
    git.restore_checkpoint(&root, "t", &c.id).await.unwrap();
    assert_eq!(read(&root, "x.txt"), "1\n");
    assert!(!root.join("y.txt").exists());
    assert!(!root.join(".git").exists());
    assert_eq!(git.list_checkpoints(&root, "t").await.unwrap().len(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn large_files_are_left_out() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    let git = git.with_max_file_bytes(1024);
    write(&root, "big.bin", &"x".repeat(4096));
    write(&root, "small.txt", "ok\n");
    let c = git.create_checkpoint(&root, "t", "big").await.unwrap();
    let files = g(&root, &["ls-tree", "-r", "--name-only", &c.commit_sha]);
    assert!(files.contains("small.txt") && !files.contains("big.bin"));
}

#[tokio::test(flavor = "multi_thread")]
async fn restore_is_index_safe_non_destructive_and_undoable() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    write(&root, ".env", "SECRET=1\n");
    let target = git.create_checkpoint(&root, "t", "target").await.unwrap();

    // after the checkpoint: new file, modified a.ts, staged b.ts
    write(&root, "new.ts", "later\n");
    write(&root, "a.ts", "a changed\n");
    write(&root, "b.ts", "b staged\n");
    g(&root, &["add", "b.ts"]);
    write(&root, ".env", "SECRET=2\n");
    let idx = root.join(".git/index");
    let bytes = fs::read(&idx).unwrap();

    let outcome = git
        .restore_checkpoint(&root, "t", &target.id)
        .await
        .unwrap();
    let safety = outcome.safety;
    assert!(safety.is_pre_restore);
    assert_eq!(read(&root, "a.ts"), "a1\n");
    assert!(!root.join("new.ts").exists());
    assert_eq!(
        read(&root, ".env"),
        "SECRET=2\n",
        "ignored files are never touched"
    );
    assert_eq!(fs::read(&idx).unwrap(), bytes, "real index byte-identical");
    assert_eq!(
        g(&root, &["show", &format!("{}:new.ts", safety.commit_sha)]),
        "later"
    );
    let list = git.list_checkpoints(&root, "t").await.unwrap();
    assert_eq!(list[0].id, safety.id);
    assert!(list[0].is_pre_restore);

    // undo: restoring the safety checkpoint brings everything back
    git.restore_checkpoint(&root, "t", &safety.id)
        .await
        .unwrap();
    assert_eq!(read(&root, "a.ts"), "a changed\n");
    assert_eq!(read(&root, "new.ts"), "later\n");
    assert_eq!(read(&root, "b.ts"), "b staged\n");
    assert_eq!(read(&root, ".env"), "SECRET=2\n");
    assert_eq!(fs::read(&idx).unwrap(), bytes);

    let log = shim_log();
    let bad = log
        .lines()
        .filter(|l| l.contains("core.fsmonitor=false"))
        .any(|l| l.split_whitespace().any(|w| w == "clean" || w == "stash"));
    assert!(!bad, "slate ran git clean or stash");
}

#[tokio::test(flavor = "multi_thread")]
async fn restore_unknown_checkpoint_is_an_error() {
    let (_t, root) = repo();
    let (_s, git) = svc();
    assert!(git.restore_checkpoint(&root, "t", "99").await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn hostile_repo_config_never_executes() {
    let (_t, root) = repo();
    let (s_dir, git) = svc();
    let sentinel = s_dir.path().join("PWNED");
    let script = s_dir.path().join("evil.sh");
    fs::write(
        &script,
        format!("#!/bin/sh\ntouch '{}'\nexit 0\n", sentinel.display()),
    )
    .unwrap();
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
    let hooks = s_dir.path().join("hooks");
    fs::create_dir_all(&hooks).unwrap();
    for h in [
        "post-checkout",
        "pre-commit",
        "post-commit",
        "reference-transaction",
    ] {
        fs::copy(&script, hooks.join(h)).unwrap();
    }
    let s = script.display();
    let cfg = format!(
        "[core]\n\tfsmonitor = {s}\n\thooksPath = {}\n\tsshCommand = {s}\n\teditor = {s}\n\
         [diff]\n\texternal = {s}\n[gpg]\n\tprogram = {s}\n[commit]\n\tgpgsign = true\n\
         [credential]\n\thelper = {s}\n[filter \"evil\"]\n\tclean = {s}\n\tsmudge = {s}\n\
         \tprocess = {s}\n\trequired = true\n",
        hooks.display()
    );
    let mut conf = fs::read_to_string(root.join(".git/config")).unwrap();
    conf.push_str(&cfg);
    fs::write(root.join(".git/config"), conf).unwrap();
    write(&root, ".gitattributes", "* filter=evil\n");

    write(&root, "a.ts", "hostile edit\n");
    git.status(&root).await.unwrap();
    let c = git.create_checkpoint(&root, "t", "h").await.unwrap();
    write(&root, "a.ts", "later\n");
    git.restore_checkpoint(&root, "t", &c.id).await.unwrap();
    git.list_checkpoints(&root, "t").await.unwrap();
    assert_eq!(read(&root, "a.ts"), "hostile edit\n");
    assert!(!sentinel.exists(), "a hostile config entry executed");
}
