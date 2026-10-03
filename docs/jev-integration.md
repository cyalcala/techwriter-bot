# JEV 1.13 Structured Decision Layer in Technical Writer Bot

Technical Writer Bot integrates **JEV 1.13** (`typesafe/jev-1.13`) via OpenRouter SystemOne as its structured judgment and evaluation engine.

---

## 1. Architectural Philosophy

> **Use deterministic software for deterministic problems, and JEV for judgment-heavy problems.**

The Techwriter Bot architecture cleanly separates responsibilities across three layers:

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        DETERMINISTIC CODE                              │
│   Rules, AST, Regex, Syntax Validation, Security, State, Computation    │
│   • Heading level skips (H1 -> H3)                                     │
│   • Unclosed code fences (` ``` `)                                     │
│   • Empty Markdown link destinations                                   │
│   • Terminology string replacements                                    │
│   • API rate limiting, CSRF verification, token budget math            │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────────┐
│                        JEV 1.13 JUDGMENT                               │
│      Calibrated System-One Probabilities, Confidence & Decision Quality  │
│   • Document quality scoring & critique                                │
│   • Content classification (SOP, Guide, Reference, FAQ, etc.)          │
│   • Target audience detection (Developer, Admin, End-User)             │
│   • Information sufficiency & missing prerequisites                    │
│   • Ambiguity & unclear instruction detection                          │
│   • Diagram & workflow strategy selection                              │
│   • Factual evidence grounding & hallucination risk                   │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────────┐
│                         LLM GENERATIVE AI                              │
│         Content Generation, Natural Language Synthesis & Repair        │
│   • Streaming markdown responses                                       │
│   • Multi-provider failover (Groq, Cerebras, Gemini, NVIDIA, CF)       │
│   • Diagram generation (Mermaid, Vega-Lite, D2, Graphviz)              │
│   • Structured artifact construction (Decks, Docs, Archify)            │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Where JEV Participates

### 2.1 Document Quality Audit (`judgeDocumentQuality`)
Evaluates technical documentation against standards derived from professional technical writing guidelines:
- **Scanability**: Informative headings (H2/H3), short paragraphs, and bulleted lists.
- **Completeness**: Explicit prerequisites (versions, tools, permissions) and verification steps.
- **Tone & Clarity**: Imperative action verbs, appropriate technical depth, and elimination of vague pronouns.
- Returns calibrated decision (`ACCEPT`, `REVISE`, `SIMPLIFY`, `RETRY`), a 0–100 score, and actionable recommendations.

### 2.2 Content Classification (`judgeContentClassification`)
Classifies source material into specific technical documentation templates:
- `sop`: Standard Operating Procedures (roles, strict checklists)
- `troubleshooting`: Error resolution (symptoms, causes, fixes)
- `guide`: Goal-oriented how-to procedures
- `reference`: API endpoints, schemas, CLI parameters
- `faq`: Direct question-answer pairs
- `tutorial`: Hands-on walkthroughs for beginners
- `release_notes`: Versioning, new features, breaking changes, migration guidance
- `architecture`: Component boundaries, topologies, and trade-offs

### 2.3 Target Audience Detection (`judgeAudience`)
Infers the reader profile and appropriate technical depth:
- `developer`: Code-heavy, SDK calls, type signatures (advanced)
- `system_admin`: Infrastructure, Kubernetes, daemons, security (advanced)
- `support_agent`: Troubleshooting, SLA, customer communication (intermediate)
- `end_user`: GUI actions, settings, accessible workflows (introductory)
- `executive`: ROI, high-level impact, architectural overviews (introductory)

### 2.4 Information Sufficiency (`judgeInformationSufficiency`)
Before generating complex documentation or responding to RAG queries, evaluates whether the provided context contains sufficient facts.
- Decisions: `SUFFICIENT`, `PARTIALLY_SUFFICIENT`, `INSUFFICIENT`, `CONTRADICTORY`.
- Prevents confident generation of hallucinated commands or nonexistent parameters.

### 2.5 Ambiguity Detection (`judgeAmbiguity`)
Flags ambiguous instructions, such as:
- Unlabeled UI elements ("click the button" instead of "click **Save**")
- Underspecified placeholders ("enter appropriate values")
- Indefinite durations ("this might take some time")

### 2.6 Visual Perspective Routing (`judgeDiagramPlan`)
When users request diagrams or conceptual explanations, selects the optimal lens:
- `architecture`: Component boundaries and relationships
- `workflow`: Step-by-step decision flows
- `sequence`: Chronological message exchanges between actors
- `dataflow`: Information movement and transformation
- `lifecycle`: Entity state transitions, retries, and circuit breakers

---

## 3. Configuration & Environment Variables

| Variable | Type | Default | Description |
|---|---|---|---|
| `OPENROUTER_API_KEY` | string | `""` | OpenRouter API key for SystemOne JEV access |
| `JEV_MODEL` | string | `typesafe/jev-1.13` | JEV model version or alias |
| `JEV_TIMEOUT_MS` | number | `15000` | Request timeout in milliseconds |
| `JEV_ENABLED` | boolean | `true` | Master switch for JEV judgment features. The string `false` forces the deterministic fallback. |

The OpenRouter key comes from the runtime environment, the same way the other provider keys do. A missing key keeps deterministic review working and does not read a key file from disk.

---

## 4. Non-Blocking Resilience & Fallbacks

JEV is strictly non-blocking:
1. **Network or Timeout Failures**: If OpenRouter times out or fails with an HTTP error, the system automatically falls back to deterministic heuristic algorithms.
2. **Missing Key**: If no API key is provided, the application runs fully functional deterministic checks.
3. **No Crashes**: Chat requests and document tools never crash due to a JEV service interruption.
4. **Header Transparency**: All responses declare whether JEV was used or whether a fallback occurred (`x-judgment-used`, `x-judgment-fallback`).

---

## 5. Testing Strategy

1. **Deterministic Unit Tests**: Validate policy definitions, scoring boundaries, schema parsing, and key resolution.
2. **Representative Fixture Tests**: Verify evaluation accuracy against real document archetypes:
   - Well-structured guides with verification steps -> `ACCEPT`
   - Procedural steps lacking prerequisites -> `REVISE` / Missing Prerequisites
   - Unlabeled buttons and ambiguous placeholders -> Ambiguity flagged
   - Query sufficiency matching -> `SUFFICIENT` vs `INSUFFICIENT`
3. **Endpoint Integration Tests**: Verify `/api/judge` response envelopes, CSRF enforcement, and error codes.
