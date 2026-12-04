//! Stable JSON entry points shared by the CLI and the WASM wrapper.
//!
//! Every function takes text and returns a JSON string with the envelope
//! `{"ok":true,"data":...}` or `{"ok":false,"error":"..."}`. Nothing here panics
//! on user input.

use crate::{artifact, linter, openapi, rag};
use serde::Serialize;

#[derive(Serialize)]
#[serde(untagged)]
enum Envelope<T: Serialize> {
    Ok { ok: bool, data: T },
    Err { ok: bool, error: String },
}

fn ok<T: Serialize>(data: T) -> String {
    serialize(&Envelope::Ok { ok: true, data })
}

fn err(message: impl Into<String>) -> String {
    serialize(&Envelope::<()>::Err {
        ok: false,
        error: message.into(),
    })
}

fn serialize<T: Serialize>(v: &T) -> String {
    serde_json::to_string(v)
        .unwrap_or_else(|e| format!("{{\"ok\":false,\"error\":\"serialize: {e}\"}}"))
}

pub fn analyze_openapi_json(text: &str) -> String {
    match openapi::analyze(text) {
        Ok(report) => ok(report),
        Err(e) => err(e.to_string()),
    }
}

pub fn parse_artifacts_json(text: &str) -> String {
    ok(artifact::parse_all(text))
}

pub fn chunk_markdown_json(
    text: &str,
    filename: &str,
    size: usize,
    overlap: usize,
    max_chunks: usize,
) -> String {
    match rag::chunk_document(text, filename, size, overlap, max_chunks) {
        Ok(r) => ok(r),
        Err(e) => err(e.to_string()),
    }
}

#[derive(Serialize)]
struct LintData {
    findings: Vec<linter::Finding>,
    ignored_terminology_lines: usize,
}

pub fn lint_markdown_json(text: &str, terminology: &str) -> String {
    let parsed = linter::parse_terminology_rules(terminology);
    ok(LintData {
        findings: linter::review_document(text, &parsed.rules),
        ignored_terminology_lines: parsed.ignored_lines,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn parse(s: &str) -> Value {
        serde_json::from_str(s).unwrap()
    }

    #[test]
    fn envelopes_are_valid_json() {
        assert_eq!(parse(&analyze_openapi_json("{ nope"))["ok"], false);
        let v = parse(&analyze_openapi_json(
            "openapi: 3.0.0\ninfo: {title: t, version: '1'}\npaths: {}\n",
        ));
        assert_eq!(v["ok"], true);
        assert_eq!(v["data"]["title"], "t");
        assert_eq!(
            parse(&chunk_markdown_json("abc", "a", 0, 0, 5))["ok"],
            false
        );
        assert_eq!(
            parse(&chunk_markdown_json("abc", "a", 5, 1, 5))["data"]["chunks"][0]["text"],
            "abc"
        );
        assert_eq!(
            parse(&lint_markdown_json("### x\n", ""))["data"]["findings"][0]["rule"],
            "heading-level-skip"
        );
        let a = parse(&parse_artifacts_json(
            "<artifact type=\"code\">x</artifact>",
        ));
        assert_eq!(a["data"][0]["event"], "artifact");
        assert_eq!(a["data"][0]["artifact"]["kind"], "code");
    }
}
