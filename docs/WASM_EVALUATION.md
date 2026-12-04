# Should the web app use the Rust/WASM document tools?

**Recommendation: no, not now.** The app keeps its TypeScript reviewer, OpenAPI summary and artifact parser. The
Rust versions stay as the `tw` CLI, the reference implementation and the parity source. Nothing in `src/` imports
WASM, and this evaluation adds no endpoint, feature or dependency.

## Measurements (2026-12-04, Node 24, box CPU; reproduce with `scripts/bench-wasm.mjs`)

| Metric | WASM (`tw-wasm`, release, `opt-level = "s"`, LTO) | TypeScript already shipped |
| --- | --- | --- |
| Download size | 318,848 B raw / **130,104 B gzip** | 0 extra (already in the bundle) |
| Share of today's client JS (346,164 B raw / 114,648 B gzip) | **+113 % gzip** | — |
| Cold start (compile + instantiate) | 1.7–6.4 ms, then 2.0 ms first call | none |
| Memory | +2.3–3.3 MB RSS | negligible |
| Markdown review, 25.6 K chars | **1.69–2.03 ms** per call | **0.42–0.44 ms** per call |
| Artifact parse, 20 KB body | 0.36–0.39 ms | 0.052–0.057 ms |
| Findings on the same document | identical (13-case corpus, see below) | identical |

The WASM calls are 4–7× slower because every call copies the text into linear memory and serialises a JSON
envelope back. The pure Rust work is fast, but the boundary cost is larger than the work.

## What the Rust side gives the app anyway

* **Agreement test.** `crates/tw-math-core/tests/parity_linter.rs` runs the Rust reviewer over a fixed corpus
  covering all ten rules (headings, fences, empty links, terminology, API endpoints, release notes, CRLF,
  Tagalog/Unicode). `src/tests/linter-agreement.test.ts` checks that the TS reviewer gives the same findings: same
  rule, severity, line and message. Today both agree on all 13 cases. A rule change on either side now fails CI
  until the other side matches.
* **Hardening reference.** The Rust OpenAPI analyser has a 2 MiB input cap, a 20-alias YAML budget checked before
  parsing (alias-bomb defence), a 200,000-node cap and local-only `$ref` resolution. The TS side does not parse
  YAML at all. `summarizeOpenApiOperations` is a bounded line scanner (at most 8 operations reported) and never
  resolves `$ref`, so it has no alias-bomb or remote-fetch surface to protect. Session-only document privacy is
  unchanged: documents stay in the browser session and nothing new is sent anywhere.
* **Verification status.** The linter, OpenAPI analyser and scanner are *tested, not proved* (unit tests,
  proptests, this agreement test). Only the `tw-verified-core` kernels are formally verified.

## When to revisit

Ship WASM only if a feature needs something TS doesn't have, such as a full OpenAPI 3.x analysis with `$ref`
resolution in the browser, *and* it loads lazily, only when a user opens that tool, so the chat bundle doesn't grow.
Rerun `scripts/bench-wasm.mjs` first.
