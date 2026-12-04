// Faithful TypeScript port of the proved Rust security-policy kernel in
// crates/tw-verified-core/src/policy.rs (theorems TW-SEC-01..03).
//
// The web layer does the string work (parsing headers, comparing an Origin
// with the allow-list, constant-time secret comparison, calling Cloudflare)
// and hands these pure functions the result as an enum or bool. The decision
// itself is kept here, line for line with the proved Rust control flow.

// ---------------------------------------------------------------------------
// TW-SEC-01: Turnstile fail-closed
// ---------------------------------------------------------------------------

/** What happened when the caller tried to verify a Turnstile token. */
export type VerifyOutcome = 'success' | 'failure' | 'not-attempted';

/**
 * Fail-closed Turnstile policy.
 *
 * * No secret configured: Turnstile is off, allow.
 * * Secret configured, no token: allow only when a token is not required.
 * * Secret configured, token present: allow iff verification succeeded. A
 *   failure or a verification that never ran denies.
 */
export function turnstileDecision(
  secretConfigured: boolean,
  tokenPresent: boolean,
  required: boolean,
  outcome: VerifyOutcome,
): boolean {
  if (!secretConfigured) return true;
  if (!tokenPresent) return !required;
  return outcome === 'success';
}

// ---------------------------------------------------------------------------
// TW-SEC-02: CSRF
// ---------------------------------------------------------------------------

export type Method = 'GET' | 'HEAD' | 'OPTIONS' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OTHER';

/** Result of comparing an `Origin` / `Referer` header with the served origin and allow-list. */
export type OriginCheck = 'absent' | 'match' | 'mismatch';

/** The `Sec-Fetch-Site` request header. */
export type FetchSite = 'absent' | 'same-origin' | 'same-site' | 'cross-site' | 'none' | 'unknown';

/** Safe (read-only) methods carry no CSRF risk; everything else is state-changing. */
export function isStateChanging(method: Method): boolean {
  switch (method) {
    case 'GET':
    case 'HEAD':
    case 'OPTIONS':
      return false;
    case 'POST':
    case 'PUT':
    case 'PATCH':
    case 'DELETE':
    case 'OTHER':
      return true;
    default:
      // Unreachable for typed callers; fail closed if a bad value slips in at runtime.
      return true;
  }
}

/**
 * CSRF admission policy.
 *
 * * Any present `Origin`/`Referer` that does not match: deny.
 * * Neither header present: safe methods are allowed; state-changing methods
 *   are allowed only when the browser vouches `Sec-Fetch-Site: same-origin`.
 * * Otherwise (present and matching): allow.
 */
export function csrfAllows(
  method: Method,
  origin: OriginCheck,
  referer: OriginCheck,
  site: FetchSite,
): boolean {
  if (origin === 'absent' && referer === 'absent') {
    if (!isStateChanging(method)) return true;
    return site === 'same-origin';
  }
  if (origin === 'mismatch') return false;
  if (referer === 'mismatch') return false;
  return true;
}

/** Uppercase the request method; anything unrecognised is the state-changing `OTHER`. */
export function toMethod(raw: string): Method {
  switch (raw.toUpperCase()) {
    case 'GET':
      return 'GET';
    case 'HEAD':
      return 'HEAD';
    case 'OPTIONS':
      return 'OPTIONS';
    case 'POST':
      return 'POST';
    case 'PUT':
      return 'PUT';
    case 'PATCH':
      return 'PATCH';
    case 'DELETE':
      return 'DELETE';
    default:
      return 'OTHER';
  }
}

/** Classify a `Sec-Fetch-Site` header value. */
export function toFetchSite(raw: string | null): FetchSite {
  if (raw === null || raw === '') return 'absent';
  switch (raw) {
    case 'same-origin':
      return 'same-origin';
    case 'same-site':
      return 'same-site';
    case 'cross-site':
      return 'cross-site';
    case 'none':
      return 'none';
    default:
      return 'unknown';
  }
}

/**
 * Classify an `Origin` / `Referer` header against the served origin and the
 * allow-list. URLs are compared by their parsed origin, so lookalike hostnames
 * and path-prefix tricks never match.
 */
export function toOriginCheck(
  raw: string | null,
  selfOrigin: string | null,
  allowed: string[],
): OriginCheck {
  if (raw === null || raw === '') return 'absent';
  try {
    const origin = new URL(raw).origin;
    if (selfOrigin !== null && origin === selfOrigin) return 'match';
    return allowed.includes(origin) ? 'match' : 'mismatch';
  } catch {
    return 'mismatch';
  }
}

// ---------------------------------------------------------------------------
// TW-SEC-03: /api/health gate
// ---------------------------------------------------------------------------

/** Which configured secret guards the deep health check. */
export type HealthSecret = 'none' | 'health-token' | 'stats-password';

/** `HEALTH_TOKEN` wins; `STATS_PASSWORD` is the fallback; otherwise none. */
export function pickHealthSecret(
  healthTokenSet: boolean,
  statsPasswordSet: boolean,
): HealthSecret {
  if (healthTokenSet) return 'health-token';
  if (statsPasswordSet) return 'stats-password';
  return 'none';
}

/**
 * The provider-pinging deep health check runs only when a secret is configured
 * AND the caller presented a non-empty credential that matched it.
 */
export function healthDeepAllowed(
  secret: HealthSecret,
  credentialPresent: boolean,
  credentialMatches: boolean,
): boolean {
  if (secret === 'none') return false;
  return credentialPresent && credentialMatches;
}
