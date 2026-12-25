//! Git service (Task 3.4): a hardened `GitCmd`, repo detection and `git_status`.
//!
//! Every git call Slate makes goes through [`GitCmd`]: it is spawned through `ProcessGuard`,
//! never reads user/system config, never pages or prompts, and neutralises every config key
//! a hostile repository could use to execute code (`core.fsmonitor`, `core.hooksPath`,
//! `diff.external`, `gpg.program` via `commit.gpgsign=false`, `filter.*` drivers, credential
//! helpers). Checkpoints live in `services::checkpoints`.
//!
//! Non-git folders get a *shadow* gitdir under the app data dir (`--git-dir` + `--work-tree`),
//! so the user's tree is never touched with a `.git` directory.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

use crate::error::AppError;
use crate::models::GitStatus;
use crate::services::process_guard::ProcessGuard;

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(60);
pub const LONG_TIMEOUT: Duration = Duration::from_secs(300);
/// Hard cap on captured stdout (status of a huge tree, `ls-files`).
const MAX_STDOUT: usize = 64 * 1024 * 1024;
/// Upper bound for `GitStatus.changed_files` (the UI shows a count + a short list).
pub const MAX_CHANGED_FILES: usize = 10_000;

// ---------------------------------------------------------------------------------------------
// GitCmd
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct GitOutput {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: String,
}

impl GitOutput {
    pub fn success(&self) -> bool {
        self.code == Some(0)
    }

    pub fn stdout_str(&self) -> String {
        String::from_utf8_lossy(&self.stdout).trim().to_string()
    }
}

#[derive(Debug, Clone)]
pub struct GitCmd {
    cwd: PathBuf,
    git_dir: Option<PathBuf>,
    work_tree: Option<PathBuf>,
    trusted: Vec<String>,
    extra_config: Vec<String>,
    args: Vec<OsString>,
    envs: Vec<(OsString, OsString)>,
    stdin: Option<Vec<u8>>,
    timeout: Duration,
}

/// A private empty directory (mode 0700 on Unix) used as `core.hooksPath`, so no hook runs (SEC-8).
fn empty_hooks_dir() -> &'static Path {
    static DIR: OnceLock<tempfile::TempDir> = OnceLock::new();
    DIR.get_or_init(|| {
        tempfile::Builder::new()
            .prefix("slate-no-hooks-")
            .tempdir()
            .expect("could not create a private empty hooks directory")
    })
    .path()
}

impl GitCmd {
    pub fn new(cwd: impl Into<PathBuf>) -> Self {
        GitCmd {
            cwd: cwd.into(),
            git_dir: None,
            work_tree: None,
            trusted: Vec::new(),
            extra_config: Vec::new(),
            args: Vec::new(),
            envs: Vec::new(),
            stdin: None,
            timeout: DEFAULT_TIMEOUT,
        }
    }

    pub fn git_dir(mut self, dir: impl Into<PathBuf>) -> Self {
        self.git_dir = Some(dir.into());
        self
    }

    pub fn work_tree(mut self, dir: impl Into<PathBuf>) -> Self {
        self.work_tree = Some(dir.into());
        self
    }

    /// Directories passed as `safe.directory` (command-line config is honoured by git).
    pub fn trust(mut self, dirs: &[String]) -> Self {
        self.trusted.extend(dirs.iter().cloned());
        self
    }

    /// Extra `-c key=value` pairs (e.g. the neutralised `filter.*` drivers).
    pub fn config(mut self, pairs: &[String]) -> Self {
        self.extra_config.extend(pairs.iter().cloned());
        self
    }

    pub fn args<I, S>(mut self, args: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<OsString>,
    {
        self.args.extend(args.into_iter().map(Into::into));
        self
    }

    pub fn env(mut self, k: impl Into<OsString>, v: impl Into<OsString>) -> Self {
        self.envs.push((k.into(), v.into()));
        self
    }

    pub fn index_file(self, p: &Path) -> Self {
        self.env("GIT_INDEX_FILE", p.as_os_str())
    }

    pub fn stdin(mut self, bytes: Vec<u8>) -> Self {
        self.stdin = Some(bytes);
        self
    }

    pub fn timeout(mut self, t: Duration) -> Self {
        self.timeout = t;
        self
    }

    /// The fixed `-c` prefix. Pure, so it is unit-tested.
    pub fn hardened_config(trusted: &[String]) -> Vec<String> {
        let hooks = to_git_path(&empty_hooks_dir().to_string_lossy());
        let mut c = vec![
            "core.fsmonitor=false".to_string(),
            format!("core.hooksPath={hooks}"),
            "safe.bareRepository=explicit".to_string(),
            "core.pager=cat".to_string(),
            "core.editor=true".to_string(),
            "core.askPass=".to_string(),
            "core.sshCommand=false".to_string(),
            "core.quotePath=false".to_string(),
            "commit.gpgsign=false".to_string(),
            "tag.gpgsign=false".to_string(),
            "gpg.program=false".to_string(),
            "diff.external=".to_string(),
            "credential.helper=".to_string(),
            "protocol.ext.allow=never".to_string(),
            "gc.auto=0".to_string(),
            "maintenance.auto=false".to_string(),
        ];
        for t in trusted {
            c.push(format!("safe.directory={t}"));
        }
        c
    }

    fn build(&self) -> Command {
        let mut cmd = Command::new("git");
        cmd.current_dir(&self.cwd);
        if let Some(d) = &self.git_dir {
            let mut a = OsString::from("--git-dir=");
            a.push(d);
            cmd.arg(a);
        }
        if let Some(d) = &self.work_tree {
            let mut a = OsString::from("--work-tree=");
            a.push(d);
            cmd.arg(a);
        }
        cmd.arg("--no-optional-locks");
        for c in Self::hardened_config(&self.trusted)
            .iter()
            .chain(self.extra_config.iter())
        {
            cmd.arg("-c").arg(c);
        }
        cmd.args(&self.args);

        // Scrub the environment: nothing inherited can redirect git or inject config.
        cmd.env_clear();
        for k in [
            "PATH",
            "SystemRoot",
            "SYSTEMROOT",
            "WINDIR",
            "TMP",
            "TEMP",
            "TMPDIR",
            "HOME",
            "USERPROFILE",
        ] {
            if let Some(v) = std::env::var_os(k) {
                cmd.env(k, v);
            }
        }
        cmd.env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_PAGER", "cat")
            .env("PAGER", "cat")
            .env("GIT_EDITOR", "true")
            .env("GIT_ASKPASS", "true")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", null_device())
            .env("GIT_ATTR_NOSYSTEM", "1")
            .env("GIT_ALLOW_PROTOCOL", "none")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("LC_ALL", "C")
            .env("LANGUAGE", "C");
        for (k, v) in &self.envs {
            cmd.env(k, v);
        }
        cmd.stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        if self.stdin.is_some() {
            cmd.stdin(std::process::Stdio::piped());
        } else {
            cmd.stdin(std::process::Stdio::null());
        }
        cmd
    }

    /// Runs git; a non-zero exit is returned in the output, not as an error.
    pub async fn run(self) -> Result<GitOutput, AppError> {
        let timeout = self.timeout;
        let stdin = self.stdin.clone();
        let mut child = ProcessGuard::spawn(self.build())?;
        let mut sin = child.take_stdin();
        let mut sout = child.take_stdout();
        let mut serr = child.take_stderr();
        let io = async {
            let write = async {
                if let (Some(mut s), Some(bytes)) = (sin.take(), stdin) {
                    let _ = s.write_all(&bytes).await;
                    let _ = s.shutdown().await;
                }
            };
            let read_out = async {
                let mut buf = Vec::new();
                if let Some(s) = sout.as_mut() {
                    let _ = s.take(MAX_STDOUT as u64).read_to_end(&mut buf).await;
                }
                buf
            };
            let read_err = async {
                let mut buf = Vec::new();
                if let Some(s) = serr.as_mut() {
                    let _ = s.take(1024 * 1024).read_to_end(&mut buf).await;
                }
                buf
            };
            let (_, out, err) = tokio::join!(write, read_out, read_err);
            (out, err)
        };
        let res = tokio::time::timeout(timeout, async {
            let (out, err) = io.await;
            let st = child.wait().await?;
            Ok::<_, std::io::Error>((st, out, err))
        })
        .await;
        match res {
            Ok(Ok((st, out, err))) => Ok(GitOutput {
                code: st.code(),
                stdout: out,
                stderr: String::from_utf8_lossy(&err).trim().to_string(),
            }),
            Ok(Err(e)) => Err(AppError::Io(format!("git failed: {e}"))),
            Err(_) => {
                child.kill_tree();
                Err(AppError::Io(format!(
                    "git timed out after {}s",
                    timeout.as_secs()
                )))
            }
        }
    }

    /// Runs git and turns a non-zero exit into `AppError::Io` (stderr in the message).
    pub async fn run_ok(self) -> Result<GitOutput, AppError> {
        let label = self
            .args
            .first()
            .map(|a| a.to_string_lossy().into_owned())
            .unwrap_or_default();
        let out = self.run().await?;
        if out.success() {
            Ok(out)
        } else {
            Err(AppError::Io(format!("git {label} failed: {}", out.stderr)))
        }
    }
}

fn null_device() -> &'static str {
    if cfg!(windows) { "NUL" } else { "/dev/null" }
}

// ---------------------------------------------------------------------------------------------
// Pure path helpers (Windows shapes are unit-tested on every platform)
// ---------------------------------------------------------------------------------------------

/// Path as git wants it on the command line: forward slashes, no `\\?\` verbatim prefix.
/// `\\?\C:\a\b` -> `C:/a/b`, `\\?\UNC\srv\share\x` -> `//srv/share/x`, `\\srv\share` -> `//srv/share`.
pub fn to_git_path(p: &str) -> String {
    let s = if let Some(rest) = p.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = p.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        p.to_string()
    };
    s.replace('\\', "/")
}

/// True for `C:/..`, `c:\..` and UNC paths (case-insensitive file systems).
pub fn is_windows_style(p: &str) -> bool {
    let g = to_git_path(p);
    let b = g.as_bytes();
    (b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':') || g.starts_with("//")
}

/// Stable key of a workspace root for its shadow gitdir; Windows-style paths compare
/// case-insensitively and ignore a trailing separator.
pub fn shadow_key(root: &str) -> String {
    let mut g = to_git_path(root);
    while g.len() > 1 && g.ends_with('/') && !g.ends_with(":/") {
        g.pop();
    }
    if is_windows_style(&g) {
        g = g.to_lowercase();
    }
    let digest = Sha256::digest(g.as_bytes());
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// A tab id as one safe ref path component.
pub fn sanitize_ref_component(s: &str) -> String {
    let mut out: String = s
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if out.is_empty() {
        out.push('_');
    }
    out
}

/// `fatal: detected dubious ownership in repository at '/x'` -> `/x`.
pub fn parse_dubious_ownership(stderr: &str) -> Option<String> {
    if !stderr.contains("dubious ownership") {
        return None;
    }
    let after = stderr.split(" at '").nth(1)?;
    let end = after.find('\'')?;
    Some(after[..end].to_string())
}

/// Splits `git status --porcelain=v1 -z --no-renames` output into paths (status letters
/// dropped), keeping only entries below `prefix` (`""` = repo root, else `sub/dir/`).
pub fn parse_porcelain_z(raw: &[u8], prefix: &str) -> Vec<String> {
    let mut out = BTreeSet::new();
    for rec in raw.split(|b| *b == 0) {
        if rec.len() < 4 {
            continue;
        }
        let path = String::from_utf8_lossy(&rec[3..]).into_owned();
        if let Some(rel) = path.strip_prefix(prefix)
            && !rel.is_empty()
        {
            out.insert(rel.to_string());
        }
    }
    out.into_iter().take(MAX_CHANGED_FILES).collect()
}

/// Config pairs that disable every filter driver and hook command found in
/// `git config -z --get-regexp '^(filter|hook)\.'` output (`key\nvalue\0` records).
/// Returns `None` when a name is empty, contains `=` or is not valid UTF-8: the caller must
/// then refuse to use that repository (SEC-1).
pub fn neutralise_filters_checked(raw: &[u8]) -> Option<Vec<String>> {
    let mut filters = BTreeSet::new();
    let mut hooks = BTreeSet::new();
    for rec in raw.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        let rec = std::str::from_utf8(rec).ok()?;
        let key = rec.split('\n').next().unwrap_or("");
        let (target, rest) = if let Some(rest) = key.strip_prefix("filter.") {
            (&mut filters, rest)
        } else if let Some(rest) = key.strip_prefix("hook.") {
            (&mut hooks, rest)
        } else {
            continue;
        };
        let (name, _var) = rest.rsplit_once('.')?;
        if name.is_empty() || name.contains('=') {
            return None;
        }
        target.insert(name.to_string());
    }
    let mut out = Vec::new();
    for n in filters {
        out.push(format!("filter.{n}.clean="));
        out.push(format!("filter.{n}.smudge="));
        out.push(format!("filter.{n}.process="));
        out.push(format!("filter.{n}.required=false"));
    }
    for n in hooks {
        out.push(format!("hook.{n}.command=true"));
    }
    Some(out)
}

/// Validates `git config --get-regexp '^core\.(autocrlf|eol|safecrlf)$'` output into safe
/// `-c key=value` pairs. Anything unexpected is dropped (CODE-24).
pub fn sanitize_eol_config(raw: &[u8]) -> Vec<String> {
    let mut out = Vec::new();
    for line in String::from_utf8_lossy(raw).lines() {
        let mut it = line.trim().splitn(2, char::is_whitespace);
        let key = it.next().unwrap_or("").trim();
        let val = it.next().unwrap_or("").trim().to_ascii_lowercase();
        match key {
            "core.autocrlf" if matches!(val.as_str(), "true" | "false" | "input") => {
                out.push(format!("core.autocrlf={val}"));
            }
            "core.eol" if matches!(val.as_str(), "lf" | "crlf" | "native") => {
                out.push(format!("core.eol={val}"));
            }
            "core.safecrlf" if matches!(val.as_str(), "true" | "false" | "warn") => {
                out.push(format!("core.safecrlf={val}"));
            }
            _ => {}
        }
    }
    out
}

/// Backwards-compatible wrapper: an unreadable/malformed config yields no overrides.
pub fn neutralise_filters(raw: &[u8]) -> Vec<String> {
    neutralise_filters_checked(raw).unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------
// Repo resolution
// ---------------------------------------------------------------------------------------------

/// A resolved repository context: where git runs and with which gitdir.
#[derive(Debug, Clone)]
pub struct Repo {
    /// Tab root; git always runs with this as cwd (so `.` scopes to the tab folder).
    pub root: PathBuf,
    /// `Some` for a shadow repo (`--git-dir` + `--work-tree`).
    pub shadow_dir: Option<PathBuf>,
    pub trusted: Vec<String>,
    pub filter_config: Vec<String>,
    /// Only the user's line-ending settings (`core.autocrlf|eol|safecrlf`), passed through so
    /// restore keeps Windows/Unix line endings without reading executable config (CODE-24).
    pub eol_config: Vec<String>,
}

impl Repo {
    pub fn is_shadow(&self) -> bool {
        self.shadow_dir.is_some()
    }

    /// A `GitCmd` with the repo wiring applied.
    pub fn cmd(&self) -> GitCmd {
        let mut c = GitCmd::new(&self.root)
            .trust(&self.trusted)
            .config(&self.filter_config)
            .config(&self.eol_config);
        if let Some(d) = &self.shadow_dir {
            c = c.git_dir(d).work_tree(&self.root);
        }
        c
    }
}

/// Entry point for every git operation. Cheap to clone via `Arc`.
pub struct GitService {
    shadow_base: PathBuf,
    /// Serialises mutating operations per repo (index temp files, ref numbering).
    locks: dashmap::DashMap<String, std::sync::Arc<tokio::sync::Mutex<()>>>,
    pub(crate) max_file_bytes: u64,
    /// Cached user line-ending settings (CODE-24).
    user_eol: tokio::sync::OnceCell<Vec<String>>,
}

impl GitService {
    /// `shadow_base`: e.g. `$APPLOCALDATA/shadow-git`.
    pub fn new(shadow_base: impl Into<PathBuf>) -> Self {
        GitService {
            shadow_base: shadow_base.into(),
            locks: dashmap::DashMap::new(),
            max_file_bytes: crate::services::checkpoints::DEFAULT_MAX_FILE_BYTES,
            user_eol: tokio::sync::OnceCell::new(),
        }
    }

    /// Reads only `core.autocrlf`, `core.eol` and `core.safecrlf` from the user's own git config
    /// files (never executable settings/hooks/filters) and validates their values (CODE-24).
    async fn user_eol_config(&self) -> Vec<String> {
        self.user_eol
            .get_or_init(|| async {
                let home = if cfg!(windows) {
                    std::env::var_os("USERPROFILE")
                } else {
                    std::env::var_os("HOME")
                };
                let Some(home) = home.filter(|h| !h.is_empty()).map(PathBuf::from) else {
                    return Vec::new();
                };
                #[cfg(not(windows))]
                let extra = std::env::var_os("XDG_CONFIG_HOME")
                    .filter(|v| !v.is_empty())
                    .map(|xdg| PathBuf::from(xdg).join("git").join("config"));
                #[cfg(windows)]
                let extra: Option<PathBuf> = None;
                let mut files: Vec<PathBuf> = vec![home.join(".gitconfig")];
                if let Some(xdg) = extra {
                    files.insert(0, xdg);
                }
                let mut out: Vec<String> = Vec::new();
                for file in files {
                    if !file.is_file() {
                        continue;
                    }
                    let Ok(o) = GitCmd::new(&home)
                        .args([
                            "config",
                            "--file",
                            &file.to_string_lossy(),
                            "--no-includes",
                            "--get-regexp",
                            r"^core\.(autocrlf|eol|safecrlf)$",
                        ])
                        .run()
                        .await
                    else {
                        continue;
                    };
                    if !o.success() {
                        continue;
                    }
                    for pair in sanitize_eol_config(&o.stdout) {
                        let key = pair.split('=').next().unwrap_or("").to_string();
                        out.retain(|p| p.split('=').next() != Some(key.as_str()));
                        out.push(pair);
                    }
                }
                out
            })
            .await
            .clone()
    }

    pub fn shadow_dir_for(&self, root: &Path) -> PathBuf {
        self.shadow_base
            .join(shadow_key(&root.to_string_lossy()))
            .join("git")
    }

    pub(crate) fn lock_for(&self, root: &Path) -> std::sync::Arc<tokio::sync::Mutex<()>> {
        self.locks
            .entry(shadow_key(&root.to_string_lossy()))
            .or_default()
            .clone()
    }

    /// The real repository containing `root`, if any (`None` for a non-git folder).
    pub async fn detect_repo(&self, root: &Path) -> Result<Option<Repo>, AppError> {
        let mut trusted = vec![to_git_path(&root.to_string_lossy())];
        for _ in 0..2 {
            let out = GitCmd::new(root)
                .trust(&trusted)
                .args(["rev-parse", "--is-inside-work-tree"])
                .run()
                .await?;
            if out.success() {
                if out.stdout_str() != "true" {
                    return Ok(None);
                }
                let mut repo = Repo {
                    root: root.to_path_buf(),
                    shadow_dir: None,
                    trusted,
                    filter_config: Vec::new(),
                    eol_config: self.user_eol_config().await,
                };
                let Some(filter_config) = self.filter_overrides(&repo).await else {
                    // Unreadable/malformed filter or hook config: treat as a non-git folder.
                    return Ok(None);
                };
                repo.filter_config = filter_config;
                return Ok(Some(repo));
            }
            // A repo whose owner differs (shared drive, another account): trust exactly the
            // repo git names, once, only when it contains the folder the user opened.
            match parse_dubious_ownership(&out.stderr) {
                Some(p)
                    if to_git_path(&root.to_string_lossy()).starts_with(&to_git_path(&p))
                        && !trusted.contains(&p) =>
                {
                    trusted.push(p);
                }
                _ => return Ok(None),
            }
        }
        Ok(None)
    }

    async fn filter_overrides(&self, repo: &Repo) -> Option<Vec<String>> {
        match repo
            .cmd()
            .args(["config", "-z", "--get-regexp", r"^(filter|hook)\."])
            .run()
            .await
        {
            // Exit 1 = no filter.* or hook.* keys set.
            Ok(o) if o.code == Some(1) => Some(Vec::new()),
            Ok(o) if o.success() => neutralise_filters_checked(&o.stdout),
            // Any other failure means do not use this repository (SEC-1).
            _ => None,
        }
    }

    /// The shadow repo of `root` (without creating it).
    pub fn existing_shadow(&self, root: &Path) -> Option<Repo> {
        let dir = self.shadow_dir_for(root);
        dir.join("HEAD").exists().then(|| Repo {
            root: root.to_path_buf(),
            shadow_dir: Some(dir),
            trusted: Vec::new(),
            filter_config: Vec::new(),
            eol_config: Vec::new(),
        })
    }

    /// Creates the shadow repo of `root` if missing. The user's folder is not touched.
    pub async fn ensure_shadow(&self, root: &Path) -> Result<Repo, AppError> {
        if let Some(r) = self.existing_shadow(root) {
            return Ok(r);
        }
        let dir = self.shadow_dir_for(root);
        std::fs::create_dir_all(&dir)?;
        let repo = Repo {
            root: root.to_path_buf(),
            shadow_dir: Some(dir.clone()),
            trusted: Vec::new(),
            filter_config: Vec::new(),
            eol_config: self.user_eol_config().await,
        };
        repo.cmd().args(["init", "-q"]).run_ok().await?;
        // Heavy, regenerable trees never enter a shadow checkpoint (and are never restored).
        let info = dir.join("info");
        std::fs::create_dir_all(&info)?;
        std::fs::write(
            info.join("exclude"),
            "node_modules/\ntarget/\n.venv/\n__pycache__/\ndist/\nbuild/\n.next/\n.git/\n",
        )?;
        Ok(repo)
    }

    /// The repo to use for checkpoints: real repo, else the (lazily created) shadow repo.
    pub async fn repo_for_write(&self, root: &Path) -> Result<Repo, AppError> {
        match self.detect_repo(root).await? {
            Some(r) => Ok(r),
            None => self.ensure_shadow(root).await,
        }
    }

    /// The repo to read checkpoints from: real repo, else an existing shadow repo.
    pub async fn repo_for_read(&self, root: &Path) -> Result<Option<Repo>, AppError> {
        match self.detect_repo(root).await? {
            Some(r) => Ok(Some(r)),
            None => match self.existing_shadow(root) {
                Some(mut r) => {
                    r.eol_config = self.user_eol_config().await;
                    Ok(Some(r))
                }
                None => Ok(None),
            },
        }
    }

    /// `git_status`: `isRepo=false` (not an error) for non-git folders so the UI can show
    /// its empty state.
    pub async fn status(&self, root: &Path) -> Result<GitStatus, AppError> {
        let Some(repo) = self.detect_repo(root).await? else {
            return Ok(GitStatus {
                is_repo: false,
                branch: None,
                changed_files: Vec::new(),
            });
        };
        let branch = {
            let o = repo
                .cmd()
                .args(["symbolic-ref", "--short", "-q", "HEAD"])
                .run()
                .await?;
            o.success()
                .then(|| o.stdout_str())
                .filter(|s| !s.is_empty())
        };
        let prefix = {
            let o = repo
                .cmd()
                .args(["rev-parse", "--show-prefix"])
                .run_ok()
                .await?;
            o.stdout_str()
        };
        let st = repo
            .cmd()
            .args([
                "status",
                "--porcelain=v1",
                "-z",
                "--no-renames",
                "--untracked-files=all",
                "--ignore-submodules=all",
            ])
            .timeout(LONG_TIMEOUT)
            .run_ok()
            .await?;
        Ok(GitStatus {
            is_repo: true,
            branch,
            changed_files: parse_porcelain_z(&st.stdout, &prefix),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_paths_become_git_paths() {
        assert_eq!(to_git_path(r"\\?\C:\Users\me\proj"), "C:/Users/me/proj");
        assert_eq!(to_git_path(r"C:\a\b"), "C:/a/b");
        assert_eq!(to_git_path(r"\\?\UNC\srv\share\x"), "//srv/share/x");
        assert_eq!(to_git_path(r"\\srv\share"), "//srv/share");
        assert_eq!(to_git_path("/home/me"), "/home/me");
    }

    #[test]
    fn shadow_key_ignores_case_and_trailing_separator_on_windows_paths() {
        assert_eq!(shadow_key(r"C:\Proj\"), shadow_key(r"\\?\c:\proj"));
        assert_ne!(shadow_key("/home/a"), shadow_key("/home/A"));
        assert_eq!(shadow_key("/home/a/"), shadow_key("/home/a"));
        assert_eq!(shadow_key("/x").len(), 16);
    }

    #[test]
    fn ref_component_is_sanitised() {
        assert_eq!(sanitize_ref_component("tab-1_A"), "tab-1_A");
        assert_eq!(sanitize_ref_component("a/b..c d"), "a_b__c_d");
        assert_eq!(sanitize_ref_component(""), "_");
    }

    #[test]
    fn dubious_ownership_is_parsed() {
        let m = "fatal: detected dubious ownership in repository at 'D:/work/x'\nTo add an exception...";
        assert_eq!(parse_dubious_ownership(m).as_deref(), Some("D:/work/x"));
        assert_eq!(parse_dubious_ownership("fatal: other"), None);
    }

    #[test]
    fn porcelain_is_filtered_by_prefix() {
        let raw = b" M a.ts\0?? sub/b.ts\0A  sub/dir/c.ts\0";
        assert_eq!(
            parse_porcelain_z(raw, ""),
            vec!["a.ts", "sub/b.ts", "sub/dir/c.ts"]
        );
        assert_eq!(parse_porcelain_z(raw, "sub/"), vec!["b.ts", "dir/c.ts"]);
    }

    #[test]
    fn eol_config_accepts_only_line_ending_keys_and_safe_values() {
        let raw = b"core.autocrlf true\ncore.eol crlf\ncore.safecrlf warn\ncore.fsmonitor evil\ncore.autocrlf bogus\ncore.eol lf\n";
        assert_eq!(
            sanitize_eol_config(raw),
            vec![
                "core.autocrlf=true".to_string(),
                "core.eol=crlf".to_string(),
                "core.safecrlf=warn".to_string(),
                "core.eol=lf".to_string(),
            ]
        );
        assert!(sanitize_eol_config(b"core.hooksPath /tmp/x\nfilter.lfs.smudge x\n").is_empty());
    }

    #[test]
    fn filter_drivers_are_neutralised() {
        let raw =
            b"filter.evil.clean\nsh -c x\0filter.evil.smudge\nsh\0filter.lfs.required\ntrue\0";
        let c = neutralise_filters(raw);
        assert!(c.contains(&"filter.evil.clean=".to_string()));
        assert!(c.contains(&"filter.lfs.required=false".to_string()));
        assert_eq!(c.len(), 8);
    }

    #[test]
    fn hardened_config_has_the_fixed_prefix() {
        let c = GitCmd::hardened_config(&["/r".into()]);
        for k in [
            "core.fsmonitor=false",
            "commit.gpgsign=false",
            "diff.external=",
            "credential.helper=",
            "core.pager=cat",
            "safe.directory=/r",
        ] {
            assert!(c.contains(&k.to_string()), "{k}");
        }
        assert!(c.iter().any(|x| x.starts_with("core.hooksPath=")));
    }
}
