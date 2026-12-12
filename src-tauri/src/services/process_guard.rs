//! `ProcessGuard` (Task 0.3, C-18): every non-PTY child Karen spawns (Ollama, dev
//! servers, MCP servers, shell tool) goes through here so the whole process tree dies
//! with Karen.
//!
//! - Windows: `JobObject` + `CreationFlags(CREATE_NO_WINDOW)` + `KillOnDrop`
//!   (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`: the tree dies even if Karen crashes).
//! - Unix: `ProcessSession` (own session + process group, killed with `killpg`).
//! - Linux: additionally `PR_SET_PDEATHSIG` (`PropagateThreadDeath`) on the leader so it
//!   gets SIGTERM if Karen is SIGKILLed.
//!
//! Graceful shutdown: SIGTERM to the group, wait (default 2 s), then SIGKILL the group.
//! Windows has no console Ctrl-C for a `CREATE_NO_WINDOW` child, so shutdown there
//! terminates the job directly.
//!
//! Karen itself is never placed in a kill-on-close job, and the guard never touches a
//! process it did not spawn (an adopted Ollama daemon is never killed).
//!
//! Linux caveat: PDEATHSIG fires when the *spawning thread* exits. Call `spawn` from a
//! normal async task on the multi-thread runtime (worker threads live as long as the
//! runtime), never from `spawn_blocking` (blocking-pool threads retire after ~10 s idle).

use std::io;
use std::process::ExitStatus;
use std::time::Duration;

use process_wrap::tokio::{ChildWrapper, CommandWrap, KillOnDrop};
use tokio::process::{ChildStderr, ChildStdin, ChildStdout, Command};

use crate::error::AppError;

pub const DEFAULT_GRACE: Duration = Duration::from_secs(2);

/// `CREATE_NO_WINDOW` from `Win32::System::Threading` (value fixed by the Win32 ABI).
#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct ProcessGuard;

impl ProcessGuard {
    /// Spawn `cmd` inside a job (Windows) / new session (Unix).
    pub fn spawn(cmd: Command) -> Result<GuardedChild, AppError> {
        let program = cmd.as_std().get_program().to_string_lossy().into_owned();
        let mut wrap = CommandWrap::from(cmd);
        #[cfg(windows)]
        {
            use process_wrap::tokio::{CreationFlags, JobObject};
            wrap.wrap(CreationFlags(CREATE_NO_WINDOW));
            wrap.wrap(JobObject);
        }
        #[cfg(unix)]
        {
            use process_wrap::tokio::ProcessSession;
            wrap.wrap(ProcessSession);
        }
        #[cfg(target_os = "linux")]
        {
            use process_wrap::tokio::PropagateThreadDeath;
            wrap.wrap(PropagateThreadDeath::default());
        }
        wrap.wrap(KillOnDrop);
        let child = wrap
            .spawn()
            .map_err(|e| AppError::Io(format!("failed to start {program}: {e}")))?;
        let pid = child.id();
        tracing::debug!(program = %program, pid = ?pid, "spawned guarded child");
        Ok(GuardedChild {
            child: Some(child),
            pid,
            program,
            exited: None,
        })
    }
}

/// A guarded child. Dropping it kills the whole tree (group / job).
pub struct GuardedChild {
    child: Option<Box<dyn ChildWrapper>>,
    pid: Option<u32>,
    program: String,
    exited: Option<ExitStatus>,
}

impl std::fmt::Debug for GuardedChild {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GuardedChild")
            .field("program", &self.program)
            .field("pid", &self.pid)
            .field("exited", &self.exited)
            .finish()
    }
}

impl GuardedChild {
    /// OS pid of the leader (also the process-group / session id on Unix).
    pub fn id(&self) -> Option<u32> {
        self.pid
    }

    pub fn program(&self) -> &str {
        &self.program
    }

    pub fn take_stdin(&mut self) -> Option<ChildStdin> {
        self.child.as_mut().and_then(|c| c.stdin().take())
    }

    pub fn take_stdout(&mut self) -> Option<ChildStdout> {
        self.child.as_mut().and_then(|c| c.stdout().take())
    }

    pub fn take_stderr(&mut self) -> Option<ChildStderr> {
        self.child.as_mut().and_then(|c| c.stderr().take())
    }

    /// Non-blocking: `Some(status)` once the leader exited.
    pub fn try_wait(&mut self) -> io::Result<Option<ExitStatus>> {
        if self.exited.is_some() {
            return Ok(self.exited);
        }
        let Some(child) = self.child.as_mut() else {
            return Ok(None);
        };
        let st = child.try_wait()?;
        if st.is_some() {
            self.exited = st;
        }
        Ok(st)
    }

    pub async fn wait(&mut self) -> io::Result<ExitStatus> {
        if let Some(st) = self.exited {
            return Ok(st);
        }
        let child = self
            .child
            .as_mut()
            .ok_or_else(|| io::Error::other("child already released"))?;
        let st = child.wait().await?;
        self.exited = Some(st);
        Ok(st)
    }

    /// Graceful stop: SIGTERM the group (Unix), wait up to `grace`, then kill the
    /// group / job. Always ends with a kill so stragglers in the group die too.
    pub async fn shutdown(mut self, grace: Duration) -> io::Result<Option<ExitStatus>> {
        #[cfg(unix)]
        if self.exited.is_none() {
            if let Some(child) = self.child.as_ref() {
                let _ = child.signal(libc::SIGTERM);
            }
            if let Ok(res) = tokio::time::timeout(grace, self.wait()).await {
                let _ = res?;
            }
        }
        #[cfg(not(unix))]
        let _ = grace;
        self.kill_tree();
        if self.exited.is_none() {
            if let Ok(Ok(st)) = tokio::time::timeout(Duration::from_secs(5), self.wait()).await {
                self.exited = Some(st);
            }
        }
        Ok(self.exited)
    }

    /// Immediate kill of the whole tree (SIGKILL to the group / terminate the job).
    pub fn kill_tree(&mut self) {
        if let Some(child) = self.child.as_mut() {
            if let Err(e) = child.start_kill() {
                // ESRCH: the group is already gone.
                tracing::trace!(program = %self.program, error = %e, "kill_tree");
            }
        }
    }
}

impl Drop for GuardedChild {
    fn drop(&mut self) {
        // Kill the group even if the leader already exited: background grandchildren
        // may still be alive in it. On Windows dropping the job handle (KillOnDrop)
        // terminates every process in the job.
        self.kill_tree();
        if let Some(mut child) = self.child.take() {
            // Reap the leader if it is already dead; tokio's orphan reaper handles the rest.
            let _ = child.try_wait();
        }
    }
}
