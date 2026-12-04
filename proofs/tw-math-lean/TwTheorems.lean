/-
Lean theorems for `crates/tw-verified-core` (hand-written, not generated).
Imports the Aeneas translation in `TwVerifiedCore/`. Keep sorry-free and
axiom-free; `scripts/verify-formal.sh` enforces this and prints `#print axioms`.
-/
import TwVerifiedCore
import Mathlib.Data.Nat.Basic

open Aeneas Aeneas.Std Result ControlFlow Error
open TwVerifiedCore

namespace TwTheorems

deriving instance DecidableEq for policy.OriginCheck, policy.FetchSite,
  policy.HealthSecret, policy.VerifyOutcome, policy.Decision, artifact.Action,
  artifact.TagEvent, artifact.Kind

theorem origin_eq_spec (a b : policy.OriginCheck) :
    policy.OriginCheck.Insts.CoreCmpPartialEqOriginCheck.eq a b = ok (decide (a = b)) := by
  cases a <;> cases b <;> simp [policy.OriginCheck.Insts.CoreCmpPartialEqOriginCheck.eq,
    policy.OriginCheck.read_discriminant]

theorem site_eq_spec (a b : policy.FetchSite) :
    policy.FetchSite.Insts.CoreCmpPartialEqFetchSite.eq a b = ok (decide (a = b)) := by
  cases a <;> cases b <;> simp [policy.FetchSite.Insts.CoreCmpPartialEqFetchSite.eq,
    policy.FetchSite.read_discriminant]

theorem hs_eq_spec (a b : policy.HealthSecret) :
    policy.HealthSecret.Insts.CoreCmpPartialEqHealthSecret.eq a b = ok (decide (a = b)) := by
  cases a <;> cases b <;> simp [policy.HealthSecret.Insts.CoreCmpPartialEqHealthSecret.eq,
    policy.HealthSecret.read_discriminant]

theorem act_eq_spec (a b : artifact.Action) :
    artifact.Action.Insts.CoreCmpPartialEqAction.eq a b = ok (decide (a = b)) := by
  cases a <;> cases b <;> simp [artifact.Action.Insts.CoreCmpPartialEqAction.eq,
    artifact.Action.read_discriminant]


/-- A proved `spec` means the computation returned `ok` (no `fail`, no `div`). -/
theorem spec_total {α : Type} {m : Result α} {p : α → Prop} (h : WP.spec m p) :
    ∃ v, m = ok v := by
  cases m with
  | ret v => exact ⟨v, rfl⟩
  | vis e k => exact absurd h (by simp [WP.spec_vis])
  | div => exact absurd h (by simp [WP.spec_div])

/-! ## TW-SEC-01: Turnstile fails closed -/

theorem turnstile_no_secret_allows (t r : Bool) (o : policy.VerifyOutcome) :
    policy.turnstile_decision false t r o = ok policy.Decision.Allow := by
  simp [policy.turnstile_decision]

theorem turnstile_missing_token_required_denies (o : policy.VerifyOutcome) :
    policy.turnstile_decision true false true o = ok policy.Decision.Deny := by
  simp [policy.turnstile_decision]

theorem turnstile_missing_token_optional_allows (o : policy.VerifyOutcome) :
    policy.turnstile_decision true false false o = ok policy.Decision.Allow := by
  simp [policy.turnstile_decision]

theorem turnstile_success_allows (r : Bool) :
    policy.turnstile_decision true true r policy.VerifyOutcome.Success
      = ok policy.Decision.Allow := by
  simp [policy.turnstile_decision]

/-- With a secret and a token, anything but a confirmed success denies. -/
theorem turnstile_failure_denies (r : Bool) :
    policy.turnstile_decision true true r policy.VerifyOutcome.Failure
      = ok policy.Decision.Deny := by
  simp [policy.turnstile_decision]

theorem turnstile_not_attempted_denies (r : Bool) :
    policy.turnstile_decision true true r policy.VerifyOutcome.NotAttempted
      = ok policy.Decision.Deny := by
  simp [policy.turnstile_decision]

/-- Fail-closed, as one statement: with a secret and a token, `Allow` is returned
    only when verification succeeded. -/
theorem turnstile_allow_implies_success (r : Bool) (o : policy.VerifyOutcome)
    (h : policy.turnstile_decision true true r o = ok policy.Decision.Allow) :
    o = policy.VerifyOutcome.Success := by
  cases o <;> simp_all [policy.turnstile_decision]

/-- The decision function is total (never errors). -/
theorem turnstile_total (s t r : Bool) (o : policy.VerifyOutcome) :
    ∃ d, policy.turnstile_decision s t r o = ok d := by
  cases s <;> cases t <;> cases r <;> cases o <;> simp [policy.turnstile_decision]

/-! ## TW-SEC-02: CSRF -/

/-- A state-changing request with no `Origin`/`Referer` is rejected unless the
    browser says `Sec-Fetch-Site: same-origin`. In particular a header-less POST
    (the classic cross-site form post from an old client) is rejected. -/
theorem csrf_headerless_post_rejected (site : policy.FetchSite)
    (h : site ≠ policy.FetchSite.SameOrigin) :
    policy.csrf_allows policy.Method.Post policy.OriginCheck.Absent
      policy.OriginCheck.Absent site = ok false := by
  cases site <;> simp_all [policy.csrf_allows, policy.is_state_changing,
    origin_eq_spec,
    site_eq_spec]

theorem csrf_headerless_same_origin_allowed (m : policy.Method) :
    policy.csrf_allows m policy.OriginCheck.Absent policy.OriginCheck.Absent
      policy.FetchSite.SameOrigin = ok true := by
  cases m <;> simp [policy.csrf_allows, policy.is_state_changing,
    origin_eq_spec,
    site_eq_spec]

theorem csrf_safe_method_headerless_allowed (site : policy.FetchSite) :
    policy.csrf_allows policy.Method.Get policy.OriginCheck.Absent
      policy.OriginCheck.Absent site = ok true := by
  cases site <;> simp [policy.csrf_allows, policy.is_state_changing,
    origin_eq_spec,
    site_eq_spec]

/-- A mismatching `Origin` is always rejected, whatever else is sent. -/
theorem csrf_origin_mismatch_rejected (m : policy.Method) (r : policy.OriginCheck)
    (s : policy.FetchSite) :
    policy.csrf_allows m policy.OriginCheck.Mismatch r s = ok false := by
  cases m <;> cases r <;> cases s <;> simp [policy.csrf_allows,
    policy.is_state_changing,
    origin_eq_spec,
    site_eq_spec]

/-- A mismatching `Referer` is always rejected, whatever else is sent. -/
theorem csrf_referer_mismatch_rejected (m : policy.Method) (o : policy.OriginCheck)
    (s : policy.FetchSite) :
    policy.csrf_allows m o policy.OriginCheck.Mismatch s = ok false := by
  cases m <;> cases o <;> cases s <;> simp [policy.csrf_allows,
    policy.is_state_changing,
    origin_eq_spec,
    site_eq_spec]

theorem csrf_matching_origin_allowed (m : policy.Method) (s : policy.FetchSite) :
    policy.csrf_allows m policy.OriginCheck.Match policy.OriginCheck.Match s
      = ok true := by
  cases m <;> cases s <;> simp [policy.csrf_allows, policy.is_state_changing,
    origin_eq_spec,
    site_eq_spec]

theorem csrf_total (m : policy.Method) (o r : policy.OriginCheck)
    (s : policy.FetchSite) : ∃ b, policy.csrf_allows m o r s = ok b := by
  cases m <;> cases o <;> cases r <;> cases s <;> simp [policy.csrf_allows,
    policy.is_state_changing,
    origin_eq_spec,
    site_eq_spec]

/-! ## TW-SEC-03: `/api/health` deep check gate -/

/-- Without a configured secret the deep check is never allowed. -/
theorem health_no_secret_denied (p m : Bool) :
    policy.health_deep_allowed policy.HealthSecret.None p m = ok false := by
  simp [policy.health_deep_allowed,
    hs_eq_spec]

/-- With a secret configured, allowed iff a credential was presented and matched. -/
theorem health_allowed_iff (s : policy.HealthSecret) (hs : s ≠ policy.HealthSecret.None)
    (p m : Bool) :
    policy.health_deep_allowed s p m = ok (p && m) := by
  cases s <;> cases p <;> cases m <;> simp_all [policy.health_deep_allowed,
    hs_eq_spec]

theorem health_secret_precedence (b : Bool) :
    policy.pick_health_secret true b = ok policy.HealthSecret.HealthToken := by
  simp [policy.pick_health_secret]

theorem health_secret_none_iff_unset :
    policy.pick_health_secret false false = ok policy.HealthSecret.None := by
  simp [policy.pick_health_secret]


/-! ## TW-SEC-04: fixed-window quota accounting (checked u64 arithmetic) -/


theorem u64_max_val : (core.num.U64.MAX).val = 18446744073709551615 := by
  simp [core.num.U64.MAX, U64.rMax]

@[step]
theorem sat_add_spec (a b : Std.U64) :
    policy.sat_add a b ⦃ r => r.val = min (a.val + b.val) 18446744073709551615 ⦄ := by
  unfold policy.sat_add
  have hmax := u64_max_val
  step*

@[step]
theorem retry_after_secs_spec (ms : Std.U64) :
    policy.retry_after_secs ms ⦃ r => 1 ≤ r.val ⦄ := by
  unfold policy.retry_after_secs
  step as ⟨whole, hw⟩
  step as ⟨m, hm⟩
  by_cases hi : m = 0#u64
  · simp only [hi, ↓reduceIte]
    by_cases h0 : whole = 0#u64
    · simp [h0]
    · have : whole.val ≠ 0 := by scalar_tac
      simp [h0, WP.spec_ok]
      omega
  · simp only [hi, ↓reduceIte]
    step as ⟨r, hr⟩
    by_cases h0 : r = 0#u64
    · simp [h0]
    · have : r.val ≠ 0 := by scalar_tac
      simp [h0, WP.spec_ok]
      omega


/-- The decision tail of `quota_step`, after the (possibly fresh) window is known. -/
theorem quota_tail_spec (c r now limit : Std.U64) :
    (if c ≥ limit then do
        let wait_ms ← if r > now then r - now else ok 0#u64
        let i2 ← policy.retry_after_secs wait_ms
        ok ({ allowed := false, window := { count := c, reset_at := r },
              retry_after_secs := i2 } : policy.QuotaDecision)
      else do
        let i2 ← c + 1#u64
        ok ({ allowed := true, window := { count := i2, reset_at := r },
              retry_after_secs := 0#u64 } : policy.QuotaDecision)) ⦃ d =>
      (d.allowed = false → 1 ≤ d.retry_after_secs.val ∧ d.window = ⟨c, r⟩ ∧ limit.val ≤ c.val) ∧
      (d.allowed = true → d.window.count.val = c.val + 1 ∧ c.val < limit.val ∧
        d.window.reset_at = r) ⦄ := by
  by_cases hc : c ≥ limit
  · simp only [hc, ↓reduceIte]
    by_cases hr : r > now
    · simp only [hr, ↓reduceIte]
      step as ⟨wait, hwait⟩
      step as ⟨i2, hi2⟩
      simp [WP.spec_ok]
      scalar_tac
    · simp only [hr, ↓reduceIte]
      step as ⟨i2, hi2⟩
      simp [WP.spec_ok]
      scalar_tac
  · simp only [hc, ↓reduceIte]
    have hlt : c.val < limit.val := by scalar_tac
    step as ⟨i2, hi2⟩
    simp [WP.spec_ok]
    scalar_tac


/-- Full contract of `quota_step`. -/
theorem quota_step_spec (w : policy.Window) (now limit window_ms : Std.U64) :
    policy.quota_step w now limit window_ms ⦃ d =>
      -- denial: caller told to wait >= 1s, count already at the limit
      (d.allowed = false → 1 ≤ d.retry_after_secs.val ∧ limit.val ≤ d.window.count.val) ∧
      -- admission never exceeds the limit
      (d.allowed = true → d.window.count.val ≤ limit.val ∧ 1 ≤ d.window.count.val) ∧
      -- invariant: count <= limit is preserved
      (w.count.val ≤ limit.val → d.window.count.val ≤ limit.val) ∧
      -- inside a live window
      (now.val < w.reset_at.val →
        d.window.reset_at = w.reset_at ∧
        (d.allowed = true → d.window.count.val = w.count.val + 1) ∧
        (d.allowed = false → d.window.count = w.count)) ∧
      -- an expired window restarts at one
      (w.reset_at.val ≤ now.val → d.allowed = true → d.window.count.val = 1) ∧
      -- limit 0 denies everything
      (limit.val = 0 → d.allowed = false) ⦄ := by
  unfold policy.quota_step
  by_cases hnow : now >= w.reset_at
  · have hn : w.reset_at.val ≤ now.val := by scalar_tac
    simp only [hnow, ↓reduceIte]
    step as ⟨e, he⟩
    apply WP.spec_mono (quota_tail_spec 0#u64 e now limit)
    intro d ⟨hden, hall⟩
    have h0 : (0#u64).val = 0 := by simp
    refine ⟨?_, ?_, ?_, ?_, ?_, ?_⟩
    · intro h; obtain ⟨a, b, c⟩ := hden h; refine ⟨a, ?_⟩; rw [b]; simpa using c
    · intro h; obtain ⟨a, b, c⟩ := hall h; refine ⟨?_, ?_⟩ <;> omega
    · intro h
      by_cases hd : d.allowed = true
      · obtain ⟨a, b, c⟩ := hall hd; omega
      · have hd' : d.allowed = false := by simpa using hd
        obtain ⟨a, b, c⟩ := hden hd'; rw [b]; simpa using (by omega : (0#u64).val ≤ limit.val)
    · intro h; omega
    · intro _ h; obtain ⟨a, b, c⟩ := hall h; omega
    · intro h
      by_cases hd : d.allowed = true
      · obtain ⟨a, b, c⟩ := hall hd; omega
      · simpa using hd
  · have hn : now.val < w.reset_at.val := by scalar_tac
    simp only [hnow, ↓reduceIte, Std.bind_ok]
    have htail := quota_tail_spec w.count w.reset_at now limit
    refine WP.spec_mono htail ?_
    intro d ⟨hden, hall⟩
    refine ⟨?_, ?_, ?_, ?_, ?_, ?_⟩
    · intro h; obtain ⟨a, b, c⟩ := hden h; refine ⟨a, ?_⟩; rw [b]; exact c
    · intro h; obtain ⟨a, b, c⟩ := hall h; refine ⟨?_, ?_⟩ <;> omega
    · intro h
      by_cases hd : d.allowed = true
      · obtain ⟨a, b, c⟩ := hall hd; omega
      · have hd' : d.allowed = false := by simpa using hd
        obtain ⟨a, b, c⟩ := hden hd'; rw [b]; exact h
    · intro _
      refine ⟨?_, ?_, ?_⟩
      · by_cases hd : d.allowed = true
        · exact (hall hd).2.2
        · have hd' : d.allowed = false := by simpa using hd
          rw [(hden hd').2.1]
      · intro h; exact (hall h).1
      · intro h; rw [(hden h).2.1]
    · intro h; omega
    · intro h
      by_cases hd : d.allowed = true
      · obtain ⟨a, b, c⟩ := hall hd; omega
      · simpa using hd


/-- Corollary: from a window at or under the limit, any number of steps (at any
    times) keeps the count at or under the limit. One step shown; chain by induction. -/
theorem quota_invariant_step (w : policy.Window) (now limit window_ms : Std.U64)
    (h : w.count.val ≤ limit.val) :
    policy.quota_step w now limit window_ms ⦃ d => d.window.count.val ≤ limit.val ⦄ := by
  apply WP.spec_mono (quota_step_spec w now limit window_ms)
  intro d hd
  exact hd.2.2.1 h

/-- `quota_step` never fails (no overflow, no panic) for any input. -/
theorem quota_step_total (w : policy.Window) (now limit window_ms : Std.U64) :
    ∃ d, policy.quota_step w now limit window_ms = ok d := by
  exact spec_total (quota_step_spec w now limit window_ms)

end TwTheorems
