//! TW-SEC-01..04: pure security-policy decisions.
//!
//! The web layer does the string work (comparing an `Origin` header with the
//! allow-list, constant-time secret comparison, calling Cloudflare) and hands
//! these functions the *result* as an enum or bool. The decision itself lives
//! here so it can be proved.

// ---------------------------------------------------------------------------
// TW-SEC-01: Turnstile fail-closed
// ---------------------------------------------------------------------------

/// What happened when the caller tried to verify a Turnstile token.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum VerifyOutcome {
    /// Cloudflare answered 2xx with `success == true`.
    Success,
    /// Network error, timeout, non-2xx, malformed body or `success != true`.
    Failure,
    /// Verification was never attempted.
    NotAttempted,
}

/// Admission decision.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Deny,
}

/// Fail-closed Turnstile policy.
///
/// * No secret configured: Turnstile is off, allow.
/// * Secret configured, no token: allow only when a token is not required.
/// * Secret configured, token present: allow iff verification succeeded. A
///   failure or a verification that never ran denies.
pub fn turnstile_decision(
    secret_configured: bool,
    token_present: bool,
    required: bool,
    outcome: VerifyOutcome,
) -> Decision {
    if !secret_configured {
        return Decision::Allow;
    }
    if !token_present {
        if required {
            return Decision::Deny;
        }
        return Decision::Allow;
    }
    match outcome {
        VerifyOutcome::Success => Decision::Allow,
        VerifyOutcome::Failure => Decision::Deny,
        VerifyOutcome::NotAttempted => Decision::Deny,
    }
}

// ---------------------------------------------------------------------------
// TW-SEC-02: CSRF
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Get,
    Head,
    Options,
    Post,
    Put,
    Patch,
    Delete,
    /// Anything else (TRACE, CONNECT, custom). Treated as state-changing.
    Other,
}

/// Result of comparing an `Origin` / `Referer` header with the served origin
/// and allow-list.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum OriginCheck {
    Absent,
    Match,
    Mismatch,
}

/// The `Sec-Fetch-Site` request header.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum FetchSite {
    Absent,
    SameOrigin,
    SameSite,
    CrossSite,
    /// The literal value `none` (user-initiated navigation).
    NoneValue,
    Unknown,
}

/// Safe (read-only) methods carry no CSRF risk.
pub fn is_state_changing(method: Method) -> bool {
    match method {
        Method::Get => false,
        Method::Head => false,
        Method::Options => false,
        Method::Post => true,
        Method::Put => true,
        Method::Patch => true,
        Method::Delete => true,
        Method::Other => true,
    }
}

/// CSRF admission policy.
///
/// * Any present `Origin`/`Referer` that does not match: deny.
/// * Neither header present: safe methods are allowed; state-changing methods
///   are allowed only when the browser vouches `Sec-Fetch-Site: same-origin`.
/// * Otherwise (present and matching): allow.
pub fn csrf_allows(
    method: Method,
    origin: OriginCheck,
    referer: OriginCheck,
    site: FetchSite,
) -> bool {
    if origin == OriginCheck::Absent && referer == OriginCheck::Absent {
        if !is_state_changing(method) {
            return true;
        }
        return site == FetchSite::SameOrigin;
    }
    if origin == OriginCheck::Mismatch {
        return false;
    }
    if referer == OriginCheck::Mismatch {
        return false;
    }
    true
}

// ---------------------------------------------------------------------------
// TW-SEC-03: /api/health gate
// ---------------------------------------------------------------------------

/// Which configured secret guards the deep health check.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum HealthSecret {
    None,
    HealthToken,
    StatsPassword,
}

/// `HEALTH_TOKEN` wins; `STATS_PASSWORD` is the fallback; otherwise none.
pub fn pick_health_secret(health_token_set: bool, stats_password_set: bool) -> HealthSecret {
    if health_token_set {
        return HealthSecret::HealthToken;
    }
    if stats_password_set {
        return HealthSecret::StatsPassword;
    }
    HealthSecret::None
}

/// The provider-pinging deep health check runs only when a secret is
/// configured AND the caller presented a non-empty credential that matched it.
pub fn health_deep_allowed(
    secret: HealthSecret,
    credential_present: bool,
    credential_matches: bool,
) -> bool {
    if secret == HealthSecret::None {
        return false;
    }
    credential_present && credential_matches
}

// ---------------------------------------------------------------------------
// TW-SEC-04: fixed-window quota accounting
// ---------------------------------------------------------------------------

/// One fixed window of a quota counter (milliseconds, all `u64`).
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Window {
    pub count: u64,
    pub reset_at: u64,
}

/// Outcome of consuming one unit.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct QuotaDecision {
    pub allowed: bool,
    pub window: Window,
    /// Seconds to wait before retrying (>= 1 when denied, 0 when allowed).
    pub retry_after_secs: u64,
}

/// `a + b`, clamped at `u64::MAX`, without ever overflowing.
pub fn sat_add(a: u64, b: u64) -> u64 {
    if a > u64::MAX - b {
        u64::MAX
    } else {
        a + b
    }
}

/// Whole seconds in `ms`, rounded up, with a floor of 1.
pub fn retry_after_secs(ms: u64) -> u64 {
    let whole = ms / 1000;
    let rounded = if ms % 1000 == 0 { whole } else { whole + 1 };
    if rounded == 0 {
        1
    } else {
        rounded
    }
}

/// Consume one unit from a fixed window.
///
/// An expired window (`now >= reset_at`) is replaced by a fresh empty one
/// ending `window_ms` later. If the (possibly fresh) window is already at
/// `limit`, the request is denied and the window is returned unchanged;
/// otherwise the count goes up by exactly one. A `limit` of 0 denies
/// everything. Total: never overflows and never panics.
pub fn quota_step(w: Window, now: u64, limit: u64, window_ms: u64) -> QuotaDecision {
    let base = if now >= w.reset_at {
        Window {
            count: 0,
            reset_at: sat_add(now, window_ms),
        }
    } else {
        w
    };
    if base.count >= limit {
        // Explicit form (not `saturating_sub`) keeps the Lean model one-to-one.
        #[allow(clippy::implicit_saturating_sub)]
        let wait_ms = if base.reset_at > now {
            base.reset_at - now
        } else {
            0
        };
        return QuotaDecision {
            allowed: false,
            window: base,
            retry_after_secs: retry_after_secs(wait_ms),
        };
    }
    QuotaDecision {
        allowed: true,
        window: Window {
            count: base.count + 1,
            reset_at: base.reset_at,
        },
        retry_after_secs: 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turnstile_table() {
        use Decision::*;
        use VerifyOutcome::*;
        assert!(turnstile_decision(false, false, true, NotAttempted) == Allow);
        assert!(turnstile_decision(false, true, true, Failure) == Allow);
        assert!(turnstile_decision(true, false, false, NotAttempted) == Allow);
        assert!(turnstile_decision(true, false, true, NotAttempted) == Deny);
        assert!(turnstile_decision(true, true, false, Success) == Allow);
        assert!(turnstile_decision(true, true, true, Success) == Allow);
        assert!(turnstile_decision(true, true, false, Failure) == Deny);
        assert!(turnstile_decision(true, true, false, NotAttempted) == Deny);
    }

    #[test]
    fn csrf_table() {
        use FetchSite as F;
        use Method::*;
        use OriginCheck as O;
        assert!(!csrf_allows(Post, O::Absent, O::Absent, F::Absent));
        assert!(!csrf_allows(Post, O::Absent, O::Absent, F::CrossSite));
        assert!(!csrf_allows(Delete, O::Absent, O::Absent, F::NoneValue));
        assert!(csrf_allows(Post, O::Absent, O::Absent, F::SameOrigin));
        assert!(csrf_allows(Get, O::Absent, O::Absent, F::Absent));
        assert!(csrf_allows(Post, O::Match, O::Absent, F::Absent));
        assert!(!csrf_allows(Post, O::Mismatch, O::Match, F::SameOrigin));
        assert!(!csrf_allows(Post, O::Match, O::Mismatch, F::SameOrigin));
        assert!(!csrf_allows(Other, O::Absent, O::Absent, F::SameSite));
    }

    #[test]
    fn health_table() {
        use HealthSecret::*;
        assert!(pick_health_secret(true, true) == HealthToken);
        assert!(pick_health_secret(false, true) == StatsPassword);
        assert!(pick_health_secret(false, false) == None);
        assert!(!health_deep_allowed(None, true, true));
        assert!(!health_deep_allowed(HealthToken, false, true));
        assert!(!health_deep_allowed(HealthToken, true, false));
        assert!(health_deep_allowed(StatsPassword, true, true));
    }

    #[test]
    fn quota_sequence() {
        let mut w = Window {
            count: 0,
            reset_at: 0,
        };
        let mut allowed = 0;
        for _ in 0..10 {
            let d = quota_step(w, 1_000, 3, 60_000);
            w = d.window;
            if d.allowed {
                allowed += 1;
            }
        }
        assert_eq!(allowed, 3);
        assert_eq!(w.count, 3);
        let d = quota_step(w, 1_000, 3, 60_000);
        assert!(!d.allowed && d.retry_after_secs == 60);
        let d = quota_step(w, 61_000, 3, 60_000);
        assert!(d.allowed && d.window.count == 1);
        let d = quota_step(
            Window {
                count: 0,
                reset_at: 0,
            },
            5,
            0,
            10,
        );
        assert!(!d.allowed && d.retry_after_secs >= 1);
        let d = quota_step(
            Window {
                count: 0,
                reset_at: 0,
            },
            u64::MAX,
            1,
            u64::MAX,
        );
        assert!(d.allowed && d.window.reset_at == u64::MAX);
    }
}
