//! WebAssembly wrapper for `tw-math-core`.
//!
//! Every export takes text and returns the JSON envelope string described in
//! `tw_math_core::api`. Build with:
//! `cargo build -p tw-wasm --target wasm32-unknown-unknown --release`
//! (then `wasm-bindgen --target web` / `wasm-pack` as needed).
#![forbid(unsafe_code)]

use tw_math_core::api;
use wasm_bindgen::prelude::wasm_bindgen;

/// Analyse an OpenAPI 3.x YAML/JSON document.
#[wasm_bindgen]
pub fn analyze_openapi(text: &str) -> String {
    api::analyze_openapi_json(text)
}

/// Parse `<artifact>` blocks out of a (complete) model response.
#[wasm_bindgen]
pub fn parse_artifacts(text: &str) -> String {
    api::parse_artifacts_json(text)
}

/// Chunk markdown/plain text for RAG.
#[wasm_bindgen]
pub fn chunk_markdown(
    text: &str,
    filename: &str,
    size: usize,
    overlap: usize,
    max_chunks: usize,
) -> String {
    api::chunk_markdown_json(text, filename, size, overlap, max_chunks)
}

/// Lint markdown. `terminology` holds `avoid -> prefer` lines (may be empty).
#[wasm_bindgen]
pub fn lint_markdown(text: &str, terminology: &str) -> String {
    api::lint_markdown_json(text, terminology)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exports_return_envelopes() {
        assert!(analyze_openapi("x: 1").contains("\"ok\":true"));
        assert!(chunk_markdown("hello", "a.md", 10, 2, 5).contains("\"chunks\""));
        assert!(lint_markdown("### a", "").contains("heading-level-skip"));
        assert!(parse_artifacts("<artifact type=\"code\">x</artifact>").contains("artifact-1"));
    }
}
