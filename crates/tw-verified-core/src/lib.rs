//! Verified kernels for techwriter-bot.
//!
//! Everything here is pure, total, allocation-light Rust with no dependencies,
//! no I/O, no string handling and no unsafe code, so Charon -> Aeneas can
//! translate it to Lean 4 and Mathlib-backed proofs can be checked against the
//! code that actually ships (see `proofs/tw-math-lean`).
//!
//! Modules:
//! - [`policy`]: TW-SEC-01..04, security decisions (Turnstile, CSRF, health
//!   gate, fixed-window quota accounting).
//! - [`artifact`]: TW-MATH-01..03, the `<artifact>` tag state machine and the
//!   alias -> canonical kind table.
//! - [`chunker`]: TW-MATH-04, window arithmetic for the RAG chunker.
//!
//! Style rules that keep the crate extractable: `while` loops instead of
//! iterators, explicit guards instead of relying on panics, enums instead of
//! strings, and no `Debug`/`Display` impls in the library.
#![forbid(unsafe_code)]
#![no_std]
extern crate alloc;

pub mod artifact;
pub mod chunker;
pub mod policy;

#[cfg(kani)]
mod kani_proofs;
