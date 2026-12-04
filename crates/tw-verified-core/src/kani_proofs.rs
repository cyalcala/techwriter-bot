//! Kani (CBMC) harnesses: panic-freedom, overflow-freedom and exact bounds.
//!
//! Run with `cargo kani -p tw-verified-core`. Kani checks every arithmetic
//! operation for overflow and every index for bounds automatically, so each
//! harness that calls a function over fully symbolic inputs is already a
//! panic/overflow-freedom proof for that function. Loops are bounded with
//! `#[kani::unwind]`; the unbounded versions of the same facts are proved in
//! Lean (`proofs/tw-math-lean`) and Verus (`proofs/tw-verus`).

use crate::artifact::*;
use crate::chunker::*;
use crate::policy::*;

fn any_outcome() -> VerifyOutcome {
    match kani::any::<u8>() % 3 {
        0 => VerifyOutcome::Success,
        1 => VerifyOutcome::Failure,
        _ => VerifyOutcome::NotAttempted,
    }
}

fn any_method() -> Method {
    match kani::any::<u8>() % 8 {
        0 => Method::Get,
        1 => Method::Head,
        2 => Method::Options,
        3 => Method::Post,
        4 => Method::Put,
        5 => Method::Patch,
        6 => Method::Delete,
        _ => Method::Other,
    }
}

fn any_origin() -> OriginCheck {
    match kani::any::<u8>() % 3 {
        0 => OriginCheck::Absent,
        1 => OriginCheck::Match,
        _ => OriginCheck::Mismatch,
    }
}

fn any_site() -> FetchSite {
    match kani::any::<u8>() % 6 {
        0 => FetchSite::Absent,
        1 => FetchSite::SameOrigin,
        2 => FetchSite::SameSite,
        3 => FetchSite::CrossSite,
        4 => FetchSite::NoneValue,
        _ => FetchSite::Unknown,
    }
}

fn any_event() -> TagEvent {
    match kani::any::<u8>() % 4 {
        0 => TagEvent::Other,
        1 => TagEvent::Open,
        2 => TagEvent::OpenSelfClosing,
        _ => TagEvent::Close,
    }
}

fn any_state() -> State {
    if kani::any() {
        State::Normal
    } else {
        State::Body { depth: kani::any() }
    }
}

// ---------------------------------------------------------------- policy ---

#[kani::proof]
fn turnstile_fail_closed() {
    let secret: bool = kani::any();
    let token: bool = kani::any();
    let required: bool = kani::any();
    let outcome = any_outcome();
    let d = turnstile_decision(secret, token, required, outcome);
    // A configured secret plus a presented token is allowed only on success.
    if secret && token && outcome != VerifyOutcome::Success {
        assert!(d == Decision::Deny);
    }
    // A required token that is missing is always refused when Turnstile is on.
    if secret && !token && required {
        assert!(d == Decision::Deny);
    }
    // Turnstile off: always allow.
    if !secret {
        assert!(d == Decision::Allow);
    }
    // Allow with a token never happens without success.
    if d == Decision::Allow && secret && token {
        assert!(outcome == VerifyOutcome::Success);
    }
}

#[kani::proof]
fn csrf_rules() {
    let method = any_method();
    let origin = any_origin();
    let referer = any_origin();
    let site = any_site();
    let ok = csrf_allows(method, origin, referer, site);
    if origin == OriginCheck::Mismatch || referer == OriginCheck::Mismatch {
        assert!(!ok);
    }
    if origin == OriginCheck::Absent && referer == OriginCheck::Absent && is_state_changing(method)
    {
        assert!(ok == (site == FetchSite::SameOrigin));
    }
    if origin == OriginCheck::Absent && referer == OriginCheck::Absent && !is_state_changing(method)
    {
        assert!(ok);
    }
    // The classic CSRF shape: cross-site POST with no Origin/Referer is refused.
    if method == Method::Post
        && origin == OriginCheck::Absent
        && referer == OriginCheck::Absent
        && site != FetchSite::SameOrigin
    {
        assert!(!ok);
    }
}

#[kani::proof]
fn health_gate() {
    let token_set: bool = kani::any();
    let pw_set: bool = kani::any();
    let secret = pick_health_secret(token_set, pw_set);
    assert!((secret == HealthSecret::None) == (!token_set && !pw_set));
    if token_set {
        assert!(secret == HealthSecret::HealthToken);
    }
    let present: bool = kani::any();
    let matches: bool = kani::any();
    let allowed = health_deep_allowed(secret, present, matches);
    if allowed {
        assert!(secret != HealthSecret::None && present && matches);
    }
    if secret == HealthSecret::None {
        assert!(!allowed);
    }
}

#[kani::proof]
fn sat_add_exact() {
    let a: u64 = kani::any();
    let b: u64 = kani::any();
    let r = sat_add(a, b);
    let wide = a as u128 + b as u128;
    let expect = if wide > u64::MAX as u128 { u64::MAX as u128 } else { wide };
    assert!(r as u128 == expect);
    assert!(r >= a && r >= b);
}

/// Bounded (`ms < 2^32`; CBMC bit-blasts 64-bit division by 1000 very slowly,
/// the full-width statement is Lean `retry_after_secs_spec`): the result is
/// `ceil(ms/1000)` with a floor of 1, i.e. `(r-1)*1000 < ms <= r*1000` for
/// `ms > 0`, and `r == 1` for `ms == 0`.
#[kani::proof]
fn retry_after_is_ceiling_with_floor_one() {
    let ms: u64 = kani::any();
    kani::assume(ms < (1u64 << 32));
    let r = retry_after_secs(ms);
    assert!(r >= 1);
    if ms == 0 {
        assert!(r == 1);
    } else {
        assert!((r - 1) * 1000 < ms);
        assert!(ms <= r * 1000);
    }
}

#[kani::proof]
fn quota_step_invariants() {
    let w = Window { count: kani::any(), reset_at: kani::any() };
    let now: u64 = kani::any();
    let limit: u64 = kani::any();
    let window_ms: u64 = kani::any();
    let d = quota_step(w, now, limit, window_ms);
    if d.allowed {
        assert!(d.retry_after_secs == 0);
        assert!(d.window.count >= 1);
        assert!(d.window.count <= limit);
        assert!(d.window.reset_at >= now);
        // a real (non-zero) window that is not saturated ends strictly later
        if window_ms > 0 && now < u64::MAX && now >= w.reset_at {
            assert!(d.window.reset_at > now);
        }
    } else {
        assert!(d.retry_after_secs >= 1);
        assert!(d.window.count >= limit);
    }
    // Counters never run past the limit (starting from a legal state).
    if w.count <= limit {
        assert!(d.window.count <= limit);
    }
    // A zero limit denies everything.
    if limit == 0 {
        assert!(!d.allowed);
    }
    // An unexpired window is never extended.
    if now < w.reset_at {
        assert!(d.window.reset_at == w.reset_at);
    }
    // Admission consumes exactly one unit.
    if d.allowed && now < w.reset_at {
        assert!(d.window.count == w.count + 1);
    }
}

/// Six back-to-back requests inside one window admit at most `limit`.
#[kani::proof]
#[kani::unwind(8)]
fn quota_never_admits_more_than_limit() {
    let limit: u64 = kani::any();
    kani::assume(limit <= 4);
    let t0: u64 = kani::any();
    let window_ms: u64 = kani::any();
    kani::assume(window_ms >= 1 && t0 <= u64::MAX - window_ms);
    let mut w = Window { count: 0, reset_at: 0 };
    let mut now = t0;
    let mut admitted: u64 = 0;
    let mut i = 0;
    while i < 6 {
        let d = quota_step(w, now, limit, window_ms);
        w = d.window;
        if d.allowed {
            admitted += 1;
        }
        // next request: same window (strictly before `t0 + window_ms`)
        let next: u64 = kani::any();
        kani::assume(next >= now && next < t0 + window_ms);
        now = next;
        i += 1;
    }
    assert!(admitted <= limit);
    assert!(w.count <= limit);
}

// --------------------------------------------------------------- chunker ---

#[kani::proof]
fn window_count_total_full_width() {
    let len: usize = kani::any();
    let size: usize = kani::any();
    let overlap: usize = kani::any();
    let n = window_count(len, size, overlap);
    if !(size > 0 && overlap < size) || len == 0 {
        assert!(n == 0);
    } else {
        assert!(n >= 1);
        if len <= size {
            assert!(n == 1);
        }
    }
}

/// `window_at` mixes a product and a division, which CBMC bit-blasts slowly
/// at 64 bits, so this harness is bounded (the unbounded statement is proved in
/// Lean `window_at_spec` and Verus `window_at_ok`).
#[kani::proof]
fn window_at_bounds() {
    let len: usize = kani::any();
    let size: usize = kani::any();
    let overlap: usize = kani::any();
    let i: usize = kani::any();
    kani::assume(len <= 4096 && size <= 64 && i <= 4096);
    let n = window_count(len, size, overlap);
    let (s, e) = window_at(len, size, overlap, i);
    if i < n {
        assert!(s < e);
        assert!(e <= len);
        assert!(e - s <= size);
        if i + 1 == n {
            assert!(e == len);
        }
        if i == 0 {
            assert!(s == 0);
        }
    } else {
        assert!(s == 0 && e == 0);
    }
}

#[kani::proof]
fn window_neighbours_overlap_exactly() {
    let len: usize = kani::any();
    let size: usize = kani::any();
    let overlap: usize = kani::any();
    let i: usize = kani::any();
    kani::assume(len <= 4096 && size <= 64 && i <= 4096);
    let n = window_count(len, size, overlap);
    kani::assume(i + 1 < n);
    let (s0, e0) = window_at(len, size, overlap, i);
    let (s1, _e1) = window_at(len, size, overlap, i + 1);
    assert!(s1 > s0);
    assert!(s1 <= e0);
    // Every non-final window is full-size and overlaps its successor by `overlap`.
    assert!(e0 - s0 == size);
    assert!(e0 - s1 == overlap);
}

#[kani::proof]
#[kani::unwind(14)]
fn chunk_windows_cover_exactly() {
    let len: usize = kani::any();
    let size: usize = kani::any();
    let overlap: usize = kani::any();
    kani::assume(len <= 12 && size >= 1 && size <= 5 && overlap < size);
    let w = chunk_windows(len, size, overlap);
    assert!(w.len() == window_count(len, size, overlap));
    if len == 0 {
        assert!(w.is_empty());
    } else {
        assert!(w[0].0 == 0);
        assert!(w[w.len() - 1].1 == len);
        let mut j = 0;
        while j < w.len() {
            let (s, e) = w[j];
            assert!(s < e && e <= len && e - s <= size);
            if j + 1 < w.len() {
                assert!(w[j + 1].0 > s && w[j + 1].0 <= e);
            }
            j += 1;
        }
    }
}

#[kani::proof]
fn next_start_makes_progress() {
    let start: usize = kani::any();
    let end: usize = kani::any();
    let overlap: usize = kani::any();
    let n = next_start(start, end, overlap);
    if end > start {
        // strict progress, never past the chunk end, never before the start
        assert!(n > start);
        assert!(n <= end);
        if end - start > overlap {
            assert!(n == end - overlap);
        }
    } else {
        assert!(n == end);
    }
}

#[kani::proof]
#[kani::unwind(6)]
fn choose_end_in_range() {
    let start: usize = kani::any();
    let hard_end: usize = kani::any();
    let cuts: [usize; 4] = kani::any();
    let n: usize = kani::any();
    kani::assume(n <= 4);
    let r = choose_end(start, hard_end, &cuts[..n]);
    if start < hard_end {
        assert!(r > start && r <= hard_end);
    } else {
        assert!(r == hard_end);
    }
}

// -------------------------------------------------------------- artifact ---

#[kani::proof]
fn step_total_and_depth_safe() {
    let st = any_state();
    let ev = any_event();
    let (next, action) = step(st, ev);
    if action == Action::Emit {
        // Only the outermost close emits.
        assert!(matches!(st, State::Body { depth: 0 }) && ev == TagEvent::Close);
        assert!(next == State::Normal);
    }
    if action == Action::Begin {
        assert!(st == State::Normal);
        assert!(next == State::Body { depth: 0 });
    }
    // A stray close outside any artifact is inert.
    if st == State::Normal && ev == TagEvent::Close {
        assert!(next == State::Normal && action == Action::Continue);
    }
    // Depth moves by at most one and never wraps.
    if let (State::Body { depth: d0 }, State::Body { depth: d1 }) = (st, next) {
        assert!(d1 == d0 || (d0 < usize::MAX && d1 == d0 + 1) || d1 + 1 == d0);
    }
}

#[kani::proof]
#[kani::unwind(7)]
fn run_emits_at_most_one_per_event() {
    let evs: [TagEvent; 6] = [any_event(), any_event(), any_event(), any_event(), any_event(), any_event()];
    let n: usize = kani::any();
    kani::assume(n <= 6);
    let (_st, emitted) = run(&evs[..n]);
    assert!(emitted <= n);
}

#[kani::proof]
#[kani::unwind(10)]
fn balanced_nesting_emits_exactly_once() {
    let k: usize = kani::any();
    kani::assume(k >= 1 && k <= 4);
    let evs = nested_stream(k);
    assert!(evs.len() == 2 * k);
    let (st, emitted) = run(&evs);
    assert!(st == State::Normal);
    assert!(emitted == 1);
}

#[kani::proof]
fn kind_table_is_a_function_onto_canonical_ids() {
    let id: u8 = kani::any();
    match kind_of_spelling(id) {
        Some(k) => {
            assert!(id < 34);
            assert!(canonical_id(k) < KIND_COUNT);
            // normalising is idempotent
            assert!(normalize_kind(normalize_kind(k)) == normalize_kind(k));
        }
        None => assert!(id >= 34),
    }
}
