// Faithful TypeScript port of the proved Rust fixed-window quota kernel in
// crates/tw-verified-core/src/policy.rs (TW-SEC-04: Window, QuotaDecision,
// sat_add, retry_after_secs, quota_step).
//
// Domain: every value handled here is a non-negative safe integer
// (0 <= n <= Number.MAX_SAFE_INTEGER). JavaScript numbers are only exact below
// 2^53, so satAdd clamps at Number.MAX_SAFE_INTEGER instead of Rust's u64::MAX.
// The web layer validates its configuration before calling quotaStep, so a
// non-positive or non-integer window can never silently disable limiting.

export interface QuotaWindow {
  count: number;
  resetAt: number;
}

export interface QuotaDecision {
  allowed: boolean;
  window: QuotaWindow;
  retryAfterSecs: number;
}

/** `a + b`, clamped at Number.MAX_SAFE_INTEGER, without ever overflowing. */
export function satAdd(a: number, b: number): number {
  return a > Number.MAX_SAFE_INTEGER - b ? Number.MAX_SAFE_INTEGER : a + b;
}

/** Whole seconds in `ms`, rounded up, with a floor of 1. */
export function retryAfterSecs(ms: number): number {
  const whole = Math.floor(ms / 1000);
  const rounded = ms % 1000 === 0 ? whole : whole + 1;
  return rounded === 0 ? 1 : rounded;
}

/**
 * Consume one unit from a fixed window.
 *
 * An expired window (`now >= reset_at`) is replaced by a fresh empty one ending
 * `window_ms` later. If the (possibly fresh) window is already at `limit`, the
 * request is denied and the window is returned unchanged; otherwise the count
 * goes up by exactly one. A `limit` of 0 denies everything.
 */
export function quotaStep(
  w: QuotaWindow,
  now: number,
  limit: number,
  windowMs: number,
): QuotaDecision {
  const base = now >= w.resetAt
    ? { count: 0, resetAt: satAdd(now, windowMs) }
    : w;
  if (base.count >= limit) {
    const waitMs = base.resetAt > now ? base.resetAt - now : 0;
    return { allowed: false, window: base, retryAfterSecs: retryAfterSecs(waitMs) };
  }
  return {
    allowed: true,
    window: { count: base.count + 1, resetAt: base.resetAt },
    retryAfterSecs: 0,
  };
}

/**
 * Reject quota configurations that would silently disable or distort limiting.
 *
 * Kani showed `window_ms = 0` silently disables limiting in the kernel; the old
 * TS code accepted `NaN` and built a window that never expires. Both are
 * rejected here explicitly instead of being papered over at the call site.
 */
export function validateQuotaConfig(limit: number, windowMs: number): void {
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError('quota limit must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(windowMs) || windowMs <= 0) {
    throw new RangeError('quota windowMs must be a positive safe integer');
  }
}
