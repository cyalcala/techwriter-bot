//! Fixture-driven tests and ports of the TypeScript `document-review` cases.

use tw_math_core::{artifact, linter, openapi, rag};

fn fixture(name: &str) -> String {
    std::fs::read_to_string(format!(
        "{}/tests/fixtures/{name}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
}

#[test]
fn petstore_is_clean() {
    let r = openapi::analyze(&fixture("petstore.yaml")).unwrap();
    assert!(r.findings.is_empty(), "{:?}", r.findings);
    assert_eq!(r.operations.len(), 3);
    assert_eq!(r.operations[0].operation_id.as_deref(), Some("listPets"));
}

#[test]
fn broken_fixture_reports_all_expected_rules() {
    let r = openapi::analyze(&fixture("broken.yaml")).unwrap();
    let rules: Vec<_> = r.findings.iter().map(|f| f.rule).collect();
    for want in [
        "missing-info-version",
        "broken-ref",
        "duplicate-operation-id",
        "path-template-conflict",
        "path-parameter-undeclared",
        "missing-responses",
    ] {
        assert!(rules.contains(&want), "missing {want}: {rules:?}");
    }
    assert!(r.error_count() >= 4);
}

#[test]
fn alias_bomb_fixture_is_rejected_fast() {
    let t = std::time::Instant::now();
    let e = openapi::analyze(&fixture("alias-bomb.yaml")).unwrap_err();
    assert!(
        matches!(e, openapi::ParseError::TooManyAliases { .. }),
        "{e}"
    );
    assert!(t.elapsed().as_secs() < 1);
}

#[test]
fn nested_artifact_fixture() {
    let ev = artifact::parse_all(&fixture("artifacts-nested.txt"));
    let arts: Vec<_> = ev
        .iter()
        .filter_map(|e| {
            if let artifact::Event::Artifact { artifact } = e {
                Some(artifact)
            } else {
                None
            }
        })
        .collect();
    assert_eq!(arts.len(), 3);
    assert_eq!(arts[0].kind, Some("mermaid"));
    assert_eq!(arts[1].placement, "side");
    assert!(arts[1].code.contains("<artifact type=\"svg\">"));
    assert!(!arts[2].complete);
    assert_eq!(arts[2].language.as_deref(), Some("rust"));
}

#[test]
fn tagalog_markdown_chunks_on_boundaries_and_lints() {
    let text = fixture("tagalog.md");
    let r = rag::chunk_document(&text, "tagalog.md", 120, 30, 100).unwrap();
    assert!(r.chunks.len() >= 3);
    for c in &r.chunks {
        assert_eq!(&text[c.start_byte..c.end_byte], c.text);
    }
    assert!(r
        .chunks
        .iter()
        .any(|c| c.heading.as_deref() == Some("Mga Hakbang")));
    let f = linter::review_document(&text, &[]);
    assert!(
        f.iter()
            .any(|x| x.rule == linter::Rule::DuplicateHeading && x.line == 12),
        "{f:?}"
    );
}

// --- ports of src/tests/document-review.test.ts behaviours -------------------

#[test]
fn ts_parity_heading_fence_and_links() {
    let f = linter::review_document(
        "# Title\n\n### Skipped\n\n[empty]()\n\n```js\nunclosed",
        &[],
    );
    let r: Vec<_> = f.iter().map(|x| x.rule).collect();
    assert!(r.contains(&linter::Rule::HeadingLevelSkip));
    assert!(r.contains(&linter::Rule::EmptyLink));
    assert!(r.contains(&linter::Rule::UnclosedCodeFence));
}

#[test]
fn ts_parity_terminology_rules_parse() {
    let p = linter::parse_terminology_rules(
        "utilize -> use\nwhitelist => allowlist\nfoo | bar\nnodelimiter\n a -> a ",
    );
    assert_eq!(p.rules.len(), 3);
    assert_eq!(p.ignored_lines, 2);
}

#[test]
fn ts_parity_endpoint_trailing_punctuation_is_trimmed() {
    let f = linter::review_document(
        "# A\n\nCall GET /v1/items/{id}.\n\nThen GET /v1/items/{id},\n",
        &[],
    );
    assert_eq!(
        f.iter()
            .filter(|x| x.rule == linter::Rule::ApiEndpointDuplicate)
            .count(),
        1
    );
}
