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
        text.retain(|c| c != '\0');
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
    let safe = text
        .replace('\0', "")
        .replace("</tool_output>", "<\\/tool_output>");
    format!("<tool_output tool=\"{tool}\" untrusted>\n{safe}\n</tool_output>")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_output_drops_nuls_before_storage_and_model_wrapping() {
        assert_eq!(ToolOutput::ok("a\0b").text, "ab");
        assert!(!wrap_untrusted("test", "a\0b").contains('\0'));
    }
}
