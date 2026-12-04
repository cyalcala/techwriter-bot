# Formal verification

Four independent layers, each used where it is strongest. Run everything with one command:

```bash
scripts/verify-formal.sh            # tests, extraction check, Lean, Kani, Verus, TLC
scripts/verify-formal.sh lean tlc   # a subset (layers: tests regen lean kani verus tlc)
```

The script exits non-zero if any layer fails and prints a PASS/FAIL table. The toolchain is box-local and not
installed in CI: `/workspace/vfh-toolchain` (override with `VFH_TOOLCHAIN`). CI only runs `cargo test`, clippy and
the wasm check (`.github/workflows/rust-core.yml`).

| Layer | Tool | Subject | What it gives | Where |
| --- | --- | --- | --- | --- |
| 1 | Charon → Aeneas → Lean 4 + Mathlib | the real `tw-verified-core` source | unbounded theorems about the code that ships | `proofs/tw-math-lean/` |
| 2 | Kani (CBMC) | the real `tw-verified-core` source | panic/overflow freedom and exact bounds, automatically, bounded loops | `crates/tw-verified-core/src/kani_proofs.rs` |
| 3 | Verus | a verified Rust mirror of the kernels | unbounded SMT proofs incl. the nested-artifact theorem | `proofs/tw-verus/` |
| 4 | TLA+ / TLC | the request gate and the stream state machine | exhaustive model check of the protocol-level invariants | `specs/tla/` |

## 1. Lean (Aeneas)

`scripts/lean-regen.sh --check` re-extracts `tw-verified-core` with Charon and Aeneas into a temp dir and fails
if the committed `TwVerifiedCore/{Types,Funs}.lean` differ (ignoring `Source:` line-number comments), so the
proofs are provably about the current Rust. After editing the kernel run `scripts/lean-regen.sh --write`.

Theorems (all sorry-free; `Axioms.lean` prints `#print axioms` for 23 of them, 22 use only `propext`,
`Classical.choice`, `Quot.sound`, one uses only `propext`, `Quot.sound`):

* **Turnstile**: no secret ⇒ allow; secret + no token ⇒ allow iff not required; token ⇒ allow iff verification
  succeeded (`turnstile_allow_implies_success`); total.
* **CSRF**: header-less state-changing request is rejected unless `Sec-Fetch-Site: same-origin`; mismatching
  `Origin`/`Referer` rejected; safe methods allowed header-less; total.
* **Health gate**: no secret ⇒ deep check denied; `health_allowed_iff`; token takes precedence over password.
* **Quota**: `sat_add`, `retry_after_secs`, `quota_step` specs; `quota_invariant_step` (count never exceeds limit);
  `quota_step_total` (no overflow, no panic).
* **Artifact machine**: `step_total`, `run_loop_spec` (loop total), `run_emits_at_most_one_per_event`; kind table:
  `kind_roundtrip`, `normalize_kind_idempotent`, `canonical_id_injective`, `kind_of_spelling_unknown`.
* **Chunker**: `window_count_spec`, `window_at_spec`, `chunk_windows_correct` (windows in bounds and non-empty;
  strictly increasing starts, no gaps, overlap exactly `overlap`; first start 0, last end `len`; every position
  covered), `next_start_spec` (strict progress), `choose_end_spec`.

Regeneration pitfalls: never run `aeneas` in place (use the script); `lake-manifest.json` and the `lakefile` point
at the Aeneas Lean backend by absolute path (`/workspace/vfh-toolchain/aeneas/backends/lean`, which pins Mathlib
v4.36.0) and `.lake/` (about 7 GB with Mathlib) is gitignored, so the Lean layer is box-local. `UScalar.ofNat` is
unusable for `Usize` (use `ofNatCore`).

## 2. Kani

`cargo kani -p tw-verified-core` (17 harnesses). Fully symbolic inputs for the policy tables, `sat_add`,
`quota_step` (count ≤ limit, retry ≥ 1, zero limit denies, unexpired window never extended), `window_count`
(full 64-bit width), `next_start`, `step`, the kind table. Bounded where CBMC is slow at 64-bit division or
multiplication (`window_at`, `retry_after_secs`: documented in the harness; the unbounded versions are Lean/Verus
theorems), and bounded loops for `chunk_windows`, `choose_end`, `run`, `nested_stream`, and a six-request quota
sequence that never admits more than `limit`.

## 3. Verus

`proofs/tw-verus/{chunker,policy_quota,artifact}.rs`, each checked with `verus --triggers-mode silent <file>`.
These are *mirrors*: same bodies as the crate, restated inside `verus!` with specifications. They are not
mechanically tied to the crate (Lean and Kani are), so edits to the kernel must be mirrored by hand.
Highlights: chunker closed form with overflow freedom and the headline coverage theorem on unbounded integers;
quota step with unbounded `u64` and the `Retry-After` ceiling; `nested_emits_once`: `k ≥ 1` properly nested
artifacts (`Open^k Close^k`) emit exactly one artifact, for every `k`.

## 4. TLA+ / TLC

* `RequestGate.tla`: CSRF → Turnstile → quota → provider, with a non-deterministic verifier (a good token may
  fail) and every configuration (secret on/off, token required or optional, health secrets) explored. Invariants
  `FailClosed`, `CsrfSafe`, `CsrfDominates`, `HealthGate`, `QuotaBounded`, `RateLimitSound`, `ServedHadRoom`.
  Bounds: limit 2, 3 requests, 3 clock steps; 393,304 distinct states.
* `ArtifactStream.tla`: any stream of up to 10 tag events. `TracksNesting` (an independent ghost nest counter
  equals the machine's depth), `EmitPairing`, `EmitOnlyAtZero`, `EmitBounded`, `NoLostArtifact`.

Mutation sanity checks (the specs do fail when a rule is broken): dropping the success requirement, the
header-less CSRF rule, an off-by-one quota, and an early-emit depth test each produced a TLC violation, and
mutating the Verus mirrors produced `postcondition not satisfied`.

## Known gaps

* Lean/Aeneas does not prove the adaptive `chunk_document` loop in `tw-math-core`; it proves its building blocks
  (`next_start`, `choose_end`) and the closed-form windows. The loop itself is covered by proptests.
* Parsers (OpenAPI, markdown linter, byte scanner) are tested, not proved.
* The Verus files are hand-synchronised mirrors.
* RAG heading lookup mirrors the TypeScript behaviour (a `# comment` inside a fenced block counts as a heading).
* TLC models are bounded; Kani harnesses are bounded where noted.
