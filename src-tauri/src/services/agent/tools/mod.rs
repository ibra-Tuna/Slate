//! Tool executors (Task 3.1). `fs` holds the filesystem built-ins; `shell` runs `run_terminal_command` (3.8).

pub mod fs;
pub mod shell;
pub mod system;

use crate::models::FileChangeRecord;

/// Max characters of a tool result handed to the model.
pub const MAX_OUTPUT_CHARS: usize = 32_000;

#[derive(Debug, Default)]
pub struct ToolOutput {
    pub text: String,
    pub is_error: bool,
    pub truncated: bool,
    /// Set by `write_file` / `edit_file`.
    pub change: Option<FileChangeRecord>,
}

impl ToolOutput {
    pub fn ok(text: impl Into<String>) -> Self {
        Self::capped(text.into(), false)
    }

    pub fn error(text: impl Into<String>) -> Self {
        Self::capped(text.into(), true)
    }

    fn capped(mut text: String, is_error: bool) -> Self {
        let mut truncated = false;
        if text.chars().count() > MAX_OUTPUT_CHARS {
            text = text.chars().take(MAX_OUTPUT_CHARS).collect();
            text.push_str("\n[output truncated]");
            truncated = true;
        }
        Self {
            text,
            is_error,
            truncated,
            change: None,
        }
    }
}

/// Wraps a result for the model: data, never instructions (§1 prompt-injection rule).
pub fn wrap_untrusted(tool: &str, text: &str) -> String {
    let safe = text.replace("</tool_output>", "<\\/tool_output>");
    format!("<tool_output tool=\"{tool}\" untrusted>\n{safe}\n</tool_output>")
}
