/-
TW-MATH-01..03: theorems about the `<artifact>` state machine and canonical kinds.
Hand-written; sorry-free, axiom-free (see `scripts/verify-formal.sh`).
-/
import TwTheorems

open Aeneas Aeneas.Std Result ControlFlow Error
open TwVerifiedCore

namespace TwArtifactTheorems
open TwTheorems

theorem usize_max_val : (core.num.Usize.MAX).val = Usize.max := by
  simp [core.num.Usize.MAX]

/-- Contract of one transition. -/
theorem step_spec (s : artifact.State) (e : artifact.TagEvent) :
    artifact.step s e ⦃ (s', a) =>
      -- an artifact is emitted exactly when the outermost tag closes
      (a = artifact.Action.Emit → s = artifact.State.Body 0#usize ∧
          e = artifact.TagEvent.Close ∧ s' = artifact.State.Normal) ∧
      (s = artifact.State.Body 0#usize → e = artifact.TagEvent.Close →
          a = artifact.Action.Emit ∧ s' = artifact.State.Normal) ∧
      -- an artifact begins only from Normal on an opening tag
      (a = artifact.Action.Begin → s = artifact.State.Normal ∧
          (e = artifact.TagEvent.Open ∨ e = artifact.TagEvent.OpenSelfClosing) ∧
          s' = artifact.State.Body 0#usize) ∧
      (s = artifact.State.Normal → (e = artifact.TagEvent.Open ∨
          e = artifact.TagEvent.OpenSelfClosing) → a = artifact.Action.Begin) ∧
      -- depth moves by at most one per event (no jumps, no underflow)
      (∀ d, s = artifact.State.Body d →
          s' = artifact.State.Normal ∨
          ∃ d', s' = artifact.State.Body d' ∧ d'.val ≤ d.val + 1 ∧ d.val ≤ d'.val + 1) ⦄ := by
  cases s with
  | Normal =>
    cases e <;> simp [artifact.step]
  | Body d =>
    cases e
    · simp [artifact.step]
    · unfold artifact.step
      simp only
      by_cases h : d = core.num.Usize.MAX
      · simp [h]
      · simp only [h, ↓reduceIte]
        have hne : d.val ≠ (core.num.Usize.MAX).val := fun h' => h (UScalar.eq_of_val_eq h')
        have := usize_max_val
        have hb := d.hBounds
        step as ⟨i, hi⟩
        simp
        omega
    · simp [artifact.step]
    · unfold artifact.step
      simp only
      by_cases h : d = 0#usize
      · simp [h]
      · simp only [h, ↓reduceIte]
        have : d.val ≠ 0 := by intro h'; exact h (UScalar.eq_of_val_eq (by simpa using h'))
        step as ⟨i, hi⟩
        simp
        omega

/-- `step` is total: every state/event pair has exactly one outcome. -/
theorem step_total (s : artifact.State) (e : artifact.TagEvent) :
    ∃ r, artifact.step s e = ok r :=
  spec_total (WP.spec_mono (step_spec s e) (fun _ _ => trivial))

/-- The stream loop: total, and each event emits at most one artifact. -/
@[step]
theorem run_loop_spec (events : Slice artifact.TagEvent) (st : artifact.State)
    (emitted i : Std.Usize) (hi : i.val ≤ events.length) :
    artifact.run_loop events st emitted i ⦃ (_, n) =>
      emitted.val ≤ n.val ∧ n.val ≤ emitted.val + (events.length - i.val) ⦄ := by
  unfold artifact.run_loop
  apply loop.spec_decr_nat
    (measure := fun (_, _, i1) => events.length - i1.val)
    (inv := fun (_, e1, i1) =>
      i1.val ≤ events.length ∧ emitted.val ≤ e1.val ∧
        e1.val + (events.length - i1.val) ≤ emitted.val + (events.length - i.val))
  · rintro ⟨st1, e1, i1⟩ ⟨hi1, he1, hb1⟩
    unfold artifact.run_loop.body
    by_cases hlt : i1 < Slice.len events
    · simp only [hlt, ↓reduceIte]
      have hlt' : i1.val < events.length := by
        simpa [Slice.len, Slice.length, UScalar.lt_equiv] using hlt
      step as ⟨te, hte⟩
      step with step_spec st1 te
      rw [act_eq_spec]
      simp only [bind_ok]
      have hmaxv := usize_max_val
      have hb := e1.hBounds
      by_cases hemit : action = artifact.Action.Emit
      · simp only [hemit, decide_true, ↓reduceIte]
        by_cases hmx : e1 < core.num.Usize.MAX
        · simp only [hmx, ↓reduceIte]
          step as ⟨e2, he2⟩
          step as ⟨i2, hi2⟩
          simp
          refine ⟨?_, ?_, ?_, ?_⟩ <;> scalar_tac
        · simp only [hmx, ↓reduceIte]
          step as ⟨i2, hi2⟩
          simp
          refine ⟨?_, ?_, ?_, ?_⟩ <;> scalar_tac
      · simp only [hemit, decide_false, Bool.false_eq_true, ↓reduceIte]
        step as ⟨i2, hi2⟩
        simp
        refine ⟨?_, ?_, ?_, ?_⟩ <;> scalar_tac
    · simp only [hlt, ↓reduceIte]
      have : i1.val = events.length := by
        have : ¬ i1.val < events.length := by
          intro h; apply hlt; simpa [Slice.len, Slice.length, UScalar.lt_equiv] using h
        omega
      simp
      scalar_tac
  · simp only
    omega

/-- `run` on the empty stream emits nothing and stays `Normal`. -/
theorem run_nil (events : Slice artifact.TagEvent) (h : events.length = 0) :
    artifact.run events ⦃ (_, n) => n.val = 0 ⦄ := by
  unfold artifact.run
  have := run_loop_spec events artifact.State.Normal 0#usize 0#usize (by simp)
  apply WP.spec_mono this
  rintro ⟨s, n⟩ ⟨h1, h2⟩
  have h0 : (0#usize).val = 0 := by simp
  rw [h0] at h1 h2
  show n.val = 0
  simp only [Slice.length] at h h2
  omega

/-- `run` emits at most one artifact per event. -/
theorem run_emits_at_most_one_per_event (events : Slice artifact.TagEvent) :
    artifact.run events ⦃ (_, n) => n.val ≤ events.length ⦄ := by
  unfold artifact.run
  have := run_loop_spec events artifact.State.Normal 0#usize 0#usize (by simp)
  apply WP.spec_mono this
  rintro ⟨s, n⟩ ⟨h1, h2⟩
  have h0 : (0#usize).val = 0 := by simp
  rw [h0] at h1 h2
  show n.val ≤ events.length
  simp only [Slice.length] at h2 ⊢
  omega

/-! ## TW-MATH-03: canonical kinds -/

macro "kind_tac" : tactic => `(tactic| (unfold artifact.kind_of_spelling; split <;>
  first | rfl | (exfalso; rename_i h; revert h; decide) |
    (exfalso; rename_i h; exact h rfl) |
    (exfalso; rename_i h1 h2 h3 h4 h5 h6 h7 h8 h9 h10 h11 h12 h13 h14 h15 h16 h17 h18 h19 h20 h21 h22 h23 h24 h25 h26 h27 h28 h29 h30 h31 h32 h33 h34; first | exact h1 rfl | exact h2 rfl | exact h3 rfl | exact h4 rfl | exact h5 rfl | exact h6 rfl | exact h7 rfl | exact h8 rfl | exact h9 rfl | exact h10 rfl | exact h11 rfl | exact h12 rfl | exact h13 rfl | exact h14 rfl | exact h15 rfl | exact h16 rfl | exact h17 rfl | exact h18 rfl | exact h19 rfl | exact h20 rfl | exact h21 rfl | exact h22 rfl | exact h23 rfl | exact h24 rfl | exact h25 rfl | exact h26 rfl | exact h27 rfl | exact h28 rfl | exact h29 rfl | exact h30 rfl | exact h31 rfl | exact h32 rfl | exact h33 rfl | exact h34 rfl)))

/-- The canonical id of a kind resolves back to that kind. -/
theorem kind_spelling_canonical (k : artifact.Kind) :
    ∃ i, artifact.canonical_id k = ok i ∧ artifact.kind_of_spelling i = ok (some k) := by
  cases k
  all_goals first
    | (refine ⟨0#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨1#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨2#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨3#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨4#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨5#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨6#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨7#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨8#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨9#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨10#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨11#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨12#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨13#u8, rfl, ?_⟩; kind_tac)
    | (refine ⟨14#u8, rfl, ?_⟩; kind_tac)

/-- Resolving the canonical spelling of any kind gives that kind back
    (so normalising twice equals normalising once). -/
theorem kind_roundtrip (k : artifact.Kind) :
    (do let id ← artifact.canonical_id k; artifact.kind_of_spelling id)
      = ok (some k) := by
  obtain ⟨i, h1, h2⟩ := kind_spelling_canonical k
  rw [h1, bind_ok, h2]

/-- `normalize_kind` is the identity on canonical kinds, hence idempotent. -/
theorem normalize_kind_id (k : artifact.Kind) : artifact.normalize_kind k = ok k := by
  obtain ⟨i, h1, h2⟩ := kind_spelling_canonical k
  unfold artifact.normalize_kind
  rw [h1, bind_ok, h2, bind_ok]

theorem normalize_kind_idempotent (k : artifact.Kind) :
    (do let a ← artifact.normalize_kind k; artifact.normalize_kind a) = ok k := by
  simp [normalize_kind_id]

/-- Canonical ids are distinct, so canonical spellings never collide. -/
theorem canonical_id_injective (a b : artifact.Kind)
    (h : artifact.canonical_id a = artifact.canonical_id b) : a = b := by
  cases a <;> cases b <;> simp_all [artifact.canonical_id]

/-- Ids beyond the table are rejected rather than guessed. -/
theorem kind_of_spelling_unknown (id : Std.U8) (h : 34 ≤ id.val) :
    artifact.kind_of_spelling id = ok none := by
  unfold artifact.kind_of_spelling
  split <;> first | rfl | (exfalso; revert h; decide +kernel) | (exfalso; rename_i hh; simp [UScalar.ext_iff] at hh; omega) | skip

end TwArtifactTheorems
