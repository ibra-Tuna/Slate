//! `run_terminal_command` executor (Task 3.8).
//!
//! The child is spawned through `ProcessGuard` (job object on Windows, own session + process
//! group on Unix), so timeout and abort kill the whole tree. The environment is rebuilt from an
//! allowlist (no API keys or secrets reach the child), stdin is closed, stdout and stderr are
//! merged into one capped buffer (head + tail), and the exit code is reported.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

use super::ToolOutput;
use crate::services::process_guard::ProcessGuard;
use crate::services::shell_policy::parse_invocation;
use crate::services::workspace::{Intent, Sandbox};

pub const DEFAULT_TIMEOUT_SECS: u32 = 120;
pub const MAX_TIMEOUT_SECS: u32 = 600;
/// Bytes kept from the start / end of the merged output (32 000 total).
const HEAD: usize = 16_000;
const TAIL: usize = 16_000;

/// Variables that are passed to the child; everything else is dropped.
const ENV_ALLOW: &[&str] = &[
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "LANG",
    "LANGUAGE",
    "TERM",
    "TZ",
    "TMPDIR",
    "TMP",
    "TEMP",
    "SHELL",
    "NO_COLOR",
    "CI",
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "USERPROFILE",
    "USERNAME",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMW6432",
    "COMPUTERNAME",
    "OS",
    "PROCESSOR_ARCHITECTURE",
    "NUMBER_OF_PROCESSORS",
    "PSMODULEPATH",
];

fn looks_secret(name: &str) -> bool {
    let n = name.to_ascii_uppercase();
    [
        "KEY",
        "TOKEN",
        "SECRET",
        "PASSWORD",
        "PASSWD",
        "CREDENTIAL",
        "AUTH",
        "COOKIE",
        "SESSION",
    ]
    .iter()
    .any(|p| n.contains(p))
        || n.starts_with("AWS_")
        || n.starts_with("SLATE_")
}

/// The environment handed to the child: an allowlist of plain variables, never anything that
/// looks like a credential.
pub fn scrubbed_env() -> Vec<(OsString, OsString)> {
    std::env::vars_os()
        .filter(|(k, _)| {
            let name = k.to_string_lossy().to_string();
            let up = name.to_ascii_uppercase();
            (ENV_ALLOW.contains(&up.as_str()) || up.starts_with("LC_")) && !looks_secret(&name)
        })
        .collect()
}

/// Merged output with a head and a rolling tail.
#[derive(Default)]
struct Capped {
    head: Vec<u8>,
    tail: VecDeque<u8>,
    total: usize,
}

impl Capped {
    fn push(&mut self, buf: &[u8]) {
        self.total += buf.len();
        let room = HEAD.saturating_sub(self.head.len());
        let (h, rest) = buf.split_at(room.min(buf.len()));
        self.head.extend_from_slice(h);
        self.tail.extend(rest);
        while self.tail.len() > TAIL {
            self.tail.pop_front();
        }
    }

    fn render(&self) -> (String, bool) {
        let mut bytes = self.head.clone();
        let omitted = self.total - self.head.len() - self.tail.len();
        if omitted > 0 {
            bytes.extend_from_slice(
                format!("\n[output truncated: {omitted} bytes omitted]\n").as_bytes(),
            );
        }
        bytes.extend(self.tail.iter());
        (
            String::from_utf8_lossy(&bytes).replace('\0', ""),
            omitted > 0,
        )
    }
}

fn pump<R: AsyncRead + Unpin + Send + 'static>(
    mut r: R,
    out: Arc<Mutex<Capped>>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut buf = [0u8; 8192];
        loop {
            match r.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if let Ok(mut g) = out.lock() {
                        g.push(&buf[..n]);
                    }
                }
            }
        }
    })
}

fn timeout_of(args: &Value) -> Duration {
    let secs = ["timeout_secs", "timeout"]
        .iter()
        .find_map(|k| crate::services::agent::registry::arg_u32(args, k))
        .unwrap_or(DEFAULT_TIMEOUT_SECS)
        .clamp(1, MAX_TIMEOUT_SECS);
    Duration::from_secs(secs.into())
}

enum End {
    Exit(std::process::ExitStatus),
    Timeout,
    Cancelled,
}

/// Resolve the executable for a direct argv spawn. On Windows, look up PATH with the
/// executable extensions instead of wrapping the command in PowerShell (CODE-106).
#[cfg(windows)]
fn resolve_program(program: &str) -> PathBuf {
    let p = std::path::Path::new(program);
    if p.is_absolute() || p.components().count() > 1 {
        return p.to_path_buf();
    }
    let exts: &[&str] = if p.extension().is_some() {
        &[""]
    } else {
        &[".exe", ".cmd", ".bat"]
    };
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            for ext in exts {
                let candidate = dir.join(format!("{program}{ext}"));
                if candidate.is_file() {
                    return candidate;
                }
            }
        }
    }
    p.to_path_buf()
}

#[cfg(not(windows))]
fn resolve_program(program: &str) -> PathBuf {
    PathBuf::from(program)
}

/// Runs the command. Must be called from an async task (not `spawn_blocking`): the Linux
/// parent-death signal is tied to the spawning thread.
pub async fn run(sb: &Sandbox, args: &Value, cancel: &CancellationToken) -> ToolOutput {
    let inv = match parse_invocation(args) {
        Ok(i) => i,
        Err(e) => return ToolOutput::error(e),
    };
    let cwd = match sb.resolve(
        args.get("cwd").and_then(Value::as_str).unwrap_or(""),
        Intent::List,
    ) {
        Ok(r) => r.abs,
        Err(e) => return ToolOutput::error(format!("{}: {}", e.kind(), e.message())),
    };
    if !cwd.is_dir() {
        return ToolOutput::error(format!("cwd is not a directory: {}", cwd.display()));
    }
    let timeout = timeout_of(args);

    let mut cmd = Command::new(resolve_program(&inv.exec_argv[0]));
    cmd.args(&inv.exec_argv[1..])
        .current_dir(&cwd)
        .env_clear()
        .envs(scrubbed_env())
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    run_prepared(cmd, timeout, cancel).await
}

/// Run a shell command line through the platform shell (PowerShell/pwsh on Windows, `sh`-style on
/// Unix). Used only by the approval-gated `run_shell` tool.
pub async fn run_command_line(
    command: &str,
    cwd: &std::path::Path,
    timeout: Duration,
    cancel: &CancellationToken,
) -> ToolOutput {
    let program = select_shell_program();
    let mut cmd = Command::new(&program);
    cmd.args(command_line_args(&program, command));
    cmd.current_dir(cwd)
        .env_clear()
        .envs(scrubbed_env())
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    run_prepared(cmd, timeout, cancel).await
}

#[cfg(windows)]
pub(crate) fn select_shell_program() -> String {
    for name in ["pwsh.exe", "powershell.exe"] {
        for dir in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
            let p = dir.join(name);
            if p.is_file() {
                return p.to_string_lossy().into_owned();
            }
        }
    }
    if let Some(comspec) = std::env::var_os("COMSPEC").map(PathBuf::from)
        && comspec.is_file()
    {
        return comspec.to_string_lossy().into_owned();
    }
    if let Some(root) = std::env::var_os("SystemRoot") {
        let cmd = PathBuf::from(root).join("System32").join("cmd.exe");
        if cmd.is_file() {
            return cmd.to_string_lossy().into_owned();
        }
    }
    "cmd.exe".to_string()
}

#[cfg(windows)]
fn is_cmd_shell(program: &str) -> bool {
    let name = std::path::Path::new(program)
        .file_name()
        .map(|n| n.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    name == "cmd" || name == "cmd.exe"
}

/// Arguments used to run `command` through the selected shell program.
pub(crate) fn command_line_args(program: &str, command: &str) -> Vec<String> {
    #[cfg(windows)]
    {
        if is_cmd_shell(program) {
            vec![
                "/D".to_string(),
                "/S".to_string(),
                "/C".to_string(),
                command.to_string(),
            ]
        } else {
            vec![
                "-NoLogo".to_string(),
                "-NoProfile".to_string(),
                "-NonInteractive".to_string(),
                "-Command".to_string(),
                command.to_string(),
            ]
        }
    }
    #[cfg(not(windows))]
    {
        let _ = program;
        vec!["-c".to_string(), command.to_string()]
    }
}

#[cfg(not(windows))]
pub(crate) fn select_shell_program() -> String {
    std::env::var("SHELL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "/bin/sh".to_string())
}

async fn run_prepared(cmd: Command, timeout: Duration, cancel: &CancellationToken) -> ToolOutput {
    let mut child = match ProcessGuard::spawn(cmd) {
        Ok(c) => c,
        Err(e) => return ToolOutput::error(format!("{}: {}", e.kind(), e.message())),
    };
    let out = Arc::new(Mutex::new(Capped::default()));
    let mut readers = Vec::new();
    if let Some(o) = child.take_stdout() {
        readers.push(pump(o, out.clone()));
    }
    if let Some(e) = child.take_stderr() {
        readers.push(pump(e, out.clone()));
    }

    let end = tokio::select! {
        biased;
        _ = cancel.cancelled() => End::Cancelled,
        r = child.wait() => match r {
            Ok(st) => End::Exit(st),
            Err(_) => End::Cancelled,
        },
        _ = tokio::time::sleep(timeout) => End::Timeout,
    };
    if !matches!(end, End::Exit(_)) {
        child.kill_tree();
        let _ = tokio::time::timeout(Duration::from_secs(5), child.wait()).await;
    }
    // Pipes close once the group is gone; a background grandchild that kept them open must not
    // hang the call, and the guard's drop kills it.
    let drain = Duration::from_millis(if matches!(end, End::Exit(_)) {
        1000
    } else {
        2000
    });
    for r in readers {
        let _ = tokio::time::timeout(drain, r).await;
    }
    drop(child);

    let (body, truncated) = out.lock().map(|g| g.render()).unwrap_or_default();
    let (head, is_error) = match end {
        End::Exit(st) => match st.code() {
            Some(c) => (format!("exit code: {c}"), c != 0),
            None => ("terminated by a signal".to_string(), true),
        },
        End::Timeout => (
            format!(
                "timed out after {}s; the command and its child processes were killed",
                timeout.as_secs()
            ),
            true,
        ),
        End::Cancelled => (
            "cancelled; the command and its child processes were killed".into(),
            true,
        ),
    };
    let text = if body.is_empty() {
        head
    } else {
        format!("{head}\n{body}")
    };
    ToolOutput {
        text,
        is_error,
        truncated,
        change: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capped_output_drops_nuls() {
        let mut output = Capped::default();
        output.push(b"a\0b\0");
        assert_eq!(output.render(), ("ab".to_string(), false));
    }

    #[test]
    fn selects_shell_argv_for_powershell_and_cmd() {
        #[cfg(windows)]
        {
            assert_eq!(
                command_line_args(r"C:\Program Files\PowerShell\7\pwsh.exe", "echo hi"),
                [
                    "-NoLogo",
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "echo hi"
                ]
            );
            assert_eq!(
                command_line_args(r"C:\Windows\System32\cmd.exe", "echo hi"),
                ["/D", "/S", "/C", "echo hi"]
            );
        }
        #[cfg(not(windows))]
        assert_eq!(command_line_args("/bin/sh", "echo hi"), ["-c", "echo hi"]);
    }
}
