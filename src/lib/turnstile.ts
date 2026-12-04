const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export interface TurnstileOptions {
  /** Abort the siteverify call after this many milliseconds. */
  timeoutMs?: number;
  /**
   * When true, a missing token is a failure. When false (default) a missing
   * token is accepted, which preserves the behavior of deployments whose
   * client has no Turnstile widget. See `isTurnstileRequired`.
   */
  required?: boolean;
}

/**
 * Opt-in switch for rejecting requests that carry no Turnstile token while a
 * secret is configured. Off by default because the shipped web client does not
 * render a Turnstile widget and therefore never sends a token: turning it on
 * without adding a widget would lock every visitor out of chat.
 */
export function isTurnstileRequired(env: Record<string, unknown>): boolean {
  const raw = env.TURNSTILE_REQUIRED;
  if (typeof raw !== 'string') return false;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

/**
 * Verify a Turnstile token against Cloudflare.
 *
 * - No secret configured: nothing to verify, returns true (Turnstile disabled).
 * - No token: returns `!options.required`.
 * - Token present: FAIL CLOSED. A network error, timeout, non-2xx response,
 *   malformed body, or `success !== true` all return false.
 */
export async function verifyTurnstile(
  token: string | null | undefined,
  secret: string | null | undefined,
  options: TurnstileOptions | number = {},
): Promise<boolean> {
  const opts: TurnstileOptions = typeof options === 'number' ? { timeoutMs: options } : options;
  const timeoutMs = opts.timeoutMs ?? 2000;

  if (!secret) return true;
  if (typeof token !== 'string' || !token) return !opts.required;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const formData = new FormData();
    formData.append('secret', secret);
    formData.append('response', token);
    const r = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      body: formData,
      signal: ctrl.signal,
    });
    if (!r.ok) return false;
    const d = await r.json() as { success?: unknown };
    return d?.success === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
