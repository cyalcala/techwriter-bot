import Lake
open Lake DSL

/-- Lean package for `crates/tw-verified-core`.

Mirrors the VFH setup: depend on the Aeneas Lean backend by path (it pins
Mathlib v4.36.0) instead of re-fetching Mathlib. Toolchain lives under
`/workspace/vfh-toolchain`; see `docs/FORMAL_VERIFICATION.md`.
-/
package «tw-math-lean» where

require aeneas from "/workspace/vfh-toolchain/aeneas/backends/lean"

@[default_target]
lean_lib «TwVerifiedCore»

@[default_target]
lean_lib «TwTheorems»

@[default_target]
lean_lib «TwArtifactTheorems»

@[default_target]
lean_lib «TwChunkerTheorems»
