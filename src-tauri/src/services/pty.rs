//! PTY manager (Task 4.1): one pseudo-terminal per project tab, alive until tab close,
//! restart or app exit (roadmap §5.6).
//!
//! - Output is read on a dedicated thread (raw bytes, never lossily decoded), batched by a
//!   second thread (`BATCH_INTERVAL` or `BATCH_BYTES`, whichever comes first) and handed to
//!   a [`TermSink`].
//! - Exit is detected by a third thread blocked in `child.wait()`; it flushes the batcher,
//!   then emits [`TermEvent::Exited`] and drops master + writer (never from the reader thread).
//! - Unix: the shell is a session leader (`setsid` by `portable-pty`); `kill` signals the
//!   process group and the foreground group, then escalates to SIGKILL.
//! - Windows (ConPTY, untested in CI here): the child is terminated with `taskkill /T /F`
//!   so the tree dies; closing the pseudo console also ends attached processes.
//! - The environment is scrubbed: only an allow-list of variables reaches the shell.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, LazyLock, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use dashmap::DashMap;
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;

use crate::error::AppError;

pub const BATCH_INTERVAL: Duration = Duration::from_millis(8);
pub const BATCH_BYTES: usize = 16 * 1024;
const MAX_WRITE: usize = 1024 * 1024;
const MAX_DIM: u16 = 1000;

/// Events delivered to the webview. `Data` is sent as a raw binary IPC message
/// (`ArrayBuffer`), `Exited` as JSON; see `commands::terminal`.
#[derive(Serialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TermEvent {
    Data(Vec<u8>),
    Exited { code: Option<i32> },
}

pub type TermSink = Arc<dyn Fn(TermEvent) + Send + Sync>;

struct Session {
    id: u64,
    pid: Option<u32>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    killer: Mutex<Box<dyn portable_pty::ChildKiller + Send + Sync>>,
    exited: AtomicBool,
}

pub struct PtyManager {
    sessions: DashMap<String, Arc<Session>>,
    next_id: std::sync::atomic::AtomicU64,
}

static GLOBAL: LazyLock<PtyManager> = LazyLock::new(PtyManager::new);

/// The process-wide manager (commands, `close_tab` and the exit hook share it).
pub fn global() -> &'static PtyManager {
    &GLOBAL
}

/// Variables the shell may inherit. Everything else (tokens, API keys, ...) is dropped.
const ENV_ALLOW: &[&str] = &[
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "SHELL",
    "TMPDIR",
    "TZ",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XDG_RUNTIME_DIR",
    "SystemRoot",
    "SYSTEMROOT",
    "windir",
    "COMSPEC",
    "PATHEXT",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
    "HOMEDRIVE",
    "HOMEPATH",
    "USERNAME",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramData",
    "ProgramW6432",
    "COMPUTERNAME",
    "OS",
    "PROCESSOR_ARCHITECTURE",
    "SystemDrive",
];

/// Shell to launch: `override_shell`, else pwsh/powershell/cmd on Windows, `$SHELL` or
/// `/bin/sh` elsewhere.
pub fn default_shell() -> (PathBuf, Vec<String>) {
    #[cfg(windows)]
    {
        for name in ["pwsh.exe", "powershell.exe"] {
            if let Some(p) = find_in_path(name) {
                return (p, vec!["-NoLogo".into()]);
            }
        }
        let comspec = std::env::var_os("COMSPEC")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("cmd.exe"));
        (comspec, vec![])
    }
    #[cfg(not(windows))]
    {
        let shell = std::env::var("SHELL")
            .ok()
            .filter(|s| !s.is_empty() && Path::new(s).is_absolute() && Path::new(s).exists())
            .unwrap_or_else(|| "/bin/sh".into());
        (PathBuf::from(shell), vec![])
    }
}

#[cfg(windows)]
fn find_in_path(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|d| d.join(name))
            .find(|p| p.is_file())
    })
}

fn clamp(v: u16, default: u16) -> u16 {
    if v == 0 { default } else { v.min(MAX_DIM) }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: clamp(rows, 24),
        cols: clamp(cols, 80),
        pixel_width: 0,
        pixel_height: 0,
    }
}

impl Default for PtyManager {
    fn default() -> Self {
        Self::new()
    }
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: DashMap::new(),
            next_id: std::sync::atomic::AtomicU64::new(1),
        }
    }

    /// Opens (or restarts) the PTY of `tab_id` in `cwd`. `shell` overrides the user shell
    /// (tests). An existing session of the tab is killed first.
    pub fn spawn(
        &self,
        tab_id: &str,
        cwd: &Path,
        cols: u16,
        rows: u16,
        shell: Option<(PathBuf, Vec<String>)>,
        sink: TermSink,
    ) -> Result<(), AppError> {
        self.kill(tab_id);
        let (program, args) = shell.unwrap_or_else(default_shell);
        let pair = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(|e| AppError::Io(format!("could not open a terminal: {e}")))?;
        let mut cmd = CommandBuilder::new(&program);
        cmd.args(&args);
        cmd.cwd(cwd);
        cmd.env_clear();
        for key in ENV_ALLOW {
            if let Some(v) = std::env::var_os(key) {
                cmd.env(key, v);
            }
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "slate");
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| AppError::Io(format!("failed to start {}: {e}", program.display())))?;
        // The slave must be closed in the parent or EOF never reaches the reader.
        drop(pair.slave);
        let pid = child.process_id();
        let killer = child.clone_killer();
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| AppError::Io(format!("terminal reader: {e}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| AppError::Io(format!("terminal writer: {e}")))?;

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let session = Arc::new(Session {
            id,
            pid,
            master: Mutex::new(Some(pair.master)),
            writer: Mutex::new(Some(writer)),
            killer: Mutex::new(killer),
            exited: AtomicBool::new(false),
        });
        self.sessions.insert(tab_id.to_string(), session.clone());

        // Reader -> batcher.
        let (tx, rx) = mpsc::channel::<Vec<u8>>();
        let (batch_done_tx, batch_done_rx) = mpsc::channel::<()>();
        thread::Builder::new()
            .name("pty-reader".into())
            .spawn(move || {
                let mut buf = [0u8; 8192];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            if tx.send(buf[..n].to_vec()).is_err() {
                                break;
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }
            })
            .map_err(|e| AppError::Io(e.to_string()))?;
        let batch_sink = sink.clone();
        thread::Builder::new()
            .name("pty-batcher".into())
            .spawn(move || {
                let mut pending: Vec<u8> = Vec::new();
                let mut deadline = Instant::now();
                loop {
                    let wait = if pending.is_empty() {
                        Duration::from_secs(3600)
                    } else {
                        deadline.saturating_duration_since(Instant::now())
                    };
                    match rx.recv_timeout(wait) {
                        Ok(chunk) => {
                            if pending.is_empty() {
                                deadline = Instant::now() + BATCH_INTERVAL;
                            }
                            pending.extend_from_slice(&chunk);
                            if pending.len() >= BATCH_BYTES {
                                batch_sink(TermEvent::Data(std::mem::take(&mut pending)));
                            }
                        }
                        Err(RecvTimeoutError::Timeout) => {
                            if !pending.is_empty() {
                                batch_sink(TermEvent::Data(std::mem::take(&mut pending)));
                            }
                        }
                        Err(RecvTimeoutError::Disconnected) => {
                            if !pending.is_empty() {
                                batch_sink(TermEvent::Data(std::mem::take(&mut pending)));
                            }
                            break;
                        }
                    }
                }
                let _ = batch_done_tx.send(());
            })
            .map_err(|e| AppError::Io(e.to_string()))?;

        // Waiter: exit status, then Exited (after the output drained), then drop master/writer.
        thread::Builder::new()
            .name("pty-waiter".into())
            .spawn(move || {
                let code = child.wait().ok().map(|s| s.exit_code() as i32);
                session.exited.store(true, Ordering::SeqCst);
                // A grandchild holding the tty can keep the reader open; do not wait forever.
                let _ = batch_done_rx.recv_timeout(Duration::from_millis(500));
                session
                    .writer
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .take();
                session
                    .master
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .take();
                sink(TermEvent::Exited { code });
            })
            .map_err(|e| AppError::Io(e.to_string()))?;
        Ok(())
    }

    pub fn write(&self, tab_id: &str, data: &[u8]) -> Result<(), AppError> {
        if data.len() > MAX_WRITE {
            return Err(AppError::Io("terminal input too large".into()));
        }
        let s = self.get(tab_id)?;
        let mut w = s.writer.lock().unwrap_or_else(|p| p.into_inner());
        let w = w
            .as_mut()
            .ok_or_else(|| AppError::Io("the terminal has exited".into()))?;
        w.write_all(data)
            .and_then(|_| w.flush())
            .map_err(|e| AppError::Io(format!("terminal write: {e}")))
    }

    pub fn resize(&self, tab_id: &str, cols: u16, rows: u16) -> Result<(), AppError> {
        let s = self.get(tab_id)?;
        let m = s.master.lock().unwrap_or_else(|p| p.into_inner());
        let m = m
            .as_ref()
            .ok_or_else(|| AppError::Io("the terminal has exited".into()))?;
        m.resize(size(cols, rows))
            .map_err(|e| AppError::Io(format!("terminal resize: {e}")))
    }

    /// Current (cols, rows) of a live session.
    pub fn get_size(&self, tab_id: &str) -> Option<(u16, u16)> {
        let s = self.sessions.get(tab_id)?.clone();
        let m = s.master.lock().unwrap_or_else(|p| p.into_inner());
        m.as_ref()?.get_size().ok().map(|z| (z.cols, z.rows))
    }

    pub fn pid(&self, tab_id: &str) -> Option<u32> {
        self.sessions.get(tab_id).and_then(|s| s.pid)
    }

    pub fn is_alive(&self, tab_id: &str) -> bool {
        self.sessions
            .get(tab_id)
            .is_some_and(|s| !s.exited.load(Ordering::SeqCst))
    }

    fn get(&self, tab_id: &str) -> Result<Arc<Session>, AppError> {
        self.sessions
            .get(tab_id)
            .map(|s| s.clone())
            .ok_or_else(|| AppError::Io("no terminal for this tab".into()))
    }

    /// Kills the tab's shell and its process tree and forgets the session. Idempotent.
    pub fn kill(&self, tab_id: &str) {
        if let Some((_, s)) = self.sessions.remove(tab_id) {
            kill_session(&s);
        }
    }

    /// App exit: no orphans.
    pub fn kill_all(&self) {
        let ids: Vec<String> = self.sessions.iter().map(|e| e.key().clone()).collect();
        for id in ids {
            self.kill(&id);
        }
    }
}

fn kill_session(s: &Session) {
    #[cfg(unix)]
    if let Some(pid) = s.pid {
        let pid = pid as i32;
        // Foreground group first (interactive shells put jobs in their own groups).
        let fg = s
            .master
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .as_ref()
            .and_then(|m| m.process_group_leader());
        unsafe {
            if let Some(fg) = fg.filter(|g| *g > 1) {
                libc::killpg(fg, libc::SIGHUP);
                libc::killpg(fg, libc::SIGKILL);
            }
            libc::killpg(pid, libc::SIGHUP);
            libc::killpg(pid, libc::SIGKILL);
            // Jobs the shell put in their own process groups still share its session.
            for member in session_members(pid) {
                libc::kill(member, libc::SIGKILL);
            }
        }
    }
    #[cfg(windows)]
    if let Some(pid) = s.pid {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x0800_0000)
            .status();
    }
    let _ = s.killer.lock().unwrap_or_else(|p| p.into_inner()).kill();
    // Closing the master hangs up anything still attached; the waiter reaps the child.
    s.writer.lock().unwrap_or_else(|p| p.into_inner()).take();
    s.master.lock().unwrap_or_else(|p| p.into_inner()).take();
    let _ = s.id;
}

/// `Data` travels as a raw binary body (an `ArrayBuffer` in the webview, no JSON number
/// array); `Exited` as JSON.
/// Channel payload wrapper: exports as `TermEvent` in the bindings but is delivered with
/// `Data` as a raw binary body (an `ArrayBuffer`, no JSON number array) and `Exited` as JSON.
pub struct TermWire(pub TermEvent);

impl specta::Type for TermWire {
    fn definition(types: &mut specta::Types) -> specta::datatype::DataType {
        <TermEvent as specta::Type>::definition(types)
    }
}

impl tauri::ipc::IpcResponse for TermWire {
    fn body(self) -> tauri::Result<tauri::ipc::InvokeResponseBody> {
        use tauri::ipc::InvokeResponseBody as B;
        match self.0 {
            TermEvent::Data(bytes) => Ok(B::Raw(bytes)),
            TermEvent::Exited { code } => Ok(B::Json(
                serde_json::json!({ "exited": { "code": code } }).to_string(),
            )),
        }
    }
}

/// Linux: every process whose session id is `sid` (the shell is the session leader).
/// Elsewhere: empty (the process-group kill and the hang-up on master close still apply).
#[cfg(unix)]
fn session_members(sid: i32) -> Vec<i32> {
    let Ok(dir) = std::fs::read_dir("/proc") else {
        return Vec::new();
    };
    dir.flatten()
        .filter_map(|e| e.file_name().to_str()?.parse::<i32>().ok())
        .filter(|pid| {
            std::fs::read_to_string(format!("/proc/{pid}/stat"))
                .ok()
                .and_then(|s| {
                    // Fields after the last ')': state ppid pgrp session ...
                    let rest = s.rsplit(')').next()?.split_whitespace().collect::<Vec<_>>();
                    rest.get(3)?.parse::<i32>().ok()
                })
                == Some(sid)
        })
        .collect()
}
