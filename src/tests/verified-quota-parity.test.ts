import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  quotaStep,
  retryAfterSecs,
  satAdd,
  validateQuotaConfig,
  type QuotaWindow,
} from '../lib/verified/quota';
import { consumeQuota, resetQuotaMemory } from '../lib/quota';

interface QuotaVectors {
  step: Array<{
    count: number;
    resetAt: number;
    now: number;
    limit: number;
    windowMs: number;
    allowed: boolean;
    nextCount: number;
    nextResetAt: number;
    retryAfterSecs: number;
  }>;
  retryAfter: Array<{ ms: number; secs: number }>;
}

const vectors: QuotaVectors = JSON.parse(
  readFileSync(join(process.cwd(), 'src/lib/verified/fixtures/quota-vectors.json'), 'utf8'),
) as QuotaVectors;

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('TS quota port matches the generated Rust vectors', () => {
  it('loads every table with the expected number of rows', () => {
    expect(vectors.step).toHaveLength(2432);
    expect(vectors.retryAfter).toHaveLength(14);
  });

  it('quota_step table (2432 rows)', () => {
    for (const row of vectors.step) {
      const decision = quotaStep(
        { count: row.count, resetAt: row.resetAt },
        row.now,
        row.limit,
        row.windowMs,
      );
      expect(decision, JSON.stringify(row)).toEqual({
        allowed: row.allowed,
        window: { count: row.nextCount, resetAt: row.nextResetAt },
        retryAfterSecs: row.retryAfterSecs,
      });
    }
  });

  it('retry_after_secs table (14 rows)', () => {
    for (const row of vectors.retryAfter) {
      expect(retryAfterSecs(row.ms), JSON.stringify(row)).toBe(row.secs);
    }
  });

  it('sat_add saturates at Number.MAX_SAFE_INTEGER', () => {
    expect(satAdd(0, 0)).toBe(0);
    expect(satAdd(1, 2)).toBe(3);
    expect(satAdd(Number.MAX_SAFE_INTEGER, 1)).toBe(Number.MAX_SAFE_INTEGER);
    expect(satAdd(Number.MAX_SAFE_INTEGER - 1, 1)).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('validateQuotaConfig rejects degenerate windows and limits', () => {
  it.each([
    [1, 0],
    [1, -1],
    [1, NaN],
    [1, Infinity],
    [1, 1.5],
    [-1, 1],
    [NaN, 1],
    [2.5, 1],
  ])('rejects limit=%s windowMs=%s', (limit, windowMs) => {
    expect(() => validateQuotaConfig(limit, windowMs)).toThrow(RangeError);
  });

  it('accepts a zero limit and a one-millisecond window', () => {
    expect(() => validateQuotaConfig(0, 1)).not.toThrow();
    expect(() => validateQuotaConfig(40, 60_000)).not.toThrow();
  });

  it('makes consumeQuota reject windowMs 0 instead of silently disabling limiting', async () => {
    await expect(
      consumeQuota({ scope: 's', key: 'a', limit: 1, windowMs: 0, now: 0 }),
    ).rejects.toThrow(RangeError);
  });
});

describe('quota_step properties (seeded LCG)', () => {
  function lcg(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 0x100000000;
    };
  }

  it('never allows more than limit per window, and every denial has a truthful Retry-After', () => {
    const rand = lcg(0x5eed1234);
    for (let sequence = 0; sequence < 2000; sequence++) {
      const limit = 1 + Math.floor(rand() * 10);
      const windowMs = 1 + Math.floor(rand() * 60_000);
      let now = Math.floor(rand() * 1_000_000);
      let window: QuotaWindow = { count: 0, resetAt: 0 };
      let lastResetAt = window.resetAt;
      let allowedInWindow = 0;

      for (let step = 0; step < 30; step++) {
        now += Math.floor(rand() * 5_000);
        const decision = quotaStep(window, now, limit, windowMs);
        window = decision.window;

        if (window.resetAt !== lastResetAt) {
          lastResetAt = window.resetAt;
          allowedInWindow = 0;
        }

        expect(Number.isNaN(decision.retryAfterSecs)).toBe(false);
        expect(Number.isFinite(decision.retryAfterSecs)).toBe(true);
        expect(Number.isNaN(window.count)).toBe(false);
        expect(Number.isNaN(window.resetAt)).toBe(false);

        if (decision.allowed) {
          allowedInWindow++;
          expect(allowedInWindow, `sequence=${sequence} step=${step}`).toBeLessThanOrEqual(limit);
          expect(decision.retryAfterSecs).toBe(0);
        } else {
          expect(decision.retryAfterSecs).toBeGreaterThanOrEqual(1);
          expect(decision.retryAfterSecs).toBe(
            Math.max(1, Math.ceil((decision.window.resetAt - now) / 1000)),
          );
        }
      }
    }
  });
});

describe('consumeQuota retry-after and KV boundaries', () => {
  beforeEach(async () => {
    (await import('../lib/quota')).resetQuotaMemory();
  });

  it('returns the true remaining Retry-After', async () => {
    const opts = { scope: 's', key: 'retry', limit: 1, windowMs: 60_000 };
    expect((await consumeQuota({ ...opts, now: 0 })).allowed).toBe(true);
    const denied = await consumeQuota({ ...opts, now: 45_000 });
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfter).toBe(15);
  });

  it('never touches KV unless RATE_LIMIT_BACKEND=kv', async () => {
    const kv = { get: vi.fn(), put: vi.fn() };
    for (let i = 0; i < 3; i++) {
      await consumeQuota({ scope: 's', key: 'a', limit: 10, windowMs: 60_000, kv, env: { NOW: 0 } });
    }
    expect(kv.get).not.toHaveBeenCalled();
    expect(kv.put).not.toHaveBeenCalled();
  });

  it('does not put to KV when memory denies the request', async () => {
    const put = vi.fn(async () => {});
    const get = vi.fn(async () => null);
    const kv = { get, put };
    const env = { RATE_LIMIT_BACKEND: 'kv' };
    const opts = { scope: 's', key: 'kv-deny', limit: 1, windowMs: 60_000, kv, env, now: 1_000 };

    expect((await consumeQuota(opts)).allowed).toBe(true);
    expect(put).toHaveBeenCalledTimes(1);

    const denied = await consumeQuota(opts);
    expect(denied.allowed).toBe(false);
    expect(put).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('API routes are wired to consumeQuota without KV', () => {
  it('chat.ts uses consumeQuota with its scope and no retryAfter: 60', () => {
    const chat = src('src/pages/api/chat.ts');
    expect(chat).not.toContain('retryAfter: 60');
    const call = chat.match(/consumeQuota\(\{([\s\S]*?)\}\)/)?.[1] ?? '';
    expect(call).toContain("scope: 'chat'");
    expect(call).not.toMatch(/\bkv\b/);
  });

  it('embed.ts uses consumeQuota with its scope and no retryAfter: 60', () => {
    const embed = src('src/pages/api/embed.ts');
    expect(embed).not.toContain('retryAfter: 60');
    const call = embed.match(/consumeQuota\(\{([\s\S]*?)\}\)/)?.[1] ?? '';
    expect(call).toContain("scope: 'embed'");
    expect(call).not.toMatch(/\bkv\b/);
  });
});

describe('concurrency (per isolate)', () => {
  it('N concurrent requests in one isolate admit exactly `limit`: the memory step runs before any await', async () => {
    const { consumeQuota, resetQuotaMemory } = await import('../lib/quota');
    resetQuotaMemory();
    const results = await Promise.all(
      Array.from({ length: 50 }, () => consumeQuota({ scope: 'conc', key: 'ip', limit: 7, windowMs: 60_000, now: 1_000 })),
    );
    expect(results.filter(r => r.allowed)).toHaveLength(7);
    expect(results.filter(r => !r.allowed).every(r => r.retryAfter === 60)).toBe(true);
  });
});
