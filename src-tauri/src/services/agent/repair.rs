//! Tool-argument JSON repair (Task 3.2). Small models emit code fences, trailing commas,
//! multiline strings, or a JSON string wrapping the object. One repair pass is allowed per run;
//! callers enforce that. The same resilient parser powers the local router and directed
//! tool-caller JSON replies.

use serde_json::Value;

use crate::error::AppError;

/// Returns the contents of the first fenced code block when present, otherwise the trimmed
/// input (handles prose before/after a fence and ```json / ``` fences without a newline).
fn strip_fences(s: &str) -> &str {
    let t = s.trim();
    if let Some(open) = t.find("```") {
        let after = &t[open + 3..];
        let body = after.split_once('\n').map_or(after, |(first, rest)| {
            // ```json\n{...} vs ```{...} on the same line
            if first.trim().is_empty()
                || first
                    .trim()
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            {
                rest
            } else {
                after
            }
        });
        let body = body.trim_start_matches(['\r', '\n']);
        let end = body.rfind("```").unwrap_or(body.len());
        return body[..end].trim();
    }
    t
}

/// Removes `,` directly before `}` / `]` (outside strings).
fn strip_trailing_commas(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let (mut in_str, mut esc) = (false, false);
    for (i, &c) in chars.iter().enumerate() {
        if in_str {
            out.push(c);
            if esc {
                esc = false;
            } else if c == '\\' {
                esc = true;
            } else if c == '"' {
                in_str = false;
            }
            continue;
        }
        if c == '"' {
            in_str = true;
        } else if c == ',' {
            let next = chars[i + 1..].iter().find(|c| !c.is_whitespace());
            if matches!(next, Some('}') | Some(']')) {
                continue;
            }
        }
        out.push(c);
    }
    out
}

/// Escapes raw control characters inside JSON strings (literal newlines/tabs in model output),
/// leaving valid escapes and everything outside strings untouched.
fn escape_control_chars(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 16);
    let (mut in_str, mut esc) = (false, false);
    for c in s.chars() {
        if !in_str {
            if c == '"' {
                in_str = true;
            }
            out.push(c);
            continue;
        }
        if esc {
            esc = false;
            out.push(c);
            continue;
        }
        match c {
            '\\' => {
                esc = true;
                out.push(c);
            }
            '"' => {
                in_str = false;
                out.push(c);
            }
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

/// Every top-level balanced `{...}` object in `s`, ignoring braces inside strings. Used when
/// prose around the object contains extra braces (so the first pair is not necessarily JSON).
fn extract_balanced_objects(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = None;
    let mut depth = 0usize;
    let (mut in_str, mut esc) = (false, false);
    for (i, c) in s.char_indices() {
        if in_str {
            if esc {
                esc = false;
            } else if c == '\\' {
                esc = true;
            } else if c == '"' {
                in_str = false;
            }
            continue;
        }
        match c {
            '"' => in_str = true,
            '{' => {
                if depth == 0 {
                    start = Some(i);
                }
                depth += 1;
            }
            '}' if depth > 0 => {
                depth -= 1;
                if depth == 0
                    && let Some(st) = start.take()
                {
                    out.push(&s[st..=i]);
                }
            }
            _ => {}
        }
    }
    out
}

fn as_object(v: Value, depth: u8) -> Option<Value> {
    match v {
        Value::Object(_) => Some(v),
        // A JSON string holding an object (possibly escaped more than once).
        Value::String(s) if depth > 0 => serde_json::from_str::<Value>(&s)
            .ok()
            .and_then(|inner| as_object(inner, depth - 1)),
        _ => None,
    }
}

/// Whether `raw` parses as an object without any repair.
pub fn parses_clean(raw: &str) -> bool {
    matches!(serde_json::from_str::<Value>(raw), Ok(Value::Object(_)))
}

/// Parses tool arguments, repairing fences, trailing commas, literal control characters,
/// surrounding prose and string-wrapped objects. `Err(JsonRepairFailed)` when nothing yields an
/// object.
pub fn repair_tool_json(raw: &str) -> Result<Value, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Value::Object(Default::default()));
    }
    let unfenced = strip_fences(trimmed);
    let mut candidates: Vec<String> = Vec::new();
    let mut push = |c: String| {
        if !c.trim().is_empty() && !candidates.iter().any(|x| x == &c) {
            candidates.push(c);
        }
    };
    let bases = [
        trimmed.to_string(),
        unfenced.to_string(),
        escape_control_chars(trimmed),
        escape_control_chars(unfenced),
    ];
    for base in bases {
        let no_commas = strip_trailing_commas(&base);
        push(base.clone());
        push(no_commas.clone());
        for obj in extract_balanced_objects(&base) {
            push(obj.to_string());
            push(strip_trailing_commas(obj));
        }
        if let (Some(a), Some(b)) = (base.find('{'), base.rfind('}'))
            && a < b
        {
            let slice = &base[a..=b];
            push(slice.to_string());
            push(strip_trailing_commas(slice));
        }
    }
    for c in candidates {
        if let Ok(v) = serde_json::from_str::<Value>(&c)
            && let Some(obj) = as_object(v, 2)
        {
            return Ok(obj);
        }
    }
    Err(AppError::JsonRepairFailed(
        "the tool arguments are not valid JSON".into(),
    ))
}

/// Same call (name + arguments) three times in a row.
pub fn detect_repeated_call(history: &[(String, String)]) -> bool {
    const REPEATS: usize = 3;
    history.len() >= REPEATS
        && history[history.len() - REPEATS..]
            .windows(2)
            .all(|w| w[0] == w[1])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn repairs_common_damage() {
        for raw in [
            r#"{"path":"a.ts",}"#,
            "```json\n{\"path\":\"a.ts\"}\n```",
            r#""{\"path\":\"a.ts\"}""#,
            r#"Sure: {"path":"a.ts"} done"#,
        ] {
            assert_eq!(repair_tool_json(raw).unwrap()["path"], "a.ts", "{raw}");
        }
        assert_eq!(repair_tool_json(r#"{"c":"x,}",}"#).unwrap()["c"], "x,}");
    }

    #[test]
    fn repairs_prose_extra_braces_multiline_strings_and_nested_quotes() {
        // Extra braces in surrounding prose must not swallow the trailing text.
        assert_eq!(
            repair_tool_json(r#"Use {this}: {"path":"a.ts","start_line":2} thanks {x}"#).unwrap(),
            json!({"path":"a.ts","start_line":2})
        );
        // Literal newline/tab inside a string (common for write_file content).
        let raw = "{\"path\":\"a.ts\",\"content\":\"line1\nline2\tend\"}";
        assert_eq!(
            repair_tool_json(raw).unwrap(),
            json!({"path":"a.ts","content":"line1\nline2\tend"})
        );
        // Escaped twice and wrapped in a fence with prose.
        let doubled =
            serde_json::to_string(&serde_json::to_string(r#"{"path":"b.ts"}"#).unwrap()).unwrap();
        let fenced = format!("here ```json\n{doubled}\n``` ok");
        assert_eq!(repair_tool_json(&fenced).unwrap()["path"], "b.ts");
        // Fence without a language label.
        assert_eq!(
            repair_tool_json("```\n{\"path\":\"c.ts\",}\n```").unwrap()["path"],
            "c.ts"
        );
        // A valid object whose string content itself contains code fences must stay intact.
        let markdown = r#"{"path":"a.md","content":"```js\nconst x = 1;\n```"}"#;
        assert_eq!(
            repair_tool_json(markdown).unwrap(),
            json!({"path":"a.md","content":"```js\nconst x = 1;\n```"})
        );
        // Raw newlines inside content still repair when the same object also holds a fence.
        let raw_md = "{\"path\":\"a.md\",\"content\":\"```\\nline1\nline2\\n```\"}";
        assert_eq!(
            repair_tool_json(raw_md).unwrap()["content"],
            "```\nline1\nline2\n```"
        );
    }

    #[test]
    fn rejects_garbage() {
        assert!(matches!(
            repair_tool_json("path = a.ts"),
            Err(AppError::JsonRepairFailed(_))
        ));
        assert!(repair_tool_json("[1,2]").is_err());
        assert!(repair_tool_json(r#"{"path":"unterminated}"#).is_err());
    }

    #[test]
    fn repeated_calls() {
        let c = |n: &str| (n.to_string(), "{}".to_string());
        assert!(detect_repeated_call(&[c("a"), c("a"), c("a")]));
        assert!(!detect_repeated_call(&[c("a"), c("b"), c("a")]));
        assert!(!detect_repeated_call(&[c("a"), c("a")]));
    }
}
