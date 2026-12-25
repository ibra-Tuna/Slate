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
    "ollama_version_check",
    "list_models",
    "show_model",
    "list_running_models",
    "unload_model",
    // 0.7 / 0.8 GPU + model registry
    "gpu_status",
    "default_model_root",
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
    "flush_done",
    "update_settings",
    "get_settings",
    "conversation_list",
    "conversation_load",
    "conversation_save",
    "conversation_delete",
    "open_workspace_tab",
    "relocate_workspace_tab",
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
    "prune_old_snapshots",
    "attachment_put",
    "attachment_url",
    "add_attachment",
    "remove_attachment",
    // 3.x agent + git
    "agent_run",
    "agent_resolve_approval",
    "agent_abort",
    "list_always_approvals",
    "remove_always_approval",
    "clear_always_approvals",
    "git_status",
    "create_checkpoint",
    "list_checkpoints",
    "restore_checkpoint",
    "checkpoint_usage",
    "delete_old_checkpoints",
    // 4.x terminal, servers, skills/MCP, voice
    "spawn_terminal",
    "write_terminal",
    "resize_terminal",
    "kill_terminal",
    "start_voice_session",
    "voice_interrupt",
    "stop_voice_session",
    "voice_list_input_devices",
    "voice_list_output_devices",
    "voice_list_voices",
    "voice_start",
    "voice_stop",
    "voice_cancel",
    "voice_speak",
    "voice_set_mode",
    "voice_set_gain",
    // 5.3 secrets
    "secret_set",
    "secret_status",
    "secret_delete",
    // 5.3 provider catalog
    "provider_models",
    "provider_catalog",
    "model_catalog",
    // v0.5.1 support commands
    "open_data_folder",
    "backup_data",
    "restore_backup",
    "check_for_update",
];
