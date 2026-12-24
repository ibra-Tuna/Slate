//! Approval policy (Task 3.1). `classify` is pure: settings + taint + sensitivity in, `Auto` or
//! `Ask` out. Rust is the only place this runs; the webview cannot lower it.

use crate::models::{AppSettings, ToolCategory};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Auto,
    Ask,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Classification {
    pub verdict: Verdict,
    /// Taint (not a setting) is the reason for `Ask`: auto-approve was on but untrusted tool
    /// output was seen this turn.
    pub tainted: bool,
}

pub struct PolicyInput<'a> {
    pub category: ToolCategory,
    pub settings: &'a AppSettings,
    /// `.env`, keys, ...: always `Ask`, even after "allow for session".
    pub sensitive: bool,
    /// Untrusted tool output has been appended during this run.
    pub tainted: bool,
    /// The target is one of the user's `@mentions` (explicit consent for that file).
    pub target_mentioned: bool,
    /// The user already chose "allow for session" for this tool in this tab.
    pub session_allowed: bool,
}

pub fn classify(i: &PolicyInput<'_>) -> Classification {
    let ask = |tainted| Classification {
        verdict: Verdict::Ask,
        tainted,
    };
    if i.sensitive {
        return ask(false);
    }
    let auto = match i.category {
        ToolCategory::Read => i.settings.auto_approve_reads,
        ToolCategory::Edit => i.settings.auto_approve_edits || i.session_allowed,
        ToolCategory::Shell => i.settings.auto_approve_shell || i.session_allowed,
        ToolCategory::Mcp => false,
        // OS actions are never auto-approved by a broad setting; only explicit session/always
        // memory (checked by the run loop) or a one-off approval lets them proceed.
        ToolCategory::System => i.session_allowed,
    };
    if !auto {
        return ask(false);
    }
    let taint_applies = match i.category {
        ToolCategory::Edit => !i.target_mentioned,
        ToolCategory::Shell => true,
        ToolCategory::System => true,
        _ => false,
    };
    if i.tainted && taint_applies {
        return ask(true);
    }
    Classification {
        verdict: Verdict::Auto,
        tainted: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(category: ToolCategory, s: &AppSettings) -> PolicyInput<'_> {
        PolicyInput {
            category,
            settings: s,
            sensitive: false,
            tainted: false,
            target_mentioned: false,
            session_allowed: false,
        }
    }

    #[test]
    fn reads_auto_but_sensitive_asks() {
        let s = AppSettings::default();
        assert_eq!(
            classify(&input(ToolCategory::Read, &s)).verdict,
            Verdict::Auto
        );
        let mut i = input(ToolCategory::Read, &s);
        i.sensitive = true;
        assert_eq!(classify(&i).verdict, Verdict::Ask);
    }

    #[test]
    fn edits_ask_by_default_and_session_allow_helps() {
        let s = AppSettings::default();
        assert_eq!(
            classify(&input(ToolCategory::Edit, &s)).verdict,
            Verdict::Ask
        );
        let mut i = input(ToolCategory::Edit, &s);
        i.session_allowed = true;
        assert_eq!(classify(&i).verdict, Verdict::Auto);
        i.sensitive = true;
        assert_eq!(classify(&i).verdict, Verdict::Ask);
    }

    #[test]
    fn taint_suspends_auto_edit_unless_mentioned_and_all_shell() {
        let s = AppSettings {
            auto_approve_edits: true,
            auto_approve_shell: true,
            ..AppSettings::default()
        };
        let mut i = input(ToolCategory::Edit, &s);
        assert_eq!(classify(&i).verdict, Verdict::Auto);
        i.tainted = true;
        let c = classify(&i);
        assert_eq!((c.verdict, c.tainted), (Verdict::Ask, true));
        i.target_mentioned = true;
        assert_eq!(classify(&i).verdict, Verdict::Auto);
        let mut sh = input(ToolCategory::Shell, &s);
        sh.tainted = true;
        sh.target_mentioned = true;
        assert_eq!(classify(&sh).verdict, Verdict::Ask);
    }

    #[test]
    fn mcp_always_asks() {
        let s = AppSettings {
            auto_approve_reads: true,
            auto_approve_edits: true,
            auto_approve_shell: true,
            ..AppSettings::default()
        };
        assert_eq!(
            classify(&input(ToolCategory::Mcp, &s)).verdict,
            Verdict::Ask
        );
    }
}
