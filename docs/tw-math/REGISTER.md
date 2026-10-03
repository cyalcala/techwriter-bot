# TW-MATH register

Living reliability register for `cyalcala/techwriter-bot`.
Updated 2026-10-03 on branch `codex/archify-integration`. Parser contract is `2ce6f1a`. Kroki failure stages are `124267b`. This file's commit keeps nested artifact tags inside the outer diagram.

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
| HEAD | `60b705a` before this nested-depth commit |
| Branch | `codex/archify-integration` |
| Local `main` | `476c4d9`, behind `origin/main` by 19 |
| Pre-existing dirty tree | Archify/JEV/diagram-normalizer edits were already present. They were not reverted and not included in this checkpoint. |
| Dedicated bootloader file | Not in the repo. Operating contract is `Desktop/techwriter/mathtw787.txt`. |
| Baseline before these fixes | `npm test`: 59 files, 414 passed, 18.74s |
| After parser contract `2ce6f1a` | `npm test`: 59 files, 419 passed, 17.77s, exit 0 |
| After failure stages | `npm test`: 60 files, 432 passed, 17.89s, exit 0 |
| After nested close depth | `npm test`: 60 files, 434 passed, 28.35s, exit 0 |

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
| STATUS | BLOCKED |
| METRIC | Provider success rate and shutdown date from the current vendor page. |
| BASELINE | Code uses `gemini-2.5-flash`. |
| TARGET | Change the model only when the Gemini API deprecations page names a shutdown. A production 400 is a credential failure until a model probe says otherwise. |
| HYPOTHESIS | HTTP 400 on this endpoint is an invalid key. HTTP 404 is a dead model. HTTP 429 is a valid key over quota. |
| EXPERIMENT | Public `https://tw-bot.pages.dev/api/health` at 2026-10-03T02:23:15Z, the Gemini API deprecations page dated 2026-10-01, and one local ping with the Desktop Gemini key. The key was not printed or committed. |
| CURRENT EVIDENCE | Production is 4/6 active. cerebras 402 (parked). gemini 400 in 344ms. groq 200 in 437ms, nvidia 200 in 460ms, openrouter 200 in 1148ms, cloudflare 200 in 517ms. The same Desktop key returns 200 for `gemini-2.5-flash` and 429 for `gemini-flash-latest`. The model id is alive. The production 400 matches the old invalid-key signature. |
| NEXT ACTION | GitHub `GEMINI_API_KEY` was replaced from the Desktop key at 2026-10-03T02:37:03Z. The key was not printed. Deploy run `37090436040` was dispatched on ref `main` so the Pages production env is patched. Re-probe `/api/health` when that run finishes. Do not change the model id. |
| ROLLBACK | Restore the previous GitHub `GEMINI_API_KEY` and dispatch `deploy.yml` on ref `main` again. |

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

## Scoreboard

| Metric | Value |
|---|---|
| Unit tests | 434 passed / 60 files, 28.35s, exit 0 |
| Parser partition invariance | Holds for the Mermaid fixture at every split and a +5 third cut. Not a random fuzz corpus. |
| Parser alias contract | Covered for `mmd`, `dot`, `puml`, `slides`, `vega-lite`, Vega `json`, and `xrtifact` |
| Diagram first-pass render rate | UNKNOWN |
| Fallback rate | UNKNOWN |
| Semantic diagram fidelity | UNKNOWN |
| P95 latency | UNKNOWN |
| Provider failure rate | Production 2026-10-03T02:23:15Z: 4/6 active. cerebras 402 parked. gemini 400, while a local ping of `gemini-2.5-flash` returns 200. |
| RAG Recall@K / MRR | Offline release-notes corpus, 2026-10-03: recall@3 0.9, MRR 1.0, hit@3 1.0, floors pass. Production retrieval UNKNOWN. |
| Unknown error rate | Classified for the Kroki client path. Production rate is still UNKNOWN until `artifact_render` lines exist. |

## Next highest-value problem

Production Gemini was HTTP 400 while the same model returned HTTP 200 with the Desktop key. The GitHub secret is updated and deploy run `37090436040` is in flight on `main`. The next measurement is `/api/health` after that run. Do not change the model id, chunk size, top-k, or the diagram IR on the current evidence.

Do not swap `gemini-2.5-flash` unless the Gemini API deprecations page names a shutdown.

## Residuals

- `detectCodeFenceFallback` in `stream-parser.ts` still has its own type map and has no in-repo callers.
- Deploy run `37090436040` refreshes every non-empty GitHub Pages secret, not only Gemini, then redeploys `origin/main`.
- `C:\` is a separate git worktree. Commits belong only inside `techwriter-bot`.
