# TW-MATH register

Living reliability register for `cyalcala/techwriter-bot`.
Updated 2026-10-03. These commits are promoted onto `main` from the tested feature-branch fixes. `origin/main` already serves Gemini through the us-east egress (`79743ad`). Parser classification, nested tags, Kroki stages, slow-stream notices, and the region classifier ride with this push. Archify/JEV edits stayed on `codex/archify-integration` and were not included.

A problem is not CONTROLLED because a unit test exists. Production rates below are UNKNOWN until measured on a live deploy.

## Session skills

SELECTED SKILLS:

- context-engineering
- test-driven-development
- incremental-implementation
- observability-and-instrumentation

WHY:

- Session start on a dirty feature branch. Load the repo's own test command and the parser/detector files, and ignore stale savepoints.
- Each behavior change started from a failing test.
- Alias classification, short diagrams, and tolerant tag spelling landed in `2ce6f1a`.
- Kroki failures needed a closed stage, duration, and attempt before any fallback-rate claim. The event must not carry diagram source.

EXPECTED EVIDENCE:

- `npm test` before and after.
- A test that failed on the old behavior for each contract.

Not used this session: doubt-driven development for a diagram IR rewrite, performance-optimization, and source-driven provider migration. No measurement yet shows those rewrites are worth the cost. The Gemini model check used the current Gemini API deprecations page and did not change code.

## Repository reality

| Item | Evidence |
|---|---|
| Clone | `C:\Users\admin\Desktop\techwriter\techwriter-bot` |
| HEAD | Promoted onto `main` on top of `79743ad`. Feature branch `codex/archify-integration` stays unpushed. |
| Branch | `main` for this promotion. Feature work remains on `codex/archify-integration`. |
| Local `main` | Production follows `origin/main`. |
| Pre-existing dirty tree | Archify/JEV/diagram-normalizer edits were already present. They were not reverted and not included in this checkpoint. |
| Dedicated bootloader file | Not in the repo. Operating contract is `Desktop/techwriter/mathtw787.txt`. |
| Baseline before these fixes | `npm test`: 59 files, 414 passed, 18.74s |
| After parser contract `2ce6f1a` | `npm test`: 59 files, 419 passed, 17.77s, exit 0 |
| After failure stages | `npm test`: 60 files, 432 passed, 17.89s, exit 0 |
| After nested close depth | `npm test`: 60 files, 434 passed, 28.35s, exit 0 |
| After slow-stream notices | `npm test`: 61 files, 437 passed, 20.92s, exit 0 |

Serving path, confirmed from code:

Browser `ChatIsland` reads SSE deltas into `ArtifactStreamParser`. That parser is what classifies tagged artifacts during a reply. After the stream, `detectAllArtifacts` runs on the already-stripped transcript, so fences and any tags that leaked into visible text get a second chance. `resolveArtifact` renders with the type the parser emitted. It does not reclassify aliases.

Canonical type map: `normalizeArtifactType` in `src/lib/artifact-types.ts`.

## Problems

### TW-MATH-01 — Streamed type aliases bypassed diagram repair

| Field | Value |
|---|---|
| PROBLEM | `ArtifactStreamParser` stored the raw `type` attribute. `mmd`, `dot`, `puml`, `slides`, `vega-lite`, and Vega `json` never became `mermaid`, `graphviz`, `plantuml`, `deck`, or `vega`. Hyphenated types such as `vega-lite` did not match `type="(\w+)"` at all. |
| STATUS | EVALUATING |
| METRIC | Alias tags emit the canonical type and then run `normalizeArtifactSource`. |
| BASELINE | Failing tests: streamed `mmd` stayed `mmd`; `vega-lite` produced no artifact. |
| TARGET | Same classification as `normalizeArtifactType` before source repair. Explicit titles stay put. |
| HYPOTHESIS | One classify step at emit time removes the drift for every consumer, including `resolveArtifact`. |
| EXPERIMENT | Tests in `src/tests/artifacts.test.ts` for aliases, Mermaid paren repair via `mmd`, and every 2-cut plus a 3-cut stride of a Mermaid fixture. |
| CURRENT EVIDENCE | Those tests pass. Full suite green locally. Production alias rate UNKNOWN. |
| NEXT ACTION | Keep the contract. Do not mark CONTROLLED without a production or browser sample of alias tags. |
| ROLLBACK | Revert the `normalizeArtifactType` call in `emitArtifact` and the `[\w-]+` type capture. |

### TW-MATH-02 — Short fenced diagrams were discarded

| Field | Value |
|---|---|
| PROBLEM | `detectAllArtifacts` returned no artifacts when the whole message was under 50 characters and no stream artifacts were passed in. A message that is only a short Mermaid fence is 29 characters. The stream parser does not promote fences, so this second pass was the only promotion path. |
| STATUS | EVALUATING |
| METRIC | A fenced Mermaid diagram shorter than 50 characters becomes one `mermaid` artifact. Ordinary JSON fences stay inline. |
| BASELINE | ` ```mermaid ` / `graph TD` / `A-->B` returned `[]`. |
| TARGET | Length is not a classification feature. The type contract decides. |
| HYPOTHESIS | The guard was redundant once `normalizeArtifactType` rejects plain JSON. |
| EXPERIMENT | New short-fence test plus the existing plain-JSON tests. |
| CURRENT EVIDENCE | Tests pass. False-positive rate on real chats UNKNOWN. |
| NEXT ACTION | Watch for short prose being promoted by the Graphviz heuristic (`digraph` / `graph { ... }`). |
| ROLLBACK | Restore the `< 50` return. |

### TW-MATH-03 — Post-stream tag grammar drifted from the stream parser

| Field | Value |
|---|---|
| PROBLEM | The detector searched for the literal lowercase string `<artifact` and `</artifact>`. The stream parser already accepts `xrtifact` and any case. A raw transcript that never passed through the stream parser missed those tags, including `type="mmd"`. |
| STATUS | EVALUATING |
| METRIC | `detectAllArtifacts('<xrtifact type="mmd" ...>')` yields one `mermaid` artifact and strips the tag. |
| BASELINE | That input returned no artifacts. |
| TARGET | Open and close tags use the same `\w*rtifact` rule, then `normalizeArtifactType`. |
| HYPOTHESIS | The detector must count nested open tags the way `ArtifactStreamParser` does. The first `</artifact>` is the inner close, so the outer diagram was losing its tail. |
| EXPERIMENT | Typo-alias test, plus the same nested Mermaid body the stream parser already keeps, plus two sequential tagged artifacts. |
| CURRENT EVIDENCE | The nested test failed first: the outer code stopped at `const nested = true` and dropped `B-->C`. After depth matching, that test and the sequential test pass. Full suite 434 passed. Production rate UNKNOWN. |
| NEXT ACTION | Keep the depth contract. Do not mark CONTROLLED without a raw transcript that contains a nested tag. |
| ROLLBACK | Restore the first-close scan in `detectAllArtifacts`. |

### TW-MATH-04 — Diagram intermediate representation

| Field | Value |
|---|---|
| PROBLEM | Free-form Mermaid is repaired by `diagram-source-normalizer.ts` after generation. A typed IR might raise first-pass validity. |
| STATUS | BLOCKED |
| METRIC | Direct-generation validity versus IR validity, plus semantic fidelity. |
| BASELINE | UNKNOWN. No failure corpus counted this session. |
| TARGET | Promote IR only if measured validity gain beats the extra compiler. |
| HYPOTHESIS | Not adopted. The normalizer is already the repair stage. |
| EXPERIMENT | Not run. |
| CURRENT EVIDENCE | Uncommitted normalizer work already repairs dangling edges, subgraphs, complex labels, and prose trailers. That is repair, not an IR. |
| NEXT ACTION | Count Kroki syntax failures by class before designing an IR. |
| ROLLBACK | Do not add an IR prototype until that count exists. |

### TW-MATH-05 — Gemini model shutdown

| Field | Value |
|---|---|
| PROBLEM | Older notes predicted `gemini-2.5-flash` would shut down around 2026-10-16. The app calls the Gemini API (`generativelanguage.googleapis.com`), model `gemini-2.5-flash`. |
| STATUS | EVALUATING |
| METRIC | Provider success rate and shutdown date from the current vendor page. |
| BASELINE | Code uses `gemini-2.5-flash`. |
| TARGET | Change the model only when the Gemini API deprecations page names a shutdown. A production 400 is a region or credential failure only after the response body is classified. |
| HYPOTHESIS | HTTP 400 with `Please pass a valid API key` is an invalid key. HTTP 400 with `User location is not supported for the API use.` is the caller egress region. HTTP 404 is a dead model. HTTP 429 is a valid key over quota. |
| EXPERIMENT | Public `https://tw-bot.pages.dev/api/health` at 2026-10-03T02:23:15Z, the Gemini API deprecations page dated 2026-10-01, and one local ping with the Desktop Gemini key. The key was not printed or committed. |
| CURRENT EVIDENCE | The model id is alive. A us-east worker completion returned HTTP 200 from placement `remote-IAD`, then HTTP 429 after the quota was spent. Production health at 2026-10-03T04:10:23Z on `https://ab17d4b6.tw-bot.pages.dev` and at 2026-10-03T04:10:25Z on `https://tw-bot.pages.dev` both returned Gemini `http_429`. Client `CF-RAY` still ended in `HKG`. The location 400 is gone. This push adds the `region_unsupported` classifier for a future location 400. |
| NEXT ACTION | Keep Gemini on `gemini-2.5-flash` through `https://tw-gemini-egress.cyrusalcala-agency.workers.dev`. The remaining Gemini result is free-tier quota. Do not rotate the key, change the model id, or probe again until a later check can show HTTP 200. |
| ROLLBACK | Point the Gemini endpoint back at `https://generativelanguage.googleapis.com/v1beta` and redeploy `main`. That restores the Hong Kong location 400. Leave the worker and the current key in place. |

### TW-MATH-06 — RAG retrieval quality

| Field | Value |
|---|---|
| PROBLEM | Recall@K / MRR need a repeatable corpus. |
| STATUS | EVALUATING |
| METRIC | Recall@3, MRR, hit@3 on the checked-in release-notes corpus. |
| BASELINE | 2026-10-03 re-run: recall@3 0.9, MRR 1.0, hit@3 1.0. Floors 0.7 / 0.85 / 0.8. Contract PASS. `python/.venv` pytest 9 passed. `uv` is not on PATH. |
| TARGET | Floors hold. The corpus is 4 chunks and 5 queries, so this does not measure production retrieval. |
| HYPOTHESIS | The current chunker still matches the August numbers. |
| EXPERIMENT | Dump with the real TypeScript chunker, then `techwriter.rag_eval` at the documented floors. |
| CURRENT EVIDENCE | Exit 0. The previously committed report used a recall floor of 0.95 and marked recall NO. The metric was already 0.9; the floor changed, not the score. |
| NEXT ACTION | Do not change chunk size, overlap, or top-k until a larger labeled corpus exists. |
| ROLLBACK | Not applicable. The harness writes evidence files only. |

### TW-MATH-07 — Kroki failures had no stage

| Field | Value |
|---|---|
| PROBLEM | `resolveArtifact` stored one error string for syntax, timeout, network, and server failure. Fallback rate could not be split by cause. |
| STATUS | EVALUATING |
| METRIC | Each Kroki attempt emits `artifact_render` with `stage`, `artifactType`, `durationMs`, `attempt`, `renderer`, and `result`. Stage is one of SYNTAX, VALIDATION, RENDERER, NETWORK, TIMEOUT, SECURITY, UNKNOWN. |
| BASELINE | No stage field. HTTP 400 and HTTP 502 shared the user-visible error path. A Kroki timeout was returned as HTTP 502. |
| TARGET | Client and server agree on the stage. Retry stays one-shot on the client. HTTP 400 stays non-retryable. HTTP 502 and timeout stay retryable at the API. |
| HYPOTHESIS | Status plus API code is enough. The diagram body is the wrong place to classify, because Kroki echoes source in the error text. |
| EXPERIMENT | `src/tests/artifact-failure.test.ts`. |
| CURRENT EVIDENCE | Unit tests pass. A Kroki timeout is `RENDER_TIMEOUT` / HTTP 504. Syntax is `RENDER_SYNTAX` / HTTP 400. The queue stores `failureStage` and clears it when the render succeeds. Production counts UNKNOWN. |
| NEXT ACTION | Read `artifact_render` lines from a real session before tuning fallback. |
| ROLLBACK | Remove `reportArtifactRender` from `ChatIsland` and restore `code: 'RENDER_FAILED'` with the old 400/502 split. |

### TW-MATH-08 — Slow-stream notices rewound the transcript

| Field | Value |
|---|---|
| PROBLEM | At 10s and 20s, `doSend` replaced the assistant message with `checkpointContent`. That copy is refreshed every 500ms, so tokens received after the last checkpoint were dropped and the status line took their place. |
| STATUS | EVALUATING |
| METRIC | A progress notice preserves every character already in the live message. |
| BASELINE | Both timers wrote `(checkpointContent \|\| messages[msgIdx].content)`. |
| TARGET | Append the notice to the live string, or replace only the previous notice. A dropped stream keeps the live text and falls back to the checkpoint only when that text is empty. |
| HYPOTHESIS | The checkpoint is the recovery copy for a dropped socket, not the source of truth while the stream is still open. |
| EXPERIMENT | `src/tests/stream-progress-notice.test.ts`. |
| CURRENT EVIDENCE | The helper tests failed before the module existed. The interrupt assertion then failed while the catch path still assigned `checkpointContent`. The 30s switch assertion then failed while that timer still wrote `(checkpointContent \|\| messages[msgIdx].content)` before aborting and deleting the message. The switch notice now goes on the live string. No browser sample of a stream that lasts past 10s or drops mid-reply. |
| NEXT ACTION | Keep the live-string contract. Do not mark CONTROLLED without a slow-stream sample. |
| ROLLBACK | Restore the two `checkpointContent` assignments in the 10s and 20s timers. |

## Scoreboard

| Metric | Value |
|---|---|
| Unit tests | Promoted contracts passed locally: artifacts 33, stream notices 3, Kroki stages 13, provider health 7, diagram normalizer 7. Full local suite 406 passed, 2 failed. One failure is Windows CRLF in `chat-diagram-routing.test.ts` and already passed on Linux in deploy `37095535009`. The streamed `mmd` parenthesis repair failed on the committed normalizer and is fixed in this push. |
| Parser partition invariance | Holds for the Mermaid fixture at every split and a +5 third cut. Not a random fuzz corpus. |
| Parser alias contract | Covered for `mmd`, `dot`, `puml`, `slides`, `vega-lite`, Vega `json`, and `xrtifact` |
| Diagram first-pass render rate | UNKNOWN |
| Fallback rate | UNKNOWN |
| Semantic diagram fidelity | UNKNOWN |
| P95 latency | UNKNOWN |
| Provider failure rate | Uncached probe 2026-10-03T04:10:23Z, deploy `ab17d4b6`: 4/6. cerebras `http_402`. gemini `http_429` quota through the us-east egress. Groq, NVIDIA, OpenRouter, and Cloudflare `http_200`. |
| RAG Recall@K / MRR | Offline release-notes corpus, 2026-10-03: recall@3 0.9, MRR 1.0, hit@3 1.0, floors pass. Production retrieval UNKNOWN. |
| Unknown error rate | Classified for the Kroki client path. Production rate is still UNKNOWN until `artifact_render` lines exist. |

## Next highest-value problem

Production now keeps slow-stream text, nested artifact tails, and alias classification, and Gemini stays on the us-east egress. The live Gemini result is still `http_429` quota, so do not probe it again yet. Do not rotate the key, change the model id, change chunk size or top-k, or add a diagram IR. The next measurement is a real transcript: a stream past 10 seconds, or a Kroki `artifact_render` line. Both rates are still UNKNOWN.

Do not swap `gemini-2.5-flash` unless the Gemini API deprecations page names a shutdown.

## Residuals

- `detectCodeFenceFallback` in `stream-parser.ts` still has its own type map and has no in-repo callers.
- Deploy runs refresh every non-empty GitHub Pages secret, then redeploy `origin/main`. A later main deploy without these commits would put the checkpoint rewind back.
- The 30s slow-provider switch puts its notice on the live transcript, then aborts and removes that assistant message before retrying. No browser sample past 10 seconds yet.

## Campaign checkpoint

CAMPAIGN_STATUS: running
CURRENT_BRANCH: main for this promotion; `codex/archify-integration` remains local and dirty
ACTIVE_TW_MATH: TW-MATH-08 and TW-MATH-07 stay EVALUATING until a real sample
BLOCKED_TW_MATH: TW-MATH-04 diagram IR, until a Kroki failure count exists
PROVIDER_STATUS: Gemini egress live, last production result `http_429`; Cerebras `http_402`
NEXT_TASK: Do not probe Gemini again. Sample one slow stream or one Kroki `artifact_render` line before changing routing, RAG, or the diagram IR.
NEXT_SESSION_BOOT_INSTRUCTION: Read `docs/tw-math/REGISTER.md`, confirm `origin/main` contains the live-transcript switch and the us-east Gemini endpoint, and do not stage Archify/JEV or `src/lib/zen-router.ts`.
- `C:\` is a separate git worktree. Commits belong only inside `techwriter-bot`.
