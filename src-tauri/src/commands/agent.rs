//! Agent commands (Tasks 3.1 / 3.2). `agent_run` starts a Rust-owned run and returns its run id
//! at once; everything else (stream frames, tool calls, approvals, file changes, the final
//! `Finished`) arrives on the channel as `AgentEvent`s. Mutating tools are not commands: they
//! exist only inside a run, behind the approval policy.

use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::error::AppError;
use crate::models::{AgentEvent, AgentRunRequest, AlwaysApproval, ApprovalDecision};
use crate::services::agent::run::{AgentDeps, run_agent};
use crate::services::git::GitService;
use crate::services::persistence::Persistence;
use crate::services::snapshots::SnapshotStore;
use crate::services::workspace::{Sandbox, WorkspaceStore};
use crate::state::AppState;

/// Home/system-assistant sandbox (no project folder): workspace tools stay gated off by
/// `workspace_root: None` and this fallback never grants outside-workspace access.
fn home_sandbox(home: std::path::PathBuf, persistence: &Persistence) -> Sandbox {
    Sandbox::new(
        home,
        false,
        vec![
            persistence.config_dir().to_path_buf(),
            persistence.data_dir().to_path_buf(),
        ],
    )
}

/// Starts an agent run for the tab and returns its `runId`. Frames follow on `channel` and the
/// last one is always `finished`. A tab can have one run at a time.
#[tauri::command]
pub async fn agent_run(
    app: AppHandle,
    state: State<'_, AppState>,
    store: State<'_, Arc<WorkspaceStore>>,
    snaps: State<'_, Arc<SnapshotStore>>,
    request: AgentRunRequest,
    channel: Channel<AgentEvent>,
) -> Result<String, AppError> {
    // Only a successfully resolved project folder enables workspace tools. A missing/unavailable
    // saved folder (or a root-less tab) falls back to home mode with `workspace_root: None`.
    let (workspace_root, sandbox) = match store.sandbox_for_tab(&request.tab_id) {
        Ok(sb) => (Some(sb.root().to_path_buf()), sb),
        Err(_) => {
            let home = std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .map(std::path::PathBuf::from)
                .filter(|p| p.is_dir())
                .unwrap_or_else(std::env::temp_dir);
            (None, home_sandbox(home, store.persistence()))
        }
    };
    let settings = store.settings();
    let snaps = snaps.inner().clone();
    let run_id = uuid::Uuid::new_v4().to_string();
    if state.is_active(&request.tab_id) {
        return Err(AppError::Busy(
            "another reply is still running in this tab".into(),
        ));
    }
    if !state.try_register_agent_run(&request.tab_id, &run_id) {
        return Err(AppError::Busy("this tab already has an agent run".into()));
    }
    state.cancel(&format!("compact:{}", request.tab_id));
    let token = state.begin(run_id.clone());
    let id = run_id.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let deps = AgentDeps {
            state: &state,
            sandbox,
            snaps,
            settings,
            run_id: id.clone(),
            cancel: token.clone(),
            git: app
                .try_state::<Arc<GitService>>()
                .map(|g| g.inner().clone()),
            workspace_root: workspace_root.clone(),
        };
        run_agent(&deps, request.clone(), &mut |ev| {
            channel.send(ev).map_err(AppError::from)
        })
        .await;
        state.finish(&id, &token);
        state.unregister_agent_run(&request.tab_id, &id);
        state.approvals.clear_run(&id);
    });
    Ok(run_id)
}

/// Resolves a pending approval shown to the user. `PermissionDenied` for an unknown call or a
/// call that belongs to another run.
#[tauri::command]
pub async fn agent_resolve_approval(
    state: State<'_, AppState>,
    run_id: String,
    call_id: String,
    decision: ApprovalDecision,
) -> Result<(), AppError> {
    state.approvals.resolve(&run_id, &call_id, decision)
}

/// Stops a run: the stream is cancelled, pending approvals are dropped, partial text is kept
/// and the channel ends with `finished{status:"stopped"}`. Idempotent. The tab's agent slot is
/// freed immediately so a follow-up message is not rejected as Busy while the old run unwinds.
#[tauri::command]
pub async fn agent_abort(state: State<'_, AppState>, run_id: String) -> Result<(), AppError> {
    state.abort_agent_run(&run_id);
    Ok(())
}

/// Lists the persistent "Always" permissions remembered across restarts (CODE-107).
#[tauri::command]
pub async fn list_always_approvals(
    state: State<'_, AppState>,
) -> Result<Vec<AlwaysApproval>, AppError> {
    Ok(state.approvals.list_always())
}

/// Removes one persistent "Always" permission; returns whether it existed (CODE-107).
#[tauri::command]
pub async fn remove_always_approval(
    state: State<'_, AppState>,
    tool: String,
    target: String,
) -> Result<bool, AppError> {
    Ok(state.approvals.remove_always(&tool, &target))
}

/// Removes every persistent "Always" permission; returns how many were removed (CODE-107).
#[tauri::command]
pub async fn clear_always_approvals(state: State<'_, AppState>) -> Result<u32, AppError> {
    Ok(state.approvals.clear_always() as u32)
}
