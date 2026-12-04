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
| 1 | `feat/wire-verified-security-policy` | merged, deployed 2026-12-04 | [#4](https://github.com/cyalcala/techwriter-bot/pull/4) |
| 2 | `feat/wire-verified-quota` | merged, deployed 2026-12-04 | [#5](https://github.com/cyalcala/techwriter-bot/pull/5) |
| 3 | `feat/wire-verified-artifact-parser` | merged, deployed 2026-12-04 | [#6](https://github.com/cyalcala/techwriter-bot/pull/6) |
| 4 | `feat/wire-verified-rag-chunker` | merged, deployed 2026-12-04 | [#7](https://github.com/cyalcala/techwriter-bot/pull/7) |
| 5 | `feat/wire-rust-document-tools` | merged, deployed 2026-12-04 | [#8](https://github.com/cyalcala/techwriter-bot/pull/8) |
| 6 | `feat/math-provider-cascade` | merged, deployed 2026-12-04 | [#9](https://github.com/cyalcala/techwriter-bot/pull/9) |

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

### Slice 2: quota (TW-SEC-04)

* `src/lib/verified/quota.ts`: port of `sat_add`, `retry_after_secs`, `quota_step`, plus `validateQuotaConfig`.
  Domain is non-negative safe integers; `satAdd` clamps at `Number.MAX_SAFE_INTEGER` (u64::MAX is not a JS number).
* `consumeQuota` validates config and decides through `quotaStep`. **Zero, negative, fractional, NaN or infinite
  windows throw `RangeError`** (Kani found `window_ms = 0` disables limiting; a NaN window in the old TS never expired).
* `chat.ts` and `embed.ts` dropped their private per-minute Maps and use `consumeQuota` (memory only, no KV).
  **Fix:** their 429s now send the real remaining `Retry-After` instead of a fixed 60 s. Their counters are now
  bounded by `MAX_TRACKED_KEYS` (the old Maps grew until a cleanup interval ran).
* Parity: 2,432 `quota_step` rows + 14 `retry_after_secs` rows. Seeded property test (2,000 sequences). Mutation 9/9.
* **Concurrency (separate from the proof).** The proof covers one counter's arithmetic. Inside one isolate the memory
  step runs before any `await`, so N concurrent requests admit exactly `limit` (tested). Across isolates each has its
  own counter, so the global admission is up to `limit × isolates`. The opt-in KV backend is a non-atomic
  get-then-put on eventually consistent KV, so concurrent requests can overshoot by the number that race. It stays
  opt-in and costs one put per allowed request; Durable Objects would be the atomic option and are not used (free tier).
* Unchanged on purpose: daily counters in `chat.ts`/`embed.ts` (they count denied requests too); the shared memory
  cap means a flood of distinct keys can evict older counters (bounded memory beats unbounded Maps).

### Slice 3: artifact stream parser (TW-MATH-01..03)

* `src/lib/verified/artifact.ts`: port of `step`, `run` and the 34-spelling kind table. `ArtifactStreamParser`
  keeps one `ArtifactState` changed only by `step()`, replacing the old `state` + `artifactDepth` pair.
* **Intentional fix:** inside a body, an artifact-named open tag without a `type` (e.g. `<artifact>`) is now a
  nested open, as in the kernel and the Rust scanner. Before, its `</artifact>` closed the outer artifact early and
  the real outer close leaked into the chat text.
* Parity: 20 step rows, 300 random event runs, 34 kinds (and `normalizeArtifactType` agrees on all 34), 14 adversarial
  streams through the Rust `ArtifactParser`, each fed whole, in 1-char and 7-char chunks and at 3 cut points:
  same main text, same artifact count. Exactly-once, flush-after-close, reset mid-artifact (cancellation),
  60-level nesting and a 4,000-line Unicode/Tagalog body are tested.
* Mutation: 6/6 on the port, 2/3 on the parser wiring. The survivor (`action === 'emit'` → `!== 'continue'`) is
  equivalent, because `step` never returns `begin` from a body state.
* Documented string-layer difference (not proved): TS accepts `<ARTIFACT TYPE="HTML">` (case-insensitive header);
  the Rust header parser does not. TS behaviour is kept. `flush()` still shows an unclosed artifact at end of
  stream; Rust reports the same artifact with `complete = false`.
* Not added: a body-size cap. Rust caps at 4 MiB; TS bodies are bounded by the provider `max_tokens` (≤ 4,096).

### Slice 4: RAG chunk windows (TW-MATH-04)

* `src/lib/verified/chunker.ts`: port of `params_valid`, `stride`, `window_count`, `window_at`, `chunk_windows`,
  `next_start`, `choose_end`. Only this window arithmetic is proved. The adaptive loop (paragraph, newline, space
  cuts and surrogate handling) is property-tested, not proved.
* `rag-client.ts`: the loop moved into an exported pure `chunkSpans(text, size, overlap, max)`; `chunkDocument`
  maps spans to chunks exactly as before (text, filename, lines, heading).
* **Fix (chunk spam):** the old advance `end - start >= overlap ? end - overlap : end` did not move when a paragraph
  cut made a window exactly `overlap` long. The loop re-emitted that chunk until `maxChunks` (up to 500 duplicate
  chunks, each one an embedding call). `nextStart` uses a strict `>` and always advances. In a seeded corpus of 400
  random documents, 168 hit this case with the old loop.
* **Fix (hang):** `chunkSize <= 0` or NaN never advanced (infinite loop in the browser tab). Parameters are now
  normalised (non-finite size → 700, overlap → 120, overlap clamped to `size - 1`, `maxChunks` to a non-negative
  integer) so the proved preconditions hold. Otherwise it throws `RangeError`, which cannot happen.
* **Fix (Unicode):** windows never split a UTF-16 surrogate pair (emoji, rare CJK), so no chunk holds a lone
  surrogate. A single astral character may exceed the size by one code unit.
* Behaviour preserved: on the 232 non-stalling documents in the corpus, the spans are identical to the old loop's.
* Parity: 2,790 window rows, 539 `next_start` rows, 440 `choose_end` rows. Property test with 600 seeded texts
  (Tagalog, emoji, ZWJ, CJK, CRLF, size 1–50, overlap 0–60): terminates, ordered, contiguous, covers all
  non-whitespace, surrogate-safe, `truncated` implies exactly `maxChunks`.
* Mutation: 6/8 on the port (the 2 survivors, `len <= size` → `<` and `size >= len - start` → `>`, are equivalent:
  both branches give the same value at equality); 9/9 on the loop.

### Slice 5: Rust document tools vs WASM (evaluation, no app change)

* Decision: **no WASM in the app**. Measured in `docs/WASM_EVALUATION.md` (`scripts/bench-wasm.mjs`): +130 KB gzip
  (+113 % of client JS), 1.7–6.4 ms cold start, +2.3–3.3 MB RSS, and 4–7× slower per call than the shipped TS
  because of the copy and JSON boundary.
* Instead, `crates/tw-math-core/tests/parity_linter.rs` pins the Rust reviewer's findings on a 14-case corpus
  (all ten rules, CRLF, Tagalog/Unicode, indented headings). `src/tests/linter-agreement.test.ts` requires the TS
  reviewer to match rule, severity, line and message. Both agree today. Mutation 4/4 on `document-review.ts`.
* The linter, OpenAPI analyser and scanner are tested, not proved. The TS OpenAPI summary parses no YAML and
  resolves no `$ref`, so the Rust alias-bomb/`$ref` hardening has no TS counterpart to protect.

### Slice 6: provider cascade budget (no new kernel)

The router's remaining risks are budget and boundedness, not arithmetic, so no Rust kernel was added.
`retry_after_secs`/`quota_step` (slice 2) already cover the limiter maths.

* **Fix A (KV budget):** `persistCircuit` wrote `circuit:<id>` to KV after every provider success and failure, and
  nothing ever read it. Removed. That saves 1 put per provider attempt, so a normal chat goes from about 4 to about
  3 puts. Circuit state stays in memory as before.
* **Fix B (bounded failover):** when the global timeout envelope won `Promise.race`, the retry loop kept calling
  providers in the background, and a late success body was never read. Now an `abandoned` flag and the deadline stop
  any new provider call or round, provider timeouts are capped at the time left, and a late body is cancelled and
  not locked to the session. The old 3 s margin (a real 503 beats the timeout envelope) is kept.
* **Fix C (no paid inference):** `openrouter-fast` (`meta-llama/llama-3.1-8b-instruct`) was marked `freeTier` but is
  paid ($0.05/M in, $0.08/M out on OpenRouter's public model list, 2026-12-04; no `:free` variant).
  `isFreeTierEligible` excludes OpenRouter ids without `:free` from every routing path, including an explicit
  `allowedProviders`. The registry entry is kept; **Cy decides on a free replacement id.**
* Also fixed in passing: a `forceSticky` route whose locked provider failed returned `null` instead of the
  unavailable envelope.
* Tests: `src/tests/provider-router-budget.test.ts` (zero `circuit:` puts on success and on failover; no fetch after
  abandonment; late body cancelled; OpenRouter never called). Mutation 6/7. The one survivor
  is a redundant loop guard: `trySingleProvider` checks the same condition with no `await` in between.
* Remaining KV writes per chat (all read back, so kept): telemetry (`provider-telemetry.ts`), the token counter
  (`token-counter.ts`) and reputation (`chat.ts`). The judge model is OpenRouter `typesafe/jev-1.13`; check its
  pricing before relying on it.

## Final state (2026-12-04, main 1b59582)

| Gate | Result |
| --- | --- |
| `npm test` | 70 files, 575 passed (baseline 480) |
| `cargo test --workspace` | 99 passed (baseline 94); clippy `-D warnings`, wasm32 check pass |
| `scripts/verify-formal.sh` | all PASS: Lean 839 s (cold Mathlib rebuild), axioms only propext/Classical.choice/Quot.sound; Kani 207 s; Verus 22+15+17 verified, 0 errors; TLC 21 s |
| `scripts/lean-regen.sh --check` | committed Types.lean/Funs.lean match the Rust source |
| Kernel/proof/spec drift | `git diff 29b1e7e -- crates/*/src proofs specs` is empty, so the Verus mirrors need no resync |
| Production | `/` 200; `/api/health` 200 `auth_required`; cross-site `POST /api/chat` 403; `TRACE` 405 |

No feature flags were added. Every slice was a behaviour-preserving change or a strict, tested fix, so there is
nothing to enable.

## Open decisions for Cy

1. A free replacement for `openrouter-fast` (paid `meta-llama/llama-3.1-8b-instruct`, unreachable since slice 6), or
   delete the entry.
2. The judge model `typesafe/jev-1.13` (`src/lib/judgment/client.ts`) goes through OpenRouter. Check its price.
3. Turnstile on `summarize` and `render-artifact` (slice 1 gap), which needs a client widget.

## Privacy and budget decisions

* OpenCode (development only) runs through `oc-tw` (`/workspace/twbot-work-notes/oc-tw`), a wrapper over the shared
  `oc-cascade` with a techwriter profile in `~/.config/opencode/profiles/`. Default for this repo: strict ZDR
  allowlist (models whose zero-retention is documented on opencode.ai/docs/zen). The shared VFH config is untouched.
* Models never receive `.env`, `.dev.vars`, secrets, customer documents, conversations or logs (also denied by the
  OpenCode permission rules). Only public repo source, tests and docs.
* OpenRouter (development only, added 2026-12-04): `openrouter/baidu/ernie-5.5-flash-preview:free` is the last
  cloud tier (pricing 0 verified on the public model list). Its data policy is unpublished, so it is treated as
  logged and is **not** in the strict-ZDR profile. `provider.openrouter.whitelist` in `opencode.json` limits the
  catalog to that one id, and `oc-cascade` refuses any `openrouter/*` id without `:free`.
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
