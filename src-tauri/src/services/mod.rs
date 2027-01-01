//! Backend services (roadmap §3.1). Commands stay thin; the logic lives here.
//!
//! Modules land with their tasks; declare each with `pub mod <name>;`:
//! - 0.3: `http_egress`, `ollama_meta`, `ollama_daemon`, `process_guard`
//! - 0.7 / 0.8: `gpu_broker`, `model_registry`
//! - 1.1: `persistence`, `migrations`, `logging`, `workspace` (Rust-owned tabs + settings)
//! - 1.2 / 1.3: `provider`, `request_builder`, `ollama_bridge`
//! - 2.x: `sandbox`, `file_watcher`, `grep`, `snapshots`
//! - 3.x: `agent/{mod, run, registry, policy, approvals, repair, prompt, tools/{fs, shell, mcp}}`, `git`
//! - 4.x: `pty_manager`, `dev_server`, `preview_server`, `proxy`, `mcp_host`, `skills`,
//!   `voice/{session, mel, stt_parakeet, tts_chatterbox, chunker, ort_env}`

pub mod agent;
pub mod attachments;
pub mod backup;
pub mod boot_warmup;
pub mod checkpoints;
pub mod compaction;
pub mod file_watcher;
pub mod git;
pub mod gpu;
pub mod grep;
pub mod http_egress;
pub mod logging;
pub mod migrations;
pub mod model_catalog;
pub mod model_manifest;
pub mod model_pull;
pub mod model_roles;
pub mod ollama_bridge;
pub mod ollama_daemon;
pub mod ollama_meta;
pub mod persistence;
pub mod placement;
pub mod process_guard;
pub mod provider;
pub mod provider_catalog;
pub mod pty;
pub mod request_builder;
pub mod secrets;
pub mod shell_policy;
pub mod snapshots;
pub mod update;
pub mod voice;
pub mod workspace;
