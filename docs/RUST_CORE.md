# Rust core (`crates/`)

An additive Rust workspace next to the Astro/Svelte app. **Nothing in `src/` changed**; the web app does not
import any of this yet. The crates give Cy (1) a standalone `tw` CLI, (2) an optional WebAssembly build of the
same logic, and (3) a small, dependency-free kernel that is formally verified (see
[FORMAL_VERIFICATION.md](FORMAL_VERIFICATION.md)).

| Crate | What it is | Deps |
| --- | --- | --- |
| `tw-verified-core` | `no_std` kernels: Turnstile / CSRF / health-gate policy, fixed-window quota arithmetic, the `<artifact>` tag state machine and kind table, chunk-window arithmetic. This is the code that is proved. | none |
| `tw-math-core` | Parsers and analysers built on the kernel: OpenAPI analyser, markdown linter, RAG chunker, artifact stream parser, JSON envelopes. | `serde`, `serde_json` (`preserve_order`), `serde_yaml_ng`, `tw-verified-core` |
| `tw-cli` (`tw`) | Command-line front end. | `clap`, `tw-math-core` |
| `tw-wasm` | `wasm-bindgen` wrapper (text in, JSON string out). | `wasm-bindgen`, `tw-math-core` |

All crates use `#![forbid(unsafe_code)]` (also a workspace lint). CI greps for stray `unsafe`.

## Why only the math is in Rust

The UI (Svelte), the provider HTTP calls (Gemini/OpenAI/Anthropic proxying) and the Cloudflare Pages Functions
stay in TypeScript. They are I/O and framework glue, change weekly, and gain little from Rust. The parts that are
pure functions of their input (parsing, nesting, windows, quota counters, allow/deny tables) are where a Rust
core is easy to test exhaustively, proptest, and prove.

## The `tw` CLI

```bash
cargo run -p tw-cli -- openapi  spec.yaml              # analyse an OpenAPI 3.x document
cargo run -p tw-cli -- lint     README.md --terms terms.txt
cargo run -p tw-cli -- chunk    notes.md --size 1200 --overlap 150
cargo run -p tw-cli -- artifacts response.txt          # list <artifact> blocks
cat spec.yaml | cargo run -p tw-cli -- openapi -       # '-' reads stdin
```

* `--json` prints the stable JSON envelope (`{"ok": true, "data": ...}`) used by the WASM build.
* `--fail-on warning|error|never` (default `error`) sets which severity makes the exit code 1.
* Exit codes: `0` ok, `1` findings at or above `--fail-on`, `2` usage or I/O error.
* `--terms` takes one `avoid -> prefer` rule per line (same format as the app's terminology rules).

OpenAPI hardening: input is capped at 2 MiB, YAML aliases at 20 (alias-bomb defence, checked before parsing),
and `$ref` resolution is local-only (`#/...`); external refs are reported, never fetched.

## WebAssembly

```bash
rustup target add wasm32-unknown-unknown
cargo build -p tw-wasm --target wasm32-unknown-unknown --release
# bindings for the web app (optional, not wired in):
wasm-bindgen --target web --out-dir pkg target/wasm32-unknown-unknown/release/tw_wasm.wasm
```

Exports: `analyze_openapi(text)`, `parse_artifacts(text)`, `chunk_markdown(text, filename, size, overlap, max_chunks)`,
`lint_markdown(text, terminology)`. Each returns a JSON envelope string. CI runs the `cargo check` for this target.

## Behavioural notes

* The chunker is byte-based with UTF-8 boundary snapping. Its `next_start` uses a strict `>`; the TypeScript
  version stalls when `end - start == overlap`, the Rust one makes progress (proved and tested).
* The artifact kind table mirrors `artifact-types.ts` (`markdown`/`md` map to `markmap`; `archify` is a kind).
* A quota `window_ms` of 0 degenerates to "every request opens a fresh window" (found by Kani, kept as a
  documented edge; the app never uses 0).

## Tests

```bash
cargo test --workspace                                   # unit, fixtures, 11 proptests, CLI tests
cargo clippy --workspace --all-targets -- -D warnings
cargo check -p tw-wasm --target wasm32-unknown-unknown
```
