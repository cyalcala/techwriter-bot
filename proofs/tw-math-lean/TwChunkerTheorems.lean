/-
TW-MATH-04: theorems about the chunk-window arithmetic.
Hand-written; sorry-free, axiom-free (see `scripts/verify-formal.sh`).
-/
import TwTheorems
import Mathlib.Tactic.Ring
import Mathlib.Tactic.Linarith

open Aeneas Aeneas.Std Result ControlFlow Error
open TwVerifiedCore

namespace TwChunkerTheorems
open TwTheorems

/-- Invalid parameters give zero windows. -/
theorem window_count_invalid (len size overlap : Std.Usize)
    (h : size.val = 0 ∨ size.val ≤ overlap.val) :
    chunker.window_count len size overlap = ok 0#usize := by
  unfold chunker.window_count chunker.params_valid
  rcases h with h | h
  · have : ¬ (size > 0#usize) := by scalar_tac
    simp [this]
  · by_cases hs : size > 0#usize
    · have : ¬ (overlap < size) := by scalar_tac
      simp [hs, this]
    · simp [hs]

theorem window_count_zero_len (size overlap : Std.Usize) :
    chunker.window_count 0#usize size overlap = ok 0#usize := by
  unfold chunker.window_count chunker.params_valid
  by_cases hs : size > 0#usize
  · by_cases ho : overlap < size <;> simp [hs, ho]
  · simp [hs]

/-- Number of windows for valid parameters and non-empty input. With `k = n - 1`:
    the last window reaches `len`, its start is inside the input, and the window
    before it does not already reach `len` (so there is no empty/duplicate tail). -/
theorem window_count_spec (len size overlap : Std.Usize)
    (hv : 0 < size.val) (ho : overlap.val < size.val) (hl : 0 < len.val) :
    chunker.window_count len size overlap ⦃ n =>
      ∃ k, n.val = k + 1 ∧
        len.val ≤ k * (size.val - overlap.val) + size.val ∧
        k * (size.val - overlap.val) < len.val ∧
        (0 < k → (k - 1) * (size.val - overlap.val) + size.val < len.val) ⦄ := by
  unfold chunker.window_count chunker.params_valid
  have hsz : size > 0#usize := by scalar_tac
  have hov : overlap < size := by scalar_tac
  have hlen0 : ¬ (len = 0#usize) := by
    intro h; subst h; simp at hl
  simp only [hsz, hov, ↓reduceIte, bind_ok, hlen0]
  by_cases hle : len ≤ size
  · simp only [hle, ↓reduceIte]
    simp only [decide_true, ↓reduceIte, WP.spec_ok]
    refine ⟨0, ?_, ?_, ?_, ?_⟩ <;> scalar_tac
  · simp only [hle, ↓reduceIte]
    have hlt : size.val < len.val := by scalar_tac
    simp only [decide_true, ↓reduceIte]
    step as ⟨s, hs⟩
    step as ⟨rem, hrem⟩
    have hs0 : 0 < s.val := by omega
    step as ⟨q, hq⟩
    step as ⟨r, hr⟩
    have hdm : s.val * q.val + r.val = rem.val := by
      rw [hq, hr]; exact Nat.div_add_mod rem.val s.val
    have hrs : r.val < s.val := by rw [hr]; exact Nat.mod_lt _ hs0
    have hlm : len.val ≤ Usize.max := by scalar_tac
    have hs' : s.val = size.val - overlap.val := hs
    have hqrem : q.val ≤ rem.val := by rw [hq]; exact Nat.div_le_self _ _
    have hone : (1#usize).val = 1 := by simp
    have hmax2 : 2 ≤ Usize.max := by scalar_tac
    have hmul : s.val * q.val = q.val * s.val := Nat.mul_comm _ _
    by_cases hr0 : r = 0#usize
    · have hr0' : r.val = 0 := by rw [hr0]; rfl
      simp only [hr0, ↓reduceIte, bind_ok]
      have hc1 : (1#usize).val + q.val ≤ Usize.max := by omega
      step as ⟨i1, hi1⟩
      have hc2 : i1.val + (0#usize).val ≤ Usize.max := by simp; try omega
      step as ⟨n, hn⟩
      refine ⟨q.val, by simp at hn; omega, ?_, ?_, ?_⟩
      · rw [← hs']; omega
      · rw [← hs']; omega
      · intro hk
        rw [← hs']
        obtain ⟨m, hm⟩ : ∃ m, q.val = m + 1 := ⟨q.val - 1, by omega⟩
        have e1 : (q.val - 1) * s.val = m * s.val := by rw [hm]; simp
        have e4 : s.val * q.val = m * s.val + s.val := by rw [hm]; ring
        omega
    · have hr1 : 1 ≤ r.val := by
        by_contra hcon
        apply hr0
        apply UScalar.eq_of_val_eq
        have : r.val = 0 := by omega
        rw [this]; rfl
      have hs2 : 2 ≤ s.val := by omega
      have hq2 : 2 * q.val ≤ rem.val := by
        have := Nat.mul_le_mul_right q.val hs2
        omega
      simp only [hr0, ↓reduceIte, bind_ok]
      have hc1 : (1#usize).val + q.val ≤ Usize.max := by omega
      step as ⟨i1, hi1⟩
      have hc2 : i1.val + (1#usize).val ≤ Usize.max := by omega
      step as ⟨n, hn⟩
      have e2 : (q.val + 1) * s.val = q.val * s.val + s.val := Nat.succ_mul q.val s.val
      refine ⟨q.val + 1, by omega, ?_, ?_, ?_⟩
      · rw [← hs']; omega
      · rw [← hs']; omega
      · intro _
        rw [← hs']
        have e3 : q.val + 1 - 1 = q.val := by omega
        rw [e3]
        omega

/-- Shape of the `i`-th window. With `n` windows and stride `s = size - overlap`:
    it starts at `i*s`, is non-empty, stays inside the input, is at most `size`
    long; every non-last window is exactly `size` long (so the next one starts
    inside it: no gaps, overlap exactly `overlap`); the last window ends at `len`. -/
theorem window_at_spec (len size overlap i n : Std.Usize)
    (hv : 0 < size.val) (ho : overlap.val < size.val) (hl : 0 < len.val)
    (hn : chunker.window_count len size overlap = ok n) (hi : i.val < n.val) :
    chunker.window_at len size overlap i ⦃ (a, b) =>
      a.val = i.val * (size.val - overlap.val) ∧
      a.val < b.val ∧ b.val ≤ len.val ∧ b.val - a.val ≤ size.val ∧
      (i.val + 1 < n.val → b.val = a.val + size.val) ∧
      (i.val + 1 = n.val → b.val = len.val) ⦄ := by
  have hc := window_count_spec len size overlap hv ho hl
  rw [hn] at hc
  simp only [WP.spec_ok] at hc
  obtain ⟨k, hk, hk1, hk2, hk3⟩ := hc
  have hge : ¬ (i >= n) := by scalar_tac
  unfold chunker.window_at
  rw [hn]
  simp only [bind_ok, hge, ↓reduceIte]
  have hlm : len.val ≤ Usize.max := by scalar_tac
  have hik : i.val ≤ k := by omega
  have hsv : 0 < size.val - overlap.val := by omega
  step as ⟨s, hs⟩
  have hmono : i.val * s.val ≤ k * s.val := Nat.mul_le_mul_right _ hik
  have hsl : s.val = size.val - overlap.val := hs
  rw [← hsl] at hk1 hk2 hk3
  have hstart_lt : i.val * s.val < len.val := by omega
  step as ⟨start, hst⟩
  step as ⟨rest, hrest⟩
  by_cases hsz : size ≥ rest
  · simp only [hsz, ↓reduceIte, WP.spec_ok]
    have hsz' : size.val ≥ rest.val := by scalar_tac
    have hlast : i.val = k := by
      by_contra hne
      have hlt : i.val + 1 ≤ k := by omega
      have h1 : (i.val) * s.val + s.val ≤ k * s.val := by
        calc i.val * s.val + s.val = (i.val + 1) * s.val := by ring
          _ ≤ k * s.val := Nat.mul_le_mul_right _ hlt
      have h2 : (k - 1) * s.val ≥ i.val * s.val := Nat.mul_le_mul_right _ (by omega)
      have := hk3 (by omega)
      omega
    rw [← hsl]
    refine ⟨?_, ?_, ?_, ?_, ?_, ?_⟩ <;> first | omega | (intro h; omega)
  · simp only [hsz, ↓reduceIte]
    have hsz' : size.val < rest.val := by scalar_tac
    step as ⟨e, he⟩
    have hnotlast : i.val < k := by
      by_contra hne
      have : i.val = k := by omega
      rw [this] at hst
      omega
    rw [← hsl]
    refine ⟨?_, ?_, ?_, ?_, ?_, ?_⟩ <;> first | omega | (intro h; omega)

/-! ## Adaptive step helpers -/

/-- `next_start` makes strict progress, never skips bytes, and keeps exactly
    `overlap` bytes of context when the window is longer than `overlap`. This is
    the fix for the TypeScript stall at `end - start == overlap`. -/
theorem next_start_spec (start e overlap : Std.Usize) :
    chunker.next_start start e overlap ⦃ r =>
      (start.val < e.val → start.val < r.val ∧ r.val ≤ e.val) ∧
      (start.val < e.val → overlap.val < e.val - start.val → r.val = e.val - overlap.val) ∧
      (start.val < e.val → e.val - start.val ≤ overlap.val → r.val = e.val) ∧
      (e.val ≤ start.val → r.val = e.val) ⦄ := by
  unfold chunker.next_start
  by_cases h : e > start
  · simp only [h, ↓reduceIte]
    step as ⟨d, hd⟩
    by_cases hd2 : d > overlap
    · simp only [hd2, ↓reduceIte]
      step as ⟨r, hr⟩
      refine ⟨?_, ?_, ?_, ?_⟩ <;> intros <;> scalar_tac
    · simp only [hd2, ↓reduceIte, WP.spec_ok]
      refine ⟨?_, ?_, ?_, ?_⟩ <;> intros <;> scalar_tac
  · simp only [h, ↓reduceIte, WP.spec_ok]
    refine ⟨?_, ?_, ?_, ?_⟩ <;> intros <;> scalar_tac

/-- Loop invariant of `choose_end`: stays in `(start, hard_end]` (when that is
    non-empty) and is either the fallback `hard_end` or an actual cut. -/
@[step]
theorem choose_end_loop_spec (start hard_end : Std.Usize) (cuts : Slice Std.Usize)
    (best i : Std.Usize) (hi : i.val ≤ cuts.length)
    (hb1 : best.val ≤ hard_end.val) (hb2 : start.val < hard_end.val → start.val < best.val)
    (hb3 : best = hard_end ∨ ∃ j : Nat, cuts.val[j]? = some best) :
    chunker.choose_end_loop start hard_end cuts best i ⦃ r =>
      r.val ≤ hard_end.val ∧ (start.val < hard_end.val → start.val < r.val) ∧
      (r = hard_end ∨ ∃ j : Nat, cuts.val[j]? = some r) ⦄ := by
  unfold chunker.choose_end_loop
  apply loop.spec_decr_nat
    (measure := fun (_, i1) => cuts.length - i1.val)
    (inv := fun (b1, i1) =>
      i1.val ≤ cuts.length ∧ b1.val ≤ hard_end.val ∧
      (start.val < hard_end.val → start.val < b1.val) ∧
      (b1 = hard_end ∨ ∃ j : Nat, cuts.val[j]? = some b1))
  · rintro ⟨b1, i1⟩ ⟨hi1, h1, h2, h3⟩
    unfold chunker.choose_end_loop.body
    by_cases hlt : i1 < Slice.len cuts
    · simp only [hlt, ↓reduceIte]
      have hlt' : i1.val < cuts.length := by
        simpa [Slice.len, Slice.length, UScalar.lt_equiv] using hlt
      step as ⟨c, hc⟩
      have hcmem : cuts.val[i1.val]? = some c := by
        rw [hc]; simp [List.getElem?_eq_getElem (show i1.val < cuts.val.length from hlt')]
      by_cases hc1 : c > start
      · by_cases hc2 : c ≤ hard_end
        · simp only [hc1, hc2, ↓reduceIte, bind_ok]
          step as ⟨i2, hi2⟩
          refine ⟨?_, ?_, ?_, ?_, ?_⟩
          · omega
          · scalar_tac
          · intro _; scalar_tac
          · right; exact ⟨i1.val, hcmem⟩
          · omega
        · simp only [hc1, hc2, ↓reduceIte, bind_ok]
          step as ⟨i2, hi2⟩
          refine ⟨?_, h1, h2, h3, ?_⟩ <;> omega
      · simp only [hc1, ↓reduceIte, bind_ok]
        step as ⟨i2, hi2⟩
        refine ⟨?_, h1, h2, h3, ?_⟩ <;> omega
    · simp only [hlt, ↓reduceIte, WP.spec_ok]
      exact ⟨h1, h2, h3⟩
  · exact ⟨hi, hb1, hb2, hb3⟩

/-- `choose_end` stays within `(start, hard_end]` and returns either `hard_end`
    or one of the supplied cuts. -/
theorem choose_end_spec (start hard_end : Std.Usize) (cuts : Slice Std.Usize) :
    chunker.choose_end start hard_end cuts ⦃ r =>
      r.val ≤ hard_end.val ∧ (start.val < hard_end.val → start.val < r.val) ∧
      (r = hard_end ∨ ∃ j : Nat, cuts.val[j]? = some r) ⦄ := by
  unfold chunker.choose_end
  apply choose_end_loop_spec
  · simp
  · exact le_refl _
  · intro h; exact h
  · left; rfl

/-- The builder loop: every slot `k < n` holds exactly `window_at k`. -/
theorem chunk_windows_loop_spec (len size overlap n : Std.Usize)
    (out : alloc.vec.Vec (Std.Usize × Std.Usize)) (i : Std.Usize)
    (hv : 0 < size.val) (ho : overlap.val < size.val) (hl : 0 < len.val)
    (hn : chunker.window_count len size overlap = ok n)
    (hi : i.val ≤ n.val) (hlen : out.val.length = i.val)
    (hpre : ∀ k : Std.Usize, k.val < i.val → ∃ a b,
      chunker.window_at len size overlap k = ok (a, b) ∧ out.val[k.val]? = some (a, b)) :
    chunker.chunk_windows_loop len size overlap n out i ⦃ out' =>
      out'.val.length = n.val ∧
      ∀ k : Std.Usize, k.val < n.val → ∃ a b,
        chunker.window_at len size overlap k = ok (a, b) ∧ out'.val[k.val]? = some (a, b) ⦄ := by
  unfold chunker.chunk_windows_loop
  apply loop.spec_decr_nat
    (measure := fun (_, i1) => n.val - i1.val)
    (inv := fun (o1, i1) =>
      i1.val ≤ n.val ∧ o1.val.length = i1.val ∧
      ∀ k : Std.Usize, k.val < i1.val → ∃ a b,
        chunker.window_at len size overlap k = ok (a, b) ∧ o1.val[k.val]? = some (a, b))
  · rintro ⟨o1, i1⟩ ⟨hi1, hl1, hp1⟩
    unfold chunker.chunk_windows_loop.body
    by_cases hlt : i1 < n
    · simp only [hlt, ↓reduceIte]
      have hlt' : i1.val < n.val := by scalar_tac
      obtain ⟨p, hp⟩ := spec_total (window_at_spec len size overlap i1 n hv ho hl hn hlt')
      rw [hp]
      simp only [bind_ok]
      have hnmax : n.val ≤ Usize.max := by scalar_tac
      have hpush : o1.val.length < Usize.max := by omega
      step as ⟨o2, ho2⟩
      step as ⟨i2, hi2⟩
      refine ⟨?_, ?_, ?_, ?_⟩
      · omega
      · rw [ho2]; simp; omega
      · intro k hk
        by_cases hk1 : k.val < i1.val
        · obtain ⟨a, b, h1, h2⟩ := hp1 k hk1
          refine ⟨a, b, h1, ?_⟩
          rw [ho2, List.getElem?_append_left (by omega)]; exact h2
        · have hki : k = i1 := by
            apply UScalar.eq_of_val_eq; omega
          subst hki
          refine ⟨p.1, p.2, by rw [hp], ?_⟩
          rw [ho2, List.getElem?_append_right (by omega)]
          simp [hl1]
      · omega
    · simp only [hlt, ↓reduceIte, WP.spec_ok]
      have : i1.val = n.val := by scalar_tac
      refine ⟨by omega, ?_⟩
      intro k hk
      exact hp1 k (by omega)
  · exact ⟨hi, hlen, hpre⟩

/-- Facts about window `j` (a `Nat` index below `n`), in one place. -/
theorem window_facts (len size overlap n : Std.Usize)
    (hv : 0 < size.val) (ho : overlap.val < size.val) (hl : 0 < len.val)
    (hn : chunker.window_count len size overlap = ok n) (j : Nat) (hj : j < n.val) :
    ∃ k : Std.Usize, k.val = j ∧ ∃ a b, chunker.window_at len size overlap k = ok (a, b) ∧
      a.val = j * (size.val - overlap.val) ∧
      a.val < b.val ∧ b.val ≤ len.val ∧ b.val - a.val ≤ size.val ∧
      (j + 1 < n.val → b.val = a.val + size.val) ∧
      (j + 1 = n.val → b.val = len.val) := by
  have hnb : n.val ≤ Usize.max := by scalar_tac
  have hnb2 := n.hBounds
  let k : Std.Usize := Std.UScalar.ofNatCore j (by omega)
  have hk : k.val = j := by simp [k, Std.UScalar.ofNatCore_val_eq]
  have hspec := window_at_spec len size overlap k n hv ho hl hn (by omega)
  obtain ⟨⟨a, b⟩, hab⟩ := spec_total hspec
  rw [hab] at hspec
  simp only [WP.spec_ok] at hspec
  refine ⟨k, hk, a, b, hab, ?_⟩
  rw [hk] at hspec
  exact hspec

/-- **Chunker theorem (TW-MATH-04).** For valid parameters (`size > 0`,
    `overlap < size`) and non-empty input, `chunk_windows` returns windows that
    (A) lie inside `0..len`, are non-empty and at most `size` long;
    (B) have strictly increasing starts, no gaps, and overlap exactly `overlap`;
    (C) start at 0 and end at `len`;
    (D) cover every position of `0..len`. -/
theorem chunk_windows_correct (len size overlap : Std.Usize)
    (hv : 0 < size.val) (ho : overlap.val < size.val) (hl : 0 < len.val) :
    chunker.chunk_windows len size overlap ⦃ v =>
      -- (A)
      (∀ (k : Nat) (a b : Std.Usize), v.val[k]? = some (a, b) →
        a.val < b.val ∧ b.val ≤ len.val ∧ b.val - a.val ≤ size.val) ∧
      -- (B)
      (∀ (k : Nat) (a b a' b' : Std.Usize), v.val[k]? = some (a, b) →
        v.val[k + 1]? = some (a', b') →
        a.val < a'.val ∧ a'.val ≤ b.val ∧ b.val - a'.val = overlap.val) ∧
      -- (C)
      (∃ b, v.val[0]? = some (0#usize, b)) ∧
      (∃ a, v.val[v.val.length - 1]? = some (a, len)) ∧
      -- (D)
      (∀ p : Nat, p < len.val → ∃ (k : Nat) (a b : Std.Usize),
        v.val[k]? = some (a, b) ∧ a.val ≤ p ∧ p < b.val) ⦄ := by
  unfold chunker.chunk_windows
  obtain ⟨n, hn⟩ := spec_total (window_count_spec len size overlap hv ho hl)
  rw [hn]
  simp only [bind_ok]
  have hc := window_count_spec len size overlap hv ho hl
  rw [hn] at hc
  simp only [WP.spec_ok] at hc
  obtain ⟨kk, hkk, hk1, hk2, hk3⟩ := hc
  have hloop := chunk_windows_loop_spec len size overlap n
    (alloc.vec.Vec.new (Std.Usize × Std.Usize)) 0#usize hv ho hl hn (by simp)
    (by simp) (by intro k hk; simp at hk)
  apply WP.spec_mono hloop
  intro v ⟨hlen, hall⟩
  -- per-index facts
  have hat : ∀ j : Nat, j < n.val → ∃ a b : Std.Usize, v.val[j]? = some (a, b) ∧
      a.val = j * (size.val - overlap.val) ∧ a.val < b.val ∧ b.val ≤ len.val ∧
      b.val - a.val ≤ size.val ∧ (j + 1 < n.val → b.val = a.val + size.val) ∧
      (j + 1 = n.val → b.val = len.val) := by
    intro j hj
    obtain ⟨k, hk, a, b, hw, hf⟩ := window_facts len size overlap n hv ho hl hn j hj
    obtain ⟨a', b', hw', hv'⟩ := hall k (by omega)
    rw [hw] at hw'
    have : (a, b) = (a', b') := by simpa using hw'
    obtain ⟨rfl, rfl⟩ := Prod.mk.inj this
    rw [hk] at hv'
    exact ⟨a, b, hv', hf⟩
  have hsv : 0 < size.val - overlap.val := by omega
  refine ⟨?_, ?_, ?_, ?_, ?_⟩
  · intro k a b hab
    have hkn : k < n.val := by
      by_contra h
      have : v.val[k]? = none := List.getElem?_eq_none (by omega)
      rw [this] at hab; simp at hab
    obtain ⟨a', b', h1, h2, h3, h4, h5, _⟩ := hat k hkn
    rw [h1] at hab
    obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Option.some.inj hab)
    exact ⟨h3, h4, h5⟩
  · intro k a b a' b' hab hab'
    have hkn : k + 1 < n.val := by
      by_contra h
      have : v.val[k + 1]? = none := List.getElem?_eq_none (by omega)
      rw [this] at hab'; simp at hab'
    obtain ⟨a1, b1, h1, h2, h3, h4, h5, h6, h7⟩ := hat k (by omega)
    obtain ⟨a2, b2, g1, g2, g3, g4, g5, g6, g7⟩ := hat (k + 1) hkn
    rw [h1] at hab
    rw [g1] at hab'
    obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Option.some.inj hab)
    obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Option.some.inj hab')
    have hb := h6 hkn
    have e : (k + 1) * (size.val - overlap.val) = k * (size.val - overlap.val) + (size.val - overlap.val) := Nat.succ_mul _ _
    refine ⟨?_, ?_, ?_⟩ <;> omega
  · obtain ⟨a, b, h1, h2, _⟩ := hat 0 (by omega)
    refine ⟨b, ?_⟩
    have : a = 0#usize := by apply UScalar.eq_of_val_eq; simpa using h2
    rw [← this]; exact h1
  · obtain ⟨a, b, h1, h2, h3, h4, h5, h6, h7⟩ := hat (n.val - 1) (by omega)
    refine ⟨a, ?_⟩
    have hl' : v.val.length - 1 = n.val - 1 := by omega
    rw [hl', h1]
    have : b = len := by apply UScalar.eq_of_val_eq; exact h7 (by omega)
    rw [this]
  · intro p hp
    -- candidate window index
    set s := size.val - overlap.val with hs
    by_cases hbig : p / s < n.val
    · obtain ⟨a, b, h1, h2, h3, h4, h5, h6, h7⟩ := hat (p / s) hbig
      refine ⟨p / s, a, b, h1, ?_, ?_⟩
      · rw [h2]; exact Nat.div_mul_le_self p s
      · have hlt : p < (p / s) * s + s := by
          have e1 := Nat.div_add_mod p s
          have e2 := Nat.mod_lt p hsv
          have e3 := Nat.mul_comm s (p / s)
          omega
        by_cases hnl : p / s + 1 < n.val
        · have := h6 hnl; omega
        · have : p / s + 1 = n.val := by omega
          have := h7 this; omega
    · obtain ⟨a, b, h1, h2, h3, h4, h5, h6, h7⟩ := hat (n.val - 1) (by omega)
      refine ⟨n.val - 1, a, b, h1, ?_, ?_⟩
      · rw [h2]
        have h8 : (n.val - 1) ≤ p / s := by omega
        calc (n.val - 1) * s ≤ (p / s) * s := Nat.mul_le_mul_right _ h8
          _ ≤ p := Nat.div_mul_le_self p s
      · have := h7 (by omega); omega


end TwChunkerTheorems
