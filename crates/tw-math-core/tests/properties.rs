//! Property tests for the Rust core (proptest, deterministic seed per run set by proptest).

use proptest::prelude::*;
use tw_math_core::{artifact, linter, openapi, rag};

fn text_strategy() -> impl Strategy<Value = String> {
    proptest::collection::vec(
        prop_oneof![
            Just("a".to_string()),
            Just(" ".to_string()),
            Just("\n".to_string()),
            Just("\n\n".to_string()),
            Just("é".to_string()),
            Just("🎉".to_string()),
            Just("日本".to_string()),
            Just("word ".to_string()),
            Just("# H\n".to_string()),
            Just("```\n".to_string()),
            "[a-zA-Z0-9 ]{0,8}",
        ],
        0..60,
    )
    .prop_map(|v| v.concat())
}

fn artifact_soup() -> impl Strategy<Value = String> {
    proptest::collection::vec(
        prop_oneof![
            Just("<artifact type=\"code\">".to_string()),
            Just("<artifact type=\"mermaid\" title=\"T\">".to_string()),
            Just("<artifact type=\"svg\"/>".to_string()),
            Just("</artifact>".to_string()),
            Just("</artifact >".to_string()),
            Just("<artifact".to_string()),
            Just("<antArtifact type=\"html\">".to_string()),
            Just("<".to_string()),
            Just(">".to_string()),
            Just("</".to_string()),
            Just("é🎉".to_string()),
            Just("\n".to_string()),
            Just("```\n".to_string()),
            "[a-z ]{0,6}",
        ],
        0..40,
    )
    .prop_map(|v| v.concat())
}

fn split_points(s: &str, seeds: &[usize]) -> Vec<usize> {
    let mut pts: Vec<usize> = seeds
        .iter()
        .map(|x| {
            let mut i = if s.is_empty() { 0 } else { x % (s.len() + 1) };
            while i < s.len() && !s.is_char_boundary(i) {
                i += 1;
            }
            i
        })
        .collect();
    pts.sort_unstable();
    pts.dedup();
    pts
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 256, ..ProptestConfig::default() })]

    #[test]
    fn chunker_terminates_and_slices_match(text in text_strategy(), size in 1usize..48, ov in 0usize..48) {
        prop_assume!(ov < size);
        let r = rag::chunk_document(&text, "f.md", size, ov, 100_000).unwrap();
        prop_assert!(r.chunks.len() <= text.len() + 1);
        let mut last_start = None;
        for c in &r.chunks {
            prop_assert!(text.is_char_boundary(c.start_byte) && text.is_char_boundary(c.end_byte));
            prop_assert_eq!(&text[c.start_byte..c.end_byte], c.text.as_str());
            prop_assert!(c.start_byte < c.end_byte);
            if let Some(p) = last_start { prop_assert!(c.start_byte > p, "starts must strictly increase"); }
            last_start = Some(c.start_byte);
        }
    }

    #[test]
    fn chunker_covers_all_non_whitespace(text in text_strategy(), size in 1usize..48, ov in 0usize..48) {
        prop_assume!(ov < size);
        let r = rag::chunk_document(&text, "f.md", size, ov, 100_000).unwrap();
        prop_assert!(!r.truncated);
        let mut covered = vec![false; text.len()];
        for c in &r.chunks { covered[c.start_byte..c.end_byte].fill(true); }
        for (i, ch) in text.char_indices() {
            if !ch.is_whitespace() { prop_assert!(covered[i], "byte {} not covered", i); }
        }
    }

    #[test]
    fn chunker_never_panics_on_any_params(text in ".{0,200}", size in 0usize..100, ov in 0usize..100, mx in 0usize..20) {
        let _ = rag::chunk_document(&text, "x", size, ov, mx);
    }

    #[test]
    fn artifact_parse_is_split_invariant(src in artifact_soup(), seeds in proptest::collection::vec(any::<usize>(), 0..6)) {
        let whole = artifact::parse_all(&src);
        let pts = split_points(&src, &seeds);
        let mut p = artifact::ArtifactParser::new();
        let mut ev = Vec::new();
        let mut prev = 0;
        for pt in pts.iter().copied().chain(std::iter::once(src.len())) {
            ev.extend(p.feed(&src[prev..pt]));
            prev = pt;
        }
        ev.extend(p.finish());
        prop_assert_eq!(artifact::merge_text(ev), whole);
    }

    #[test]
    fn artifact_parser_preserves_all_text_when_no_artifacts(src in "[a-z<>/ \n]{0,60}") {
        prop_assume!(!src.contains("artifact"));
        let ev = artifact::parse_all(&src);
        let joined: String = ev.iter().map(|e| match e { artifact::Event::Text{text} => text.clone(), _ => String::new() }).collect();
        prop_assert_eq!(joined, src);
    }

    #[test]
    fn canonicalize_is_idempotent(s in ".{0,120}") {
        let c = artifact::canonicalize(&s);
        prop_assert_eq!(artifact::canonicalize(&c), c);
    }

    #[test]
    fn canonicalize_idempotent_on_fence_soup(s in "[`~a \n\r]{0,60}") {
        let c = artifact::canonicalize(&s);
        prop_assert_eq!(artifact::canonicalize(&c), c);
    }

    #[test]
    fn byte_feed_never_panics(bytes in proptest::collection::vec(any::<u8>(), 0..200), cut in any::<usize>()) {
        let cut = if bytes.is_empty() { 0 } else { cut % (bytes.len() + 1) };
        let mut p = artifact::ArtifactParser::new();
        let _ = p.feed_bytes(&bytes[..cut]);
        let _ = p.feed_bytes(&bytes[cut..]);
        let _ = p.finish();
    }

    #[test]
    fn linter_never_panics(s in ".{0,300}", t in ".{0,80}") {
        let rules = linter::parse_terminology_rules(&t).rules;
        let _ = linter::review_document(&s, &rules);
    }

    #[test]
    fn openapi_never_panics(s in ".{0,300}") {
        let _ = openapi::analyze(&s);
    }

    #[test]
    fn openapi_findings_are_deterministic(n in 0usize..6) {
        let doc: String = "openapi: 3.0.0\ninfo: {title: t, version: '1'}\npaths:\n".to_string()
            + &(0..n).map(|i| format!("  /p{i}/{{id}}:\n    get: {{operationId: o{i}}}\n")).collect::<String>();
        prop_assert_eq!(openapi::analyze(&doc).unwrap(), openapi::analyze(&doc).unwrap());
    }
}
