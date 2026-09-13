# Mermaid Syntax & Renderer Troubleshooting Guide

## The Problem: Mermaid Error 400 / SyntaxError

When rendering diagrams in markdown artifacts, previewers, or GitHub, Mermaid may throw an error such as:

```text
Mermaid renderer unavailable
Error 400: SyntaxError: Parse error on line 23:
...t" --> J[Respondent (Sarah Duterte)]
-----------------------^
Expecting 'SQE', 'DOUBLECIRCLEEND', 'PE', '-)', 'STADIUMEND', 'SUBROUTINEEND', 'PIPE', 'CYLINDEREND', 'DIAMOND_STOP', 'TAGEND', 'TRAPEND', 'INVTRAPEND', 'UNICODE_TEXT', 'TEXT', 'TAGSTA
```

---

## Root Cause

In Mermaid diagram syntax:
- `[...]` defines a rectangular node: `A[Text]`
- `(...)` defines a rounded node: `A(Text)`
- `([ ... ])` defines a stadium shape
- `[[ ... ]]` defines a subroutine shape
- `[( ... )]` defines a cylinder shape
- `(( ... ))` defines a circle shape

When an unquoted label inside square brackets contains parentheses `()`, e.g.:
```mermaid
%% ❌ INVALID - Causes SyntaxError
graph TD
    A --> J[Respondent (Sarah Duterte)]
```

Mermaid's tokenizer encounters the open parenthesis `(` while already parsing square brackets. It interprets `(` as a nested shape delimiter rather than plain text, expecting one of the closing tokens (`SQE`, `DOUBLECIRCLEEND`, `STADIUMEND`, etc.), and fails with a `SyntaxError (Error 400)`.

---

## The Solution: Always Quote Labels with Special Characters

Enclose the label inside double quotes `""`:

```mermaid
%% ✅ VALID
graph TD
    A --> J["Respondent (Sarah Duterte)"]
```

---

## Common Gotchas and Best Practice Rules

| Pattern | ❌ Broken Syntax | ✅ Fixed Syntax |
|---|---|---|
| **Parentheses in labels** | `A[User (Admin)]` | `A["User (Admin)"]` |
| **Colons or semicolons** | `B[Status: Pending]` | `B["Status: Pending"]` |
| **Brackets in labels** | `C[Batch [v1.0]]` | `C["Batch [v1.0]"]` |
| **Curved braces** | `D[Config {prod}]` | `D["Config {prod}"]` |
| **Quotes inside label** | `E[User "VIP" Tier]` | `E["User 'VIP' Tier"]` or `E["User #quot;VIP#quot; Tier"]` |
| **Line breaks** | `F[Line 1 \n Line 2]` | `F["Line 1<br/>Line 2"]` |
| **Edge labels with parens** | `A -->|Step (1)| B` | `A -->|"Step (1)"| B` |
| **Node IDs with spaces** | `My Node[Text]` | `MyNode["Text"]` or `my_node["Text"]` |

---

## Recommended Template

Use `flowchart TD` (modern parser) instead of `graph TD`, and keep node IDs alphanumeric:

```mermaid
flowchart TD
    startNode["Start Process"]
    inputNode["Input Data (User Payload)"]
    evalNode{"Is Valid?"}
    actionA["Success: Proceed (Step 1)"]
    actionB["Error: Terminate (400)"]

    startNode --> inputNode
    inputNode --> evalNode
    evalNode -->|"Condition: Yes"| actionA
    evalNode -->|"Condition: No"| actionB
```
