//! Agent runtime (Phase 3). Task 1.2 freezes the prompt prefix (`prompt.rs`); `registry`,
//! `policy`, `approvals`, `tools` and `run` implement 3.1 / 3.2.

pub mod approvals;
pub mod env_context;
pub mod policy;
pub mod prompt;
pub mod registry;
pub mod repair;
pub mod router;
pub mod run;
pub mod tools;
