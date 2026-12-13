// The custom-command allowlist (roadmap §4.1). Shared by `build.rs` (via `include!`) and the
// crate (capability drift test). A command that is not listed here cannot be invoked from the
// webview even if it is registered. Mutating agent tools (write/edit/shell/MCP calls) are
// deliberately absent: they exist only inside Rust-owned agent runs (§1, C-07).
//
// Keep this file free of `use` items and inner attributes so `include!` works in build.rs.
pub const COMMANDS: &[&str] = &[
    // 0.3 Ollama metadata
    "health_check",
    "ollama_version",
    "list_models",
    "show_model",
    "list_running_models",
    "unload_model",
    // 0.7 / 0.8 GPU + model registry
    "gpu_status",
    "import_local_models",
    "verify_model_manifest",
    // 1.6 model management
    "pull_model",
    "cancel_pull",
    "delete_model",
    // 1.3 streaming chat
    "stream_chat",
    "abort_stream",
    // 1.1 persistence
    "load_workspace",
    "save_workspace",
    "update_settings",
    "get_settings",
    "conversation_list",
    "conversation_load",
    "conversation_save",
    "conversation_delete",
    "open_workspace_tab",
    "close_tab",
    "diagnostics_bundle",
    // 2.x files
    "read_directory",
    "watch_workspace",
    "unwatch_workspace",
    "read_file",
    "grep_search",
    "revert_file",
    "revert_hunk",
    "revert_session",
    "list_changes",
    "attachment_put",
    "attachment_url",
    "add_attachment",
    "remove_attachment",
    "preview_register",
    // 3.x agent + git
    "agent_run",
    "agent_resolve_approval",
    "agent_abort",
    "git_status",
    "create_checkpoint",
    "list_checkpoints",
    "restore_checkpoint",
    "create_worktree",
    // 4.x terminal, servers, skills/MCP, voice
    "spawn_terminal",
    "write_terminal",
    "resize_terminal",
    "kill_terminal",
    "start_dev_server",
    "stop_dev_server",
    "create_proxy_session",
    "stop_proxy_session",
    "list_skills",
    "toggle_skill",
    "list_mcp_servers",
    "upsert_mcp_server",
    "remove_mcp_server",
    "start_mcp_server",
    "stop_mcp_server",
    "approve_mcp_tools",
    "start_voice_session",
    "audio_chunk",
    "voice_interrupt",
    "stop_voice_session",
    // 5.3 secrets
    "secret_set",
    "secret_status",
    "secret_delete",
    // 5.3 provider catalog
    "provider_models",
];
