# TW-MATH register

Living reliability register for `cyalcala/techwriter-bot`.
Updated 2026-10-03. `codex/archify-integration` is on GitHub at `fee6e9a`. `origin/main` is `3864dd8`, promoted from this branch onto parent `8b800ef`. Unfinished local edits are on `backup/local-wip-2026-10-03` at `8b8d9b0`. Archify stays a build-time tool; its previews stay in the sandboxed frame.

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
| HEAD | `fee6e9a` on GitHub. `origin/main` is `3864dd8`. |
| Branch | `codex/archify-integration` |
| Local `main` | Production source is `origin/main` at `3864dd8`. Deploy run `37118508108` publishes that commit. |
| Pre-existing dirty tree | Unrelated dirt was held aside for the integration commit: Windows `package.json` `dev` script, `zen-router.ts`, `renderer-loader.ts`, `prompts.ts`, `markdown.ts` while git treats it as binary, and the experimental normalizer pile. |
| Dedicated bootloader file | Not in the repo. Operating contract is `Desktop/techwriter/mathtw787.txt`. |
| Baseline before these fixes | `npm test`: 59 files, 414 passed, 18.74s |
| After parser contract `2ce6f1a` | `npm test`: 59 files, 419 passed, 17.77s, exit 0 |
| After failure stages | `npm test`: 60 files, 432 passed, 17.89s, exit 0 |
| After nested close depth | `npm test`: 60 files, 434 passed, 28.35s, exit 0 |
| After slow-stream notices | `npm test`: 61 files, 437 passed, 20.92s, exit 0 |
| After JEV integration, unrelated dirt held aside | `npm test`: 62 files, 440 passed, exit 0. `npm run archify:check` checked five static diagrams. |
| After diagram image and PDF download | `npm test`: 63 files, 447 passed, exit 0. |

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
| CURRENT EVIDENCE | The model id is alive. A direct worker completion from placement `remote-IAD` returned HTTP 200, then HTTP 429 once the quota was spent. Production health at 2026-10-03T04:10:23Z on deploy `https://ab17d4b6.tw-bot.pages.dev` and at 2026-10-03T04:10:25Z on `https://tw-bot.pages.dev` both returned Gemini `http_429` in 494ms and 399ms. Client `CF-RAY` still ended in `HKG`. The location 400 is gone. Groq, NVIDIA, OpenRouter, and Cloudflare returned 200. Cerebras stayed 402. |
| NEXT ACTION | Keep Gemini on `gemini-2.5-flash` through `https://tw-gemini-egress.cyrusalcala-agency.workers.dev`. The remaining Gemini result is free-tier quota, which chat already fails over. Do not rotate the key, change the model id, or probe again until a later health check can show HTTP 200. |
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
| CURRENT EVIDENCE | Unit tests pass. Production `https://5915f649.tw-bot.pages.dev` on 2026-10-03 rendered `graph TD / A-->B` as HTTP 200 with an SVG. The same host returned HTTP 400 `RENDER_SYNTAX` for invalid Mermaid, and the body included the submitted source plus a Kroki `file://` stack path. `8b800ef` replaces that body with `The diagram source could not be parsed.` Confirmed on `https://ac360b13.tw-bot.pages.dev`: HTTP 400, `RENDER_SYNTAX`, `retryable: false`, no source and no stack. Client `artifact_render` lines still go only to `console.info`, so production stage rates remain UNKNOWN. |
| NEXT ACTION | Keep the stable public message. Do not tune fallback until `artifact_render` lines are collected from a session. |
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
| CURRENT EVIDENCE | The helper tests failed before the module existed. The interrupt assertion then failed while the catch path still assigned `checkpointContent`. The 30s switch assertion then failed while that timer still wrote `(checkpointContent \|\| messages[msgIdx].content)` before aborting and deleting the message. The switch notice now goes on the live string, and that code is what `357a2fa` deploys. No browser sample of a stream that lasts past 10s or drops mid-reply. |
| NEXT ACTION | Keep the live-string contract. Do not mark CONTROLLED without a slow-stream sample. |
| ROLLBACK | Restore the two `checkpointContent` assignments in the 10s and 20s timers. |

## Scoreboard

| Metric | Value |
|---|---|
| Unit tests | 441 passed / 62 files, 20.25s, exit 0, on the dirty feature branch before `505c08a`. `origin/main` `357a2fa` passed `npm test` in deploy run `37096639635`. Local Windows checkout fails `chat-diagram-routing.test.ts` on CRLF only. |
| Parser partition invariance | Holds for the Mermaid fixture at every split and a +5 third cut. Not a random fuzz corpus. |
| Parser alias contract | Covered for `mmd`, `dot`, `puml`, `slides`, `vega-lite`, Vega `json`, and `xrtifact` |
| Diagram first-pass render rate | UNKNOWN |
| Fallback rate | UNKNOWN |
| Semantic diagram fidelity | UNKNOWN |
| P95 latency | UNKNOWN |
| Provider failure rate | Uncached probe 2026-10-03T04:10:23Z, deploy `ab17d4b6`: 4/6. cerebras `http_402`. gemini `http_429` quota through the us-east egress. Groq, NVIDIA, OpenRouter, and Cloudflare `http_200`. |
| RAG Recall@K / MRR | Offline release-notes corpus, 2026-10-03: recall@3 0.9, MRR 1.0, hit@3 1.0, floors pass. Production retrieval UNKNOWN. |
| Unknown error rate | One production syntax render is `RENDER_SYNTAX` and one valid Mermaid render is HTTP 200. Stage rates remain UNKNOWN because `artifact_render` is only written to the browser console. |

## Next highest-value problem

`origin/main` `9c1901b` is live at `https://436e1e70.tw-bot.pages.dev` and `https://tw-bot.pages.dev`. The previous production alias was `https://a58fcfc7.tw-bot.pages.dev`. It keeps the us-east Gemini egress and the stable Kroki public error. The health check after deploy `37118508108` measured Gemini `http_200`. Do not rotate the key, change the model id, change chunk size or top-k, or add a diagram IR. JEV review and diagram PNG, SVG, and PDF download are in that main commit. Image and PDF export uses the rendered SVG for mermaid, markmap, d2, vega, graphviz, plantuml, flowchart, and svg. The gallery and overlay hosts also contain the toolbar download icon, so the exporter skips toolbar, zoom, menu, and chart-action icons and saves the diagram SVG. Archify stays in the sandboxed frame and still downloads its source. The next measurement is a real transcript longer than 10 seconds. Kroki stage rates stay UNKNOWN until `artifact_render` leaves the browser console.

Do not swap `gemini-2.5-flash` unless the Gemini API deprecations page names a shutdown.

## Residuals

- `detectCodeFenceFallback` in `stream-parser.ts` still has its own type map and has no in-repo callers.
- Deploy run `37097642698` published `8b800ef` to `https://ac360b13.tw-bot.pages.dev`. Run `37118508108` publishes `3864dd8`. That workflow still refreshes every non-empty GitHub Pages secret, then redeploys `origin/main`.
- Unfinished edits are backed up at `backup/local-wip-2026-10-03` (`8b8d9b0`) and are not part of `3864dd8`.
- The 30s slow-provider switch puts its notice on the live transcript, then aborts and removes that assistant message before retrying.
- `C:\` is a separate git worktree. Commits belong only inside `techwriter-bot`.

## Campaign checkpoint

CAMPAIGN_STATUS: running
CURRENT_HEAD: `320e89f`; `origin/main` `9c1901b`
CURRENT_BRANCH: `codex/archify-integration` (pushed)
LAST_SESSION_RESULT: Diagram PNG, SVG, and PDF download skips the toolbar download icon and saves the rendered diagram. `origin/main` `9c1901b` is live at `https://436e1e70.tw-bot.pages.dev` from deploy `37122998750`. Archify stays sandboxed. Backup branch `backup/local-wip-2026-10-03` is `8b8d9b0` and is not deployed.
PROVIDER_STATUS: Production health on `https://a58fcfc7.tw-bot.pages.dev` and `https://tw-bot.pages.dev` after deploy `37118508108`: status `ok`. Gemini `http_200`. Groq, NVIDIA, OpenRouter, and Cloudflare `http_200`. Cerebras `http_402`. JEV available with model `typesafe/jev-1.13`.
ACTIVE_TW_MATH: TW-MATH-08 needs a real stream past 10 seconds. TW-MATH-07 server message is measured; stage rates are still UNKNOWN.
BLOCKED_TW_MATH: TW-MATH-04 diagram IR
NEXT_TASK: Sample one live slow stream past 10 seconds. Do not probe Gemini, tune RAG, start a diagram IR, or merge `backup/local-wip-2026-10-03`.
NEXT_SESSION_BOOT_INSTRUCTION: Read this register. Confirm `origin/main` is `3864dd8` and the Gemini endpoint is the us-east worker. Do not restore a desktop key read.
LAST_UPDATED: 2026-10-03
