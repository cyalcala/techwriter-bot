# TW-MATH register

Living reliability register for `cyalcala/techwriter-bot`.
Updated 2026-10-03 on branch `codex/archify-integration`. Parser contract is `2ce6f1a`. This file's commit adds Kroki failure stages.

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
| HEAD | `09a0dd638ce3fdbcd1ad0d25a2113c6e91ab28f2` (2026-09-13) |
| Branch | `codex/archify-integration` |
| Local `main` | `476c4d9`, behind `origin/main` by 19 |
| Pre-existing dirty tree | Archify/JEV/diagram-normalizer edits were already present. They were not reverted and not included in this checkpoint. |
| Dedicated bootloader file | Not in the repo. Operating contract is `Desktop/techwriter/mathtw787.txt`. |
| Baseline before these fixes | `npm test`: 59 files, 414 passed, 18.74s |
| After parser contract `2ce6f1a` | `npm test`: 59 files, 419 passed, 17.77s, exit 0 |
| After failure stages | `npm test`: 60 files, 432 passed, 17.89s, exit 0 |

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
| HYPOTHESIS | Sharing the tag spelling is enough. Nested-tag depth still differs: the detector takes the first tolerant close tag; the stream parser tracks depth. |
| EXPERIMENT | Typo-alias test. Existing canonical tag tests still pass. |
| CURRENT EVIDENCE | Local tests pass. Nested-tag parity is still an open residual. |
| NEXT ACTION | Add a nested-tag case only if a real transcript loses the outer diagram. |
| ROLLBACK | Restore `indexOf('<artifact')` and `</artifact>`. |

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
| BASELINE | Code still uses `gemini-2.5-flash` (F-06). Live `/api/health` was not probed this session. |
| TARGET | Change the model only when the Gemini API deprecations page names a shutdown. |
| HYPOTHESIS | Secondary pages disagree with each other and with Vertex dates. The API page wins for this endpoint. |
| EXPERIMENT | Read `https://ai.google.dev/gemini-api/docs/deprecations` (page dated 2026-10-01). |
| CURRENT EVIDENCE | That page lists `gemini-2.5-flash` with no shutdown date announced. `gemini-2.5-flash-image` is a different model and is not used here. |
| NEXT ACTION | Re-probe `/api/health` before the next provider edit. Do not swap models on blog dates. |
| ROLLBACK | No code change, so nothing to roll back. |

### TW-MATH-06 — RAG retrieval quality

| Field | Value |
|---|---|
| PROBLEM | Recall@K / MRR need a repeatable corpus. |
| STATUS | UNKNOWN |
| METRIC | Recall@3, MRR, hit@3 |
| BASELINE | Historical F-01 report: recall@3 0.9, MRR 1.0, hit@3 1.0 on 2026-08-23. Not re-run this session. |
| TARGET | Floors 0.7 / 0.85 / 0.8 still hold on the current chunker. |
| HYPOTHESIS | Not tested. |
| EXPERIMENT | Not run. |
| CURRENT EVIDENCE | Harness may still exist under `python/` and `scripts/dump-rag-chunks.ts`. Treat the 2026-08-23 numbers as stale. |
| NEXT ACTION | Re-run the harness before any chunk-size change. |
| ROLLBACK | Not applicable. |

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
| Unit tests | 432 passed / 60 files, 17.89s, exit 0 |
| Parser partition invariance | Holds for the Mermaid fixture at every split and a +5 third cut. Not a random fuzz corpus. |
| Parser alias contract | Covered for `mmd`, `dot`, `puml`, `slides`, `vega-lite`, Vega `json`, and `xrtifact` |
| Diagram first-pass render rate | UNKNOWN |
| Fallback rate | UNKNOWN |
| Semantic diagram fidelity | UNKNOWN |
| P95 latency | UNKNOWN |
| Provider failure rate | UNKNOWN this session. Last recorded production snapshot was 4/6 on 2026-09-02, cerebras parked, gemini 429. |
| RAG Recall@K / MRR | UNKNOWN this session (historical numbers are not reused as current) |
| Unknown error rate | Classified for the Kroki client path. Production rate is still UNKNOWN until `artifact_render` lines exist. |

## Next highest-value problem

Re-run the existing RAG harness and record Recall@3, MRR, and hit@3 against the current chunker. Do not change chunk size, top-k, or the diagram IR until that number exists.

Do not swap `gemini-2.5-flash` unless the Gemini API deprecations page names a shutdown.

## Residuals

- Nested artifact depth is handled by the stream parser and not by `detectAllArtifacts`.
- `detectCodeFenceFallback` in `stream-parser.ts` still has its own type map and has no in-repo callers.
- `C:\` is a separate git worktree. Commits belong only inside `techwriter-bot`.
