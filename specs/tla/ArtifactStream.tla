-------------------------- MODULE ArtifactStream --------------------------
(***************************************************************************)
(* The streaming `<artifact>` tag state machine (mirror of                 *)
(* `tw_verified_core::artifact::step`). The scanner feeds one classified   *)
(* tag event at a time: Other, Open, OpenSelfClosing or Close. Any stream  *)
(* of up to MaxLen events is explored.                                     *)
(*                                                                         *)
(* `nest` is a ghost: the number of artifact tags currently open, counted  *)
(* by a rule that does not look at the machine's state: an Open raises it, *)
(* a Close lowers it unless it is already 0 (a stray close outside any     *)
(* artifact). The machine must track it exactly: Normal <=> nest = 0 and   *)
(* Body(d) <=> nest = d + 1, so `depth` can neither underflow nor stick,   *)
(* and an artifact is emitted exactly when the nest returns to 0.          *)
(*                                                                         *)
(* A top-level self-closing tag also raises `nest` (the scanner treats it  *)
(* as the start of a body); self-closing tags nested inside are inert.     *)
(*                                                                         *)
(* usize saturation of `depth` is not modelled here (it needs 2^64 nested  *)
(* opens); it is covered by Kani and by the Lean/Verus proofs.             *)
(***************************************************************************)
EXTENDS Naturals

CONSTANT MaxLen    \* maximum stream length explored

Events == {"other", "open", "selfclose", "close"}

VARIABLES mode,      \* "normal" | "body"
          depth,     \* extra nested artifact tags inside the body
          emitted,   \* artifacts emitted so far
          begun,     \* outermost artifacts begun so far
          nest,      \* ghost: independent count of open artifact tags
          len,       \* events consumed
          lastAction \* "continue" | "begin" | "emit"

vars == <<mode, depth, emitted, begun, nest, len, lastAction>>

TypeOK ==
    /\ mode \in {"normal", "body"}
    /\ depth \in 0..MaxLen
    /\ emitted \in 0..MaxLen /\ begun \in 0..MaxLen
    /\ nest \in 0..MaxLen /\ len \in 0..MaxLen
    /\ lastAction \in {"continue", "begin", "emit"}

Init ==
    /\ mode = "normal" /\ depth = 0 /\ emitted = 0 /\ begun = 0
    /\ nest = 0 /\ len = 0 /\ lastAction = "continue"

\* Ghost counter update, independent of the machine.
NestAfter(ev) ==
    IF ev = "open" THEN nest + 1
    ELSE IF ev = "selfclose" /\ nest = 0 THEN 1   \* top-level self-closing tag opens a body
    ELSE IF ev = "close" /\ nest > 0 THEN nest - 1
    ELSE nest

\* `step` from the Rust kernel.
Feed(ev) ==
    /\ len < MaxLen
    /\ len' = len + 1
    /\ nest' = NestAfter(ev)
    /\ IF mode = "normal" THEN
           IF ev \in {"open", "selfclose"} THEN
               /\ mode' = "body" /\ depth' = 0
               /\ lastAction' = "begin" /\ begun' = begun + 1
               /\ UNCHANGED emitted
           ELSE
               /\ UNCHANGED <<mode, depth, emitted, begun>>
               /\ lastAction' = "continue"
       ELSE
           IF ev = "open" THEN
               /\ depth' = depth + 1
               /\ UNCHANGED <<mode, emitted, begun>>
               /\ lastAction' = "continue"
           ELSE IF ev = "close" THEN
               IF depth = 0 THEN
                   /\ mode' = "normal" /\ UNCHANGED depth
                   /\ emitted' = emitted + 1 /\ UNCHANGED begun
                   /\ lastAction' = "emit"
               ELSE
                   /\ depth' = depth - 1
                   /\ UNCHANGED <<mode, emitted, begun>>
                   /\ lastAction' = "continue"
           ELSE
               /\ UNCHANGED <<mode, depth, emitted, begun>>
               /\ lastAction' = "continue"

Next == (\E ev \in Events : Feed(ev)) \/ (len = MaxLen /\ UNCHANGED vars)

Spec == Init /\ [][Next]_vars

(**************************** invariants ***********************************)

\* The machine tracks the independent nesting count exactly.
TracksNesting ==
    /\ (mode = "normal") => (nest = 0 /\ depth = 0)
    /\ (mode = "body")   => (nest = depth + 1)

\* Every emit pairs with exactly one earlier begin; at most one artifact is
\* open at the outermost level, and "body" means exactly that one is open.
EmitPairing ==
    /\ emitted <= begun
    /\ begun <= emitted + 1
    /\ (mode = "body") <=> (begun = emitted + 1)

\* Emit happens only on the close that brings the nest back to 0 (the
\* ghost is already updated in the same step).
EmitOnlyAtZero == (lastAction = "emit") => (nest = 0 /\ mode = "normal")

\* A stream can never emit more artifacts than it has events.
EmitBounded == emitted <= len

\* Whenever the nest is back to 0 every begun artifact has been emitted: no
\* artifact is lost, and nested tags never emit early (EmitOnlyAtZero).
NoLostArtifact == (nest = 0 /\ mode = "normal") => (emitted = begun)

=============================================================================
