//! Task 1.3: pure NDJSON parser tests (dual thinking transports, tool calls, done metrics,
//! byte-boundary independence).
use proptest::prelude::*;
use slate_lib::models::OllamaStreamChunk::{self, *};
use slate_lib::services::ollama_bridge::{LineSplitter, ParserState, parse_line};

const SAMPLE: &str = concat!(
    r#"{"message":{"thinking":"Let me "}}"#,
    "\n",
    r#"{"message":{"thinking":"think."}}"#,
    "\n",
    r#"{"message":{"content":"An"}}"#,
    "\n",
    r#"{"message":{"content":"swer é"}}"#,
    "\n",
    r#"{"message":{"tool_calls":[{"function":{"index":0,"name":"read_file","arguments":{"path":"a.ts"}}}]}}"#,
    "\n",
    r#"{"done":true,"prompt_eval_count":12,"prompt_eval_cached_count":5,"eval_count":9,"eval_duration":1000000000,"total_duration":1200000000}"#,
    "\n",
);

fn run_split(bytes: &[u8], cuts: &[usize]) -> Vec<OllamaStreamChunk> {
    let mut sp = LineSplitter::default();
    let mut st = ParserState::default();
    let mut out = Vec::new();
    let mut prev = 0;
    let mut points: Vec<usize> = cuts.iter().copied().filter(|c| *c <= bytes.len()).collect();
    points.sort_unstable();
    points.push(bytes.len());
    for p in points {
        for line in sp.push(&bytes[prev..p]).unwrap() {
            out.extend(parse_line(&line, &mut st));
        }
        prev = p;
    }
    if let Some(line) = sp.finish() {
        out.extend(parse_line(&line, &mut st));
    }
    out
}

/// Zeroes the random call id so sequences compare.
fn norm(chunks: Vec<OllamaStreamChunk>) -> Vec<OllamaStreamChunk> {
    chunks
        .into_iter()
        .map(|c| match c {
            ToolCallRequest {
                name,
                arguments_json,
                ..
            } => ToolCallRequest {
                call_id: String::new(),
                name,
                arguments_json,
            },
            other => other,
        })
        .collect()
}

#[test]
fn roadmap_sample_parses_as_specified() {
    let out = run_split(SAMPLE.as_bytes(), &[]);
    assert_eq!(out.len(), 6, "{out:?}");
    assert_eq!(out[0], ThinkingDelta("Let me ".into()));
    assert_eq!(out[1], ThinkingDelta("think.".into()));
    assert_eq!(out[2], TextDelta("An".into()));
    assert_eq!(out[3], TextDelta("swer é".into()));
    let ToolCallRequest {
        call_id,
        name,
        arguments_json,
    } = &out[4]
    else {
        panic!("{:?}", out[4])
    };
    assert_eq!(uuid_len(call_id), 36);
    assert_eq!(name, "read_file");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(arguments_json).unwrap(),
        serde_json::json!({"path":"a.ts"})
    );
    let Done(u) = &out[5] else { panic!() };
    assert_eq!(u.prompt_eval_count, 12);
    assert_eq!(u.prompt_eval_cached_count, Some(5));
    assert_eq!(u.eval_count, 9);
    assert_eq!(u.eval_duration_ns, 1_000_000_000);
    assert_eq!(u.total_duration_ns, 1_200_000_000);
    // Thinking arrived in its own field; inline tags in content must never appear as text.
    assert!(
        !out.iter()
            .any(|c| matches!(c, TextDelta(t) if t.contains("<think")))
    );
}

fn uuid_len(s: &str) -> usize {
    s.len()
}

#[test]
fn done_without_cached_count_is_none() {
    let mut st = ParserState::default();
    let out = parse_line(r#"{"done":true,"eval_count":3}"#, &mut st);
    let [Done(u)] = out.as_slice() else {
        panic!("{out:?}")
    };
    assert_eq!(u.prompt_eval_cached_count, None);
    assert_eq!(u.eval_count, 3);
    assert!(st.is_finished());
}

#[test]
fn every_byte_boundary_gives_identical_chunks() {
    let bytes = SAMPLE.as_bytes();
    let whole = norm(run_split(bytes, &[]));
    for i in 0..=bytes.len() {
        assert_eq!(norm(run_split(bytes, &[i])), whole, "split at {i}");
    }
}

#[test]
fn tag_split_across_lines_and_unclosed_think() {
    let mut st = ParserState::default();
    let mut out = Vec::new();
    for l in [
        r#"{"message":{"content":"<th"}}"#,
        r#"{"message":{"content":"ink>b</th"}}"#,
        r#"{"message":{"content":"ink>c  thinkingnever closed"}}"#,
        r#"{"done":true}"#,
    ] {
        out.extend(parse_line(l, &mut st));
    }
    let joined = |thinking: bool| -> String {
        out.iter()
            .filter_map(|c| match (c, thinking) {
                (ThinkingDelta(t), true) | (TextDelta(t), false) => Some(t.as_str()),
                _ => None,
            })
            .collect()
    };
    assert_eq!(joined(false), "c  thinkingnever closed");
    assert_eq!(joined(true), "b");
}

#[test]
fn think_tag_inside_an_answer_or_code_example_stays_text() {
    let mut st = ParserState::default();
    let mut out = Vec::new();
    for l in [
        r#"{"message":{"content":"To mention the  thinking tag in code:"}}"#,
        r#"{"message":{"content":"\n```\n thinkinginternal</think>\n```"}}"#,
        r#"{"done":true}"#,
    ] {
        out.extend(parse_line(l, &mut st));
    }
    assert!(
        !out.iter().any(|c| matches!(c, ThinkingDelta(_))),
        "no hidden thinking: {out:?}"
    );
    let text: String = out
        .iter()
        .filter_map(|c| match c {
            TextDelta(t) => Some(t.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(
        text,
        "To mention the  thinking tag in code:\n```\n thinkinginternal</think>\n```"
    );
}

#[test]
fn separate_thinking_field_ignores_inline_tags_in_content() {
    let mut st = ParserState::default();
    let mut out = Vec::new();
    for l in [
        r#"{"message":{"thinking":"hidden"}}"#,
        r#"{"message":{"content":"Use  thinking to hide reasoning."}}"#,
        r#"{"done":true}"#,
    ] {
        out.extend(parse_line(l, &mut st));
    }
    let text: String = out
        .iter()
        .filter_map(|c| match c {
            TextDelta(t) => Some(t.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(text, "Use  thinking to hide reasoning.");
    assert!(
        out.iter()
            .any(|c| matches!(c, ThinkingDelta(t) if t == "hidden"))
    );
}

#[test]
fn lone_angle_bracket_is_flushed_at_done() {
    let mut st = ParserState::default();
    let mut out = parse_line(r#"{"message":{"content":"1 <"}}"#, &mut st);
    out.extend(parse_line(r#"{"done":true}"#, &mut st));
    let text: String = out
        .iter()
        .filter_map(|c| {
            if let TextDelta(t) = c {
                Some(t.as_str())
            } else {
                None
            }
        })
        .collect();
    assert_eq!(text, "1 <");
}

#[test]
fn tool_call_with_same_index_is_deduplicated_and_string_args_kept() {
    let mut st = ParserState::default();
    let mut out = parse_line(
        r#"{"message":{"tool_calls":[{"function":{"index":0,"name":"a","arguments":{"x":1}}}]}}"#,
        &mut st,
    );
    out.extend(parse_line(
        r#"{"message":{"tool_calls":[{"function":{"index":0,"name":"a","arguments":{"x":2}}},{"function":{"name":"b","arguments":"{bad"}}]}}"#,
        &mut st,
    ));
    assert!(out.is_empty(), "tool calls wait for done");
    let out = parse_line(r#"{"done":true}"#, &mut st);
    let calls: Vec<_> = out
        .iter()
        .filter_map(|c| match c {
            ToolCallRequest {
                name,
                arguments_json,
                ..
            } => Some((name.as_str(), arguments_json.as_str())),
            _ => None,
        })
        .collect();
    assert_eq!(calls, vec![("a", r#"{"x":2}"#), ("b", "{bad")]);
}

#[test]
fn error_lines_map_to_typed_errors() {
    let mut st = ParserState::default();
    let out = parse_line(r#"{"error":"model 'x' not found"}"#, &mut st);
    let [Error(e)] = out.as_slice() else { panic!() };
    assert_eq!(e.kind, "ModelNotFound");
    let mut st = ParserState::default();
    let out = parse_line(r#"{"error":"llama runner crashed"}"#, &mut st);
    let [Error(e)] = out.as_slice() else { panic!() };
    assert_eq!(e.kind, "Http");
    let mut st = ParserState::default();
    let out = parse_line("not json", &mut st);
    assert!(matches!(out.as_slice(), [Error(_)]));
    assert!(st.is_finished());
}

#[test]
fn crlf_and_blank_lines_are_ignored() {
    let out = run_split(
        b"\r\n{\"message\":{\"content\":\"hi\"}}\r\n\n{\"done\":true}",
        &[],
    );
    assert_eq!(out[0], TextDelta("hi".into()));
    assert!(matches!(out[1], Done(_)));
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(200))]

    #[test]
    fn arbitrary_splits_never_change_output(cuts in proptest::collection::vec(0usize..400, 0..12)) {
        let bytes = SAMPLE.as_bytes();
        prop_assert_eq!(norm(run_split(bytes, &cuts)), norm(run_split(bytes, &[])));
    }

    #[test]
    fn content_text_round_trips_without_loss(
        pieces in proptest::collection::vec("[a-z <>/é\\n]{0,8}", 1..12),
        cuts in proptest::collection::vec(0usize..300, 0..8),
    ) {
        // Text + thinking never invent characters (well-formed tags are removed).
        let mut stream = String::new();
        for p in &pieces {
            stream.push_str(&serde_json::json!({"message":{"content":p}}).to_string());
            stream.push('\n');
        }
        stream.push_str("{\"done\":true}\n");
        let a = norm(run_split(stream.as_bytes(), &[]));
        let b = norm(run_split(stream.as_bytes(), &cuts));
        prop_assert_eq!(&a, &b);
        let all: String = pieces.concat();
        let kept: String = a.iter().filter_map(|c| match c {
            TextDelta(t) | ThinkingDelta(t) => Some(t.as_str()),
            _ => None,
        }).collect();
        prop_assert!(kept.chars().count() <= all.chars().count());    }
}
