//! Ollama daemon health and lifecycle (Task 0.3, C-31).
//!
//! `ensure_running`:
//! 1. ping `/api/version` → reachable: `Adopted` (or `Owned` if it is our child).
//! 2. unreachable + non-loopback base URL → `OllamaUnavailable`, never spawn.
//! 3. unreachable + loopback → spawn `ollama serve` through `ProcessGuard` with tuned
//!    env, poll 20 × 250 ms → `Owned`.
//! 4. the spawned process exits with "address already in use" (another daemon owns
//!    the port, e.g. still starting up) → re-ping → `Adopted`.
//!
//! An adopted daemon is never stopped or killed by Karen; `shutdown` only stops a
//! daemon Karen spawned itself.

use std::collections::VecDeque;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::AsyncReadExt;
use tokio::sync::Mutex;

use crate::error::AppError;
use crate::services::http_egress::{display_url, is_loopback};
use crate::services::ollama_meta::OllamaMeta;
use crate::services::process_guard::{DEFAULT_GRACE, GuardedChild, ProcessGuard};

/// Env Karen spawns Ollama with. Shown in diagnostics as the recommendation for an
/// adopted daemon. `OLLAMA_FLASH_ATTENTION` / `OLLAMA_KV_CACHE_TYPE=q8_0` are only
/// added if Task 0.7 shows a gain on Pascal.
pub const RECOMMENDED_ENV: &[(&str, &str)] = &[
    ("OLLAMA_NUM_PARALLEL", "1"),
    ("OLLAMA_MAX_LOADED_MODELS", "1"),
    ("OLLAMA_KEEP_ALIVE", "30m"),
];

const STDERR_TAIL_BYTES: usize = 8 * 1024;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Ownership {
    /// Karen spawned this daemon and stops it on exit.
    Owned,
    /// A pre-existing daemon; Karen never stops it.
    Adopted,
}

#[derive(Debug, Clone)]
pub struct DaemonConfig {
    /// `ollama` (resolved through PATH) unless the user configured a path.
    pub program: PathBuf,
    pub args: Vec<String>,
    /// Extra env applied after `RECOMMENDED_ENV` (Task 0.7 may add flash-attention).
    pub extra_env: Vec<(String, String)>,
    pub poll_attempts: u32,
    pub poll_interval: Duration,
    /// Timeout of a single health ping.
    pub ping_timeout: Duration,
    /// SIGTERM → SIGKILL grace on shutdown.
    pub shutdown_grace: Duration,
}

impl Default for DaemonConfig {
    fn default() -> Self {
        Self {
            program: PathBuf::from(if cfg!(windows) {
                "ollama.exe"
            } else {
                "ollama"
            }),
            args: vec!["serve".into()],
            extra_env: Vec::new(),
            poll_attempts: 20,
            poll_interval: Duration::from_millis(250),
            ping_timeout: Duration::from_secs(2),
            shutdown_grace: DEFAULT_GRACE,
        }
    }
}

#[derive(Debug)]
struct OwnedDaemon {
    child: GuardedChild,
    stderr_tail: Arc<StdMutex<VecDeque<u8>>>,
}

#[derive(Debug)]
pub struct OllamaDaemon {
    config: DaemonConfig,
    state: Mutex<DaemonState>,
}

#[derive(Debug, Default)]
struct DaemonState {
    owned: Option<OwnedDaemon>,
    last: Option<Ownership>,
}

impl OllamaDaemon {
    pub fn new(config: DaemonConfig) -> Self {
        Self {
            config,
            state: Mutex::new(DaemonState::default()),
        }
    }

    /// Last result of `ensure_running` (None before the first call).
    pub async fn ownership(&self) -> Option<Ownership> {
        self.state.lock().await.last
    }

    /// See module docs. Serialised: concurrent callers wait for the first one.
    pub async fn ensure_running(&self, meta: &OllamaMeta) -> Result<Ownership, AppError> {
        let mut state = self.state.lock().await;

        // Drop a child of ours that died since the last call.
        if let Some(owned) = state.owned.as_mut() {
            if !matches!(owned.child.try_wait(), Ok(None)) {
                tracing::warn!(
                    "owned Ollama daemon exited: {}",
                    tail_string(&owned.stderr_tail)
                );
                state.owned = None;
            }
        }

        if meta.ping(self.config.ping_timeout).await {
            let o = if state.owned.is_some() {
                Ownership::Owned
            } else {
                Ownership::Adopted
            };
            state.last = Some(o);
            return Ok(o);
        }

        let egress = meta.egress();
        let base = egress.ollama_base().clone();
        if !is_loopback(&base) {
            return Err(AppError::OllamaUnavailable(format!(
                "Ollama at {} is not reachable (remote daemons are never started by Karen)",
                display_url(&base)
            )));
        }

        if let Some(mut stale) = state.owned.take() {
            // Our child is alive but not answering: replace it.
            stale.child.kill_tree();
        }

        let host = ollama_host_env(&base);
        let mut cmd = tokio::process::Command::new(&self.config.program);
        cmd.args(&self.config.args)
            .env("OLLAMA_HOST", &host)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        for (k, v) in RECOMMENDED_ENV {
            cmd.env(k, v);
        }
        for (k, v) in &self.config.extra_env {
            cmd.env(k, v);
        }
        let mut child = ProcessGuard::spawn(cmd).map_err(|e| {
            AppError::OllamaUnavailable(format!(
                "Ollama is not running and could not be started: {}",
                e.message()
            ))
        })?;
        let stderr_tail = Arc::new(StdMutex::new(VecDeque::with_capacity(STDERR_TAIL_BYTES)));
        let drain = child
            .take_stderr()
            .map(|stderr| tokio::spawn(drain_stderr(stderr, stderr_tail.clone())));

        for _ in 0..self.config.poll_attempts {
            tokio::time::sleep(self.config.poll_interval).await;
            if let Ok(Some(status)) = child.try_wait() {
                // Let the drain task collect the last bytes the process wrote.
                if let Some(d) = drain {
                    let _ = tokio::time::timeout(Duration::from_millis(500), d).await;
                }
                let tail = tail_string(&stderr_tail);
                drop(child);
                if is_address_in_use(&tail) {
                    tracing::info!("ollama serve: address in use; adopting the existing daemon");
                    return self.adopt_after_conflict(&mut state, meta).await;
                }
                return Err(AppError::OllamaUnavailable(format!(
                    "ollama serve exited ({status}): {}",
                    last_lines(&tail, 5)
                )));
            }
            if meta.ping(self.config.ping_timeout).await {
                tracing::info!(pid = ?child.id(), host = %host, "started Ollama daemon (owned)");
                state.owned = Some(OwnedDaemon { child, stderr_tail });
                state.last = Some(Ownership::Owned);
                return Ok(Ownership::Owned);
            }
        }

        let tail = tail_string(&stderr_tail);
        // Not ready in time: do not leave a half-started daemon behind.
        let _ = child.shutdown(self.config.shutdown_grace).await;
        Err(AppError::OllamaUnavailable(format!(
            "Ollama did not become ready within {} ms{}",
            self.config.poll_interval.as_millis() * self.config.poll_attempts as u128,
            if tail.is_empty() {
                String::new()
            } else {
                format!(": {}", last_lines(&tail, 5))
            }
        )))
    }

    async fn adopt_after_conflict(
        &self,
        state: &mut DaemonState,
        meta: &OllamaMeta,
    ) -> Result<Ownership, AppError> {
        for _ in 0..self.config.poll_attempts {
            if meta.ping(self.config.ping_timeout).await {
                state.last = Some(Ownership::Adopted);
                return Ok(Ownership::Adopted);
            }
            tokio::time::sleep(self.config.poll_interval).await;
        }
        Err(AppError::OllamaUnavailable(
            "the Ollama port is in use by another process that does not answer as Ollama".into(),
        ))
    }

    /// Stop the daemon only if Karen owns it (graceful, then kill). No-op for an
    /// adopted daemon. Call from the app's exit handler.
    pub async fn shutdown(&self) {
        let owned = self.state.lock().await.owned.take();
        if let Some(owned) = owned {
            tracing::info!(pid = ?owned.child.id(), "stopping owned Ollama daemon");
            let _ = owned.child.shutdown(self.config.shutdown_grace).await;
        }
    }

    /// Diagnostics: recommended env for an adopted daemon, as `KEY=value` lines.
    pub fn recommended_env() -> Vec<String> {
        RECOMMENDED_ENV
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect()
    }
}

/// `OLLAMA_HOST` for the spawned daemon: always bind loopback, keep the URL's port.
pub fn ollama_host_env(base: &url::Url) -> String {
    let port = base.port_or_known_default().unwrap_or(11434);
    match base.host() {
        Some(url::Host::Ipv6(ip)) => format!("[{ip}]:{port}"),
        Some(url::Host::Ipv4(ip)) => format!("{ip}:{port}"),
        _ => format!("127.0.0.1:{port}"),
    }
}

/// Unix: "bind: address already in use". Windows (WSAEADDRINUSE): "Only one usage of
/// each socket address (protocol/network address/port) is normally permitted."
pub fn is_address_in_use(stderr: &str) -> bool {
    let s = stderr.to_ascii_lowercase();
    s.contains("address already in use") || s.contains("only one usage of each socket address")
}

async fn drain_stderr(mut stderr: tokio::process::ChildStderr, tail: Arc<StdMutex<VecDeque<u8>>>) {
    // Must be drained continuously or `ollama serve` blocks once the pipe fills.
    // Ollama log lines are kept in memory only (they may contain prompts at debug level).
    let mut buf = [0u8; 4096];
    loop {
        match stderr.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let mut t = tail.lock().unwrap_or_else(|p| p.into_inner());
                t.extend(&buf[..n]);
                let excess = t.len().saturating_sub(STDERR_TAIL_BYTES);
                t.drain(..excess);
            }
        }
    }
}

fn tail_string(tail: &StdMutex<VecDeque<u8>>) -> String {
    let t = tail.lock().unwrap_or_else(|p| p.into_inner());
    let (a, b) = t.as_slices();
    let mut v = Vec::with_capacity(t.len());
    v.extend_from_slice(a);
    v.extend_from_slice(b);
    String::from_utf8_lossy(&v).into_owned()
}

fn last_lines(s: &str, n: usize) -> String {
    let lines: Vec<&str> = s.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join(" | ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_env_binds_loopback() {
        let u = |s: &str| url::Url::parse(s).unwrap();
        assert_eq!(
            ollama_host_env(&u("http://localhost:11434/")),
            "127.0.0.1:11434"
        );
        assert_eq!(
            ollama_host_env(&u("http://127.0.0.1:5000/")),
            "127.0.0.1:5000"
        );
        assert_eq!(ollama_host_env(&u("http://[::1]:11434/")), "[::1]:11434");
        assert_eq!(ollama_host_env(&u("http://localhost/")), "127.0.0.1:80");
    }

    #[test]
    fn address_in_use_detection() {
        assert!(is_address_in_use(
            "Error: listen tcp 127.0.0.1:11434: bind: address already in use"
        ));
        assert!(is_address_in_use(
            "Error: listen tcp 127.0.0.1:11434: bind: Only one usage of each socket address (protocol/network address/port) is normally permitted."
        ));
        assert!(!is_address_in_use("Error: could not find CUDA"));
    }
}
