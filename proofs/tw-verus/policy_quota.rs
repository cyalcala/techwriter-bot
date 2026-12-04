// Verus proof of the security-policy kernels and the fixed-window quota
// (mirror of `crates/tw-verified-core/src/policy.rs`).
//
// Verified with: verus --triggers-mode silent policy_quota.rs
use vstd::prelude::*;

verus! {

// ------------------------------------------------------ TW-SEC-01 turnstile

#[derive(Clone, Copy)]
pub enum VerifyOutcome {
    Success,
    Failure,
    NotAttempted,
}

#[derive(Clone, Copy)]
pub enum Decision {
    Allow,
    Deny,
}

/// Independent statement of the fail-closed rule.
pub open spec fn turnstile_allows(secret: bool, token: bool, required: bool, o: VerifyOutcome) -> bool {
    if !secret {
        true
    } else if !token {
        !required
    } else {
        o is Success
    }
}

pub fn turnstile_decision(secret_configured: bool, token_present: bool, required: bool, outcome: VerifyOutcome) -> (d: Decision)
    ensures
        (d is Allow) == turnstile_allows(secret_configured, token_present, required, outcome),
        // fail closed: a presented token is never admitted without a verified success
        (secret_configured && token_present && !(outcome is Success)) ==> d is Deny,
{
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

// ------------------------------------------------------------ TW-SEC-02 csrf

#[derive(Clone, Copy)]
pub enum Method {
    Get,
    Head,
    Options,
    Post,
    Put,
    Patch,
    Delete,
    Other,
}

#[derive(Clone, Copy)]
pub enum OriginCheck {
    Absent,
    Match,
    Mismatch,
}

#[derive(Clone, Copy)]
pub enum FetchSite {
    Absent,
    SameOrigin,
    SameSite,
    CrossSite,
    NoneValue,
    Unknown,
}

pub open spec fn state_changing_spec(m: Method) -> bool {
    !(m is Get || m is Head || m is Options)
}

pub fn is_state_changing(method: Method) -> (b: bool)
    ensures b == state_changing_spec(method),
{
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

pub open spec fn csrf_spec(m: Method, o: OriginCheck, r: OriginCheck, s: FetchSite) -> bool {
    if o is Absent && r is Absent {
        !state_changing_spec(m) || s is SameOrigin
    } else {
        !(o is Mismatch) && !(r is Mismatch)
    }
}

pub fn csrf_allows(method: Method, origin: OriginCheck, referer: OriginCheck, site: FetchSite) -> (ok: bool)
    ensures
        ok == csrf_spec(method, origin, referer, site),
        // any mismatching header refuses the request
        (origin is Mismatch || referer is Mismatch) ==> !ok,
        // header-less POST is admitted only when the browser says same-origin
        (method is Post && origin is Absent && referer is Absent) ==> (ok == (site is SameOrigin)),
{
    let both_absent = match origin {
        OriginCheck::Absent => match referer {
            OriginCheck::Absent => true,
            _ => false,
        },
        _ => false,
    };
    if both_absent {
        if !is_state_changing(method) {
            return true;
        }
        return match site {
            FetchSite::SameOrigin => true,
            _ => false,
        };
    }
    match origin {
        OriginCheck::Mismatch => {
            return false;
        },
        _ => {},
    }
    match referer {
        OriginCheck::Mismatch => {
            return false;
        },
        _ => {},
    }
    true
}

// ----------------------------------------------------------- TW-SEC-03 health

#[derive(Clone, Copy)]
pub enum HealthSecret {
    HealthToken,
    StatsPassword,
    NoSecret,
}

pub fn pick_health_secret(token_set: bool, stats_set: bool) -> (s: HealthSecret)
    ensures
        (s is NoSecret) == (!token_set && !stats_set),
        token_set ==> s is HealthToken,
{
    if token_set {
        return HealthSecret::HealthToken;
    }
    if stats_set {
        return HealthSecret::StatsPassword;
    }
    HealthSecret::NoSecret
}

pub fn health_deep_allowed(secret: HealthSecret, present: bool, matches: bool) -> (b: bool)
    ensures
        b == (!(secret is NoSecret) && present && matches),
{
    match secret {
        HealthSecret::NoSecret => false,
        _ => present && matches,
    }
}

// --------------------------------------------------------------- TW-SEC-04

pub struct Window {
    pub count: u64,
    pub reset_at: u64,
}

pub struct QuotaDecision {
    pub allowed: bool,
    pub window: Window,
    pub retry_after_secs: u64,
}

pub fn sat_add(a: u64, b: u64) -> (r: u64)
    ensures
        r as int == if a as int + b as int > u64::MAX as int { u64::MAX as int } else { a as int + b as int },
{
    if a > u64::MAX - b {
        u64::MAX
    } else {
        a + b
    }
}

/// ceil(ms / 1000) with a floor of 1.
pub fn retry_after_secs(ms: u64) -> (r: u64)
    ensures
        r >= 1,
        ms == 0 ==> r == 1,
        ms > 0 ==> ((r as int - 1) * 1000 < ms as int && ms as int <= r as int * 1000),
{
    let whole = ms / 1000;
    let rounded = if ms % 1000 == 0 {
        whole
    } else {
        whole + 1
    };
    if rounded == 0 {
        1
    } else {
        rounded
    }
}

pub fn quota_step(w: Window, now: u64, limit: u64, window_ms: u64) -> (d: QuotaDecision)
    ensures
        // allowed: consumed within the limit, no wait
        d.allowed ==> d.retry_after_secs == 0 && 1 <= d.window.count <= limit && d.window.reset_at >= now,
        // denied: a positive wait and a full window
        !d.allowed ==> d.retry_after_secs >= 1 && d.window.count >= limit,
        // legal states stay legal: the counter never passes the limit
        w.count <= limit ==> d.window.count <= limit,
        // a zero limit refuses everything
        limit == 0 ==> !d.allowed,
        // an unexpired window is never extended
        now < w.reset_at ==> d.window.reset_at == w.reset_at,
        // admission consumes exactly one unit of an unexpired window
        (d.allowed && now < w.reset_at) ==> d.window.count == w.count + 1,
        // a fresh window starts empty
        (d.allowed && now >= w.reset_at) ==> d.window.count == 1,
        // Retry-After covers the real remaining wait
        (!d.allowed && d.window.reset_at > now) ==> (
            (d.retry_after_secs as int - 1) * 1000 < d.window.reset_at as int - now as int
            && d.window.reset_at as int - now as int <= d.retry_after_secs as int * 1000),
{
    let base = if now >= w.reset_at {
        Window { count: 0, reset_at: sat_add(now, window_ms) }
    } else {
        w
    };
    if base.count >= limit {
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
        window: Window { count: base.count + 1, reset_at: base.reset_at },
        retry_after_secs: 0,
    }
}

fn main() {}

} // verus!
