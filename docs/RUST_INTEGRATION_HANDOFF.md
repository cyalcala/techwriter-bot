# Rust → TypeScript integration handoff

Resume point for wiring the proved kernels in `crates/tw-verified-core` into the live app. Read this first; do not
repeat finished slices.

## Method (same as VA Freelance Hub)

* The Rust kernel stays the reference. Each slice adds a **faithful TS port** under `src/lib/verified/`, plus a
  Rust integration test (`crates/tw-verified-core/tests/parity_*.rs`) that writes the kernel's outputs to
  `src/lib/verified/fixtures/*.json`. The Rust test fails if the fixture drifts; the vitest parity test fails if
  the TS port disagrees with any row. Regenerate: `TW_WRITE_PARITY=1 cargo test -p tw-verified-core --test parity_<x>`.
* Parity tests are integration tests, not library code, so Charon/Aeneas extraction, Kani and the Lean/Verus
  proofs are unaffected (`git diff main -- crates/*/src proofs specs` is empty unless a slice says otherwise).
* No WASM in the web bundle: the ports are a few dozen lines each; see slice 5 for the measured trade-off.
* Every merge to `main` deploys via `.github/workflows/deploy.yml`. A slice merges only when all gates pass and it
  is behaviour-preserving, default-off, or a strict, tested security/bug fix.

## Baseline (2026-12-04, main 29b1e7e)

| Gate | Result |
| --- | --- |
| `npm test` | 64 files, 480 passed |
| `npm run build` | pass |
| `cargo test --workspace` | 94 passed |
| clippy `-D warnings`, `cargo check -p tw-wasm --target wasm32-unknown-unknown` | pass |
| `scripts/verify-formal.sh` (tests, regen, Lean, Kani, Verus, TLC) | all PASS (Kani 167 s) |
| https://tw-bot.pages.dev/ , `/api/health` (anonymous) | 200, `{"status":"ok","deepChecks":"auth_required"}` |

## Slices

| # | Branch | Status | PR |
| --- | --- | --- | --- |
| 1 | `feat/wire-verified-security-policy` | see PR | — |
| 2 | `feat/wire-verified-quota` | pending | — |
| 3 | `feat/wire-verified-artifact-parser` | pending | — |
| 4 | `feat/wire-verified-rag-chunker` | pending | — |
| 5 | `feat/wire-rust-document-tools` | pending | — |
| 6 | `feat/math-provider-cascade` | pending | — |

### Slice 1: security policy (TW-SEC-01..03)

* `src/lib/verified/policy.ts`: port of `turnstile_decision`, `is_state_changing`, `csrf_allows`,
  `pick_health_secret`, `health_deep_allowed`, plus the string classifiers (method, `Sec-Fetch-Site`, Origin).
* `csrf.ts`, `turnstile.ts`, `health-auth.ts` now compute the inputs and delegate the decision to the port.
  Network code, timeouts, constant-time compare and exported signatures are unchanged.
* **Intentional fix:** methods outside GET/HEAD/OPTIONS/POST/PUT/PATCH/DELETE (TRACE, CONNECT, custom verbs) are
  state-changing, as in the kernel. Before, they were treated as safe and skipped the CSRF check.
* Parity: 480 exhaustive rows (24 Turnstile, 8 method, 432 CSRF, 4 + 12 health). Source-order test pins
  CSRF → Turnstile → search/provider in `chat.ts` and `embed.ts` (the order modelled in `specs/tla/RequestGate.tla`).
* Mutation check: 13/13 hand mutations of `policy.ts` killed.
* Gap: `summarize.ts` and `render-artifact.ts` have CSRF + quota but no Turnstile (the client has no widget). Not
  changed; the RequestGate model covers `/api/chat` only.

## Privacy and budget decisions

* OpenCode (development only) runs through `oc-tw` (`/workspace/twbot-work-notes/oc-tw`), a wrapper over the shared
  `oc-cascade` with a techwriter profile in `~/.config/opencode/profiles/`. Default for this repo: strict ZDR
  allowlist (models whose zero-retention is documented on opencode.ai/docs/zen). The shared VFH config is untouched.
* Models never receive `.env`, `.dev.vars`, secrets, customer documents, conversations or logs (also denied by the
  OpenCode permission rules). Only public repo source, tests and docs.
* No paid services, no new runtime dependencies.

## Next commands

```bash
cd /workspace/twbot-work && git checkout main && git pull
source /workspace/vfh-toolchain/env.sh
npx vitest run && npm run build && cargo test --workspace \
  && cargo clippy --workspace --all-targets -- -D warnings \
  && cargo check -p tw-wasm --target wasm32-unknown-unknown
bash scripts/verify-formal.sh          # only when crates/*/src, proofs/ or specs/ change
```
