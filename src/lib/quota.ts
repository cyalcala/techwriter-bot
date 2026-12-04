import { kvKey } from './kv-prefix';
import { quotaStep, retryAfterSecs, validateQuotaConfig, type QuotaWindow } from './verified/quota';

/**
 * Small fixed-window quota helper for API routes.
 *
 * Default backend is per-isolate memory: zero KV writes, so it cannot exhaust
 * the Workers KV free-tier write budget (1,000 puts/day). Memory counters are
 * not shared between isolates, so they are a floor, not a global cap.
 *
 * Set RATE_LIMIT_BACKEND=kv (and bind SESSION) to ALSO enforce a cross-isolate
 * counter in KV. That costs one KV put per allowed request and KV is eventually
 * consistent (not atomic), so it is opt-in and only suitable for a paid KV plan.
 * KV errors never block a request; the memory floor still applies.
 */

export interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface QuotaOptions {
  /** Route/feature name, e.g. "render" or "summarize". */
  scope: string;
  /** Caller identity, normally the client IP. */
  key: string;
  limit: number;
  windowMs: number;
  kv?: KVLike | null;
  env?: Record<string, unknown>;
  now?: number;
}

export interface QuotaResult {
  allowed: boolean;
  /** Seconds the caller should wait before retrying when blocked. */
  retryAfter: number;
}

export const RENDER_RATE_LIMIT_PER_MINUTE = 40;
export const SUMMARIZE_RATE_LIMIT_PER_MINUTE = 15;

const MAX_TRACKED_KEYS = 5000;
const memory = new Map<string, QuotaWindow>();

export function resetQuotaMemory(): void {
  memory.clear();
}

export function getClientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip')
    || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || 'unknown';
}

function purgeExpired(now: number): void {
  if (memory.size < MAX_TRACKED_KEYS) return;
  for (const [k, v] of memory) if (now >= v.resetAt) memory.delete(k);
  // Still over budget (a flood of distinct keys inside one window): drop oldest.
  while (memory.size >= MAX_TRACKED_KEYS) {
    const first = memory.keys().next().value;
    if (first === undefined) break;
    memory.delete(first);
  }
}

export async function consumeQuota(options: QuotaOptions): Promise<QuotaResult> {
  const now = options.now ?? Date.now();
  const { scope, key, limit, windowMs } = options;
  validateQuotaConfig(limit, windowMs);
  const memKey = `${scope}:${key}`;

  let entry = memory.get(memKey);
  if (!entry || now >= entry.resetAt) {
    purgeExpired(now);
    entry = { count: 0, resetAt: 0 };
  }
  const decision = quotaStep(entry, now, limit, windowMs);
  memory.set(memKey, decision.window);
  if (!decision.allowed) {
    return { allowed: false, retryAfter: decision.retryAfterSecs };
  }

  const env = options.env ?? {};
  const kv = options.kv;
  if (kv && String(env.RATE_LIMIT_BACKEND ?? '').trim().toLowerCase() === 'kv') {
    const windowIndex = Math.floor(now / windowMs);
    const kvName = kvKey(env, `rl:${scope}:${key}:${windowIndex}`);
    try {
      const current = Number.parseInt((await kv.get(kvName)) ?? '0', 10) || 0;
      if (current >= limit) {
        return { allowed: false, retryAfter: retryAfterSecs((windowIndex + 1) * windowMs - now) };
      }
      // KV requires expirationTtl >= 60 seconds.
      await kv.put(kvName, String(current + 1), { expirationTtl: Math.max(60, Math.ceil(windowMs / 1000) * 2) });
    } catch {
      // Fail open to the memory floor already enforced above.
    }
  }

  return { allowed: true, retryAfter: 0 };
}
