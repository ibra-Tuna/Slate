//! Tool-argument JSON repair (Task 3.2). Small models emit code fences, trailing commas, or a
//! JSON string wrapping the object. One repair pass is allowed per run; callers enforce that.

use serde_json::Value;

use crate::error::AppError;

fn strip_fences(s: &str) -> &str {
    let t = s.trim();
    let Some(rest) = t.strip_prefix("```") else {
        return t;
    };
    let rest = rest.split_once('\n').map_or(rest, |(_, r)| r);
    rest.trim_end().strip_suffix("```").unwrap_or(rest).trim()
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

fn as_object(v: Value) -> Option<Value> {
    match v {
        Value::Object(_) => Some(v),
        // A JSON string holding an object.
        Value::String(s) => serde_json::from_str::<Value>(&s)
            .ok()
            .filter(Value::is_object),
        _ => None,
    }
}

/// Whether `raw` parses as an object without any repair.
pub fn parses_clean(raw: &str) -> bool {
    matches!(serde_json::from_str::<Value>(raw), Ok(Value::Object(_)))
}

/// Parses tool arguments, repairing fences, trailing commas, surrounding prose and
/// string-wrapped objects. `Err(JsonRepairFailed)` when nothing yields an object.
pub fn repair_tool_json(raw: &str) -> Result<Value, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Value::Object(Default::default()));
    }
    let unfenced = strip_fences(trimmed);
    let mut candidates = vec![unfenced.to_string(), strip_trailing_commas(unfenced)];
    if let (Some(a), Some(b)) = (unfenced.find('{'), unfenced.rfind('}'))
        && a < b
    {
        candidates.push(strip_trailing_commas(&unfenced[a..=b]));
    }
    for c in candidates {
        if let Ok(v) = serde_json::from_str::<Value>(&c)
            && let Some(obj) = as_object(v)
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
    fn rejects_garbage() {
        assert!(matches!(
            repair_tool_json("path = a.ts"),
            Err(AppError::JsonRepairFailed(_))
        ));
        assert!(repair_tool_json("[1,2]").is_err());
    }

    #[test]
    fn repeated_calls() {
        let c = |n: &str| (n.to_string(), "{}".to_string());
        assert!(detect_repeated_call(&[c("a"), c("a"), c("a")]));
        assert!(!detect_repeated_call(&[c("a"), c("b"), c("a")]));
        assert!(!detect_repeated_call(&[c("a"), c("a")]));
    }
}
