//! `tw-math-core`: deterministic document math for techwriter-bot.
//!
//! * [`openapi`]: OpenAPI 3.x YAML/JSON analysis (hardened against alias bombs).
//! * [`linter`]: markdown documentation linter (port of `document-review.ts`).
//! * [`artifact`]: streaming UTF-8 `<artifact>` parser whose nesting logic is the
//!   Lean-proved state machine in `tw-verified-core`.
//! * [`rag`]: byte-offset RAG chunker whose window arithmetic is the Lean-proved
//!   kernel in `tw-verified-core`.
//! * [`api`]: stable JSON envelopes used by the CLI and the WASM wrapper.
//!
//! No I/O, no `unsafe`; every function is pure given its inputs.
#![forbid(unsafe_code)]

pub mod api;
pub mod artifact;
pub mod linter;
pub mod openapi;
pub mod rag;

pub use tw_verified_core as verified;
