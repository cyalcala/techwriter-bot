import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cfEnv = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('cloudflare:workers', () => ({
  get env() { return cfEnv.value; },
}));

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

function post(url: string, headers: Record<string, string> = {}, body: unknown = {}): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const HOST = 'https://tw-bot.pages.dev';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cfEnv.value = {};
});

describe('Turnstile fails closed', () => {
  it('is disabled (true) when no secret is configured, even without a token', async () => {
    const { verifyTurnstile } = await import('../lib/turnstile');
    expect(await verifyTurnstile('', undefined)).toBe(true);
    expect(await verifyTurnstile('tok', '')).toBe(true);
    expect(await verifyTurnstile('', '', { required: true })).toBe(true);
  });

  it('accepts a missing token only when it is not required', async () => {
    const { verifyTurnstile } = await import('../lib/turnstile');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await verifyTurnstile('', 'secret')).toBe(true);
    expect(await verifyTurnstile(undefined, 'secret', { required: false })).toBe(true);
    expect(await verifyTurnstile('', 'secret', { required: true })).toBe(false);
    expect(await verifyTurnstile(null, 'secret', { required: true })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects when verification throws (network error)', async () => {
    const { verifyTurnstile } = await import('../lib/turnstile');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    expect(await verifyTurnstile('tok', 'secret')).toBe(false);
  });

  it('rejects when verification times out', async () => {
    const { verifyTurnstile } = await import('../lib/turnstile');
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })));
    expect(await verifyTurnstile('tok', 'secret', { timeoutMs: 20 })).toBe(false);
  });

  it('rejects non-2xx, malformed, and success:false responses; accepts only success:true', async () => {
    const { verifyTurnstile } = await import('../lib/turnstile');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{}', { status: 503 })));
    expect(await verifyTurnstile('tok', 'secret')).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('<html>', { status: 200 })));
    expect(await verifyTurnstile('tok', 'secret')).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ success: false }), { status: 200 })));
    expect(await verifyTurnstile('tok', 'secret')).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ success: 'true' }), { status: 200 })));
    expect(await verifyTurnstile('tok', 'secret')).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 })));
    expect(await verifyTurnstile('tok', 'secret')).toBe(true);
  });

  it('still accepts the legacy numeric timeout argument', async () => {
    const { verifyTurnstile } = await import('../lib/turnstile');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('x')));
    expect(await verifyTurnstile('tok', 'secret', 50)).toBe(false);
  });

  it('TURNSTILE_REQUIRED is opt-in and parsed strictly', async () => {
    const { isTurnstileRequired } = await import('../lib/turnstile');
    expect(isTurnstileRequired({})).toBe(false);
    expect(isTurnstileRequired({ TURNSTILE_REQUIRED: '' })).toBe(false);
    expect(isTurnstileRequired({ TURNSTILE_REQUIRED: 'false' })).toBe(false);
    expect(isTurnstileRequired({ TURNSTILE_REQUIRED: 'true' })).toBe(true);
    expect(isTurnstileRequired({ TURNSTILE_REQUIRED: ' 1 ' })).toBe(true);
  });

  it('chat and embed use the shared fail-closed verifier, not local fail-open copies', () => {
    for (const path of ['src/pages/api/chat.ts', 'src/pages/api/embed.ts']) {
      const route = source(path);
      expect(route).toContain("from '../../lib/turnstile'");
      expect(route).toContain('isTurnstileRequired(env)');
      expect(route).not.toMatch(/async function verifyTurnstile/);
      expect(route).not.toMatch(/catch\s*\{\s*return true;?\s*\}/);
    }
  });
});

describe('CSRF rejects requests with no Origin and no Referer on state-changing methods', () => {
  it('rejects a bare POST, PUT, PATCH and DELETE', async () => {
    const { checkCSRF } = await import('../lib/csrf');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(checkCSRF(new Request(`${HOST}/api/chat`, { method }))).toBe(false);
    }
  });

  it('lets a browser through when Fetch Metadata says same-origin', async () => {
    const { checkCSRF } = await import('../lib/csrf');
    expect(checkCSRF(new Request(`${HOST}/api/chat`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } }))).toBe(true);
    expect(checkCSRF(new Request(`${HOST}/api/chat`, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }))).toBe(false);
    expect(checkCSRF(new Request(`${HOST}/api/chat`, { method: 'POST', headers: { 'sec-fetch-site': 'none' } }))).toBe(false);
  });

  it('keeps allowing safe methods without headers and same-origin POSTs with an Origin', async () => {
    const { checkCSRF } = await import('../lib/csrf');
    expect(checkCSRF(new Request(`${HOST}/api/health`))).toBe(true);
    expect(checkCSRF(new Request(`${HOST}/api/health`, { method: 'HEAD' }))).toBe(true);
    expect(checkCSRF(post(`${HOST}/api/chat`, { origin: HOST }))).toBe(true);
    expect(checkCSRF(post(`${HOST}/api/chat`, { referer: `${HOST}/` }))).toBe(true);
  });

  it('still rejects cross-origin and the literal "null" origin', async () => {
    const { checkCSRF } = await import('../lib/csrf');
    expect(checkCSRF(post(`${HOST}/api/chat`, { origin: 'https://evil.test' }))).toBe(false);
    expect(checkCSRF(post(`${HOST}/api/chat`, { origin: 'null' }))).toBe(false);
  });
});

describe('/api/health requires a secret for provider pings', () => {
  it('isHealthAuthorized accepts bearer or x-health-token and falls back to STATS_PASSWORD', async () => {
    const { isHealthAuthorized } = await import('../lib/health-auth');
    const env = { HEALTH_TOKEN: 'hunter2hunter2' };
    expect(isHealthAuthorized(new Headers({ authorization: 'Bearer hunter2hunter2' }), env)).toBe(true);
    expect(isHealthAuthorized(new Headers({ 'x-health-token': 'hunter2hunter2' }), env)).toBe(true);
    expect(isHealthAuthorized(new Headers({ authorization: 'Bearer wrong' }), env)).toBe(false);
    expect(isHealthAuthorized(new Headers(), env)).toBe(false);
    expect(isHealthAuthorized(new Headers({ authorization: 'Bearer statspw' }), { STATS_PASSWORD: 'statspw' })).toBe(true);
    // HEALTH_TOKEN wins over the STATS_PASSWORD fallback.
    expect(isHealthAuthorized(new Headers({ authorization: 'Bearer statspw' }), { HEALTH_TOKEN: 'other-secret', STATS_PASSWORD: 'statspw' })).toBe(false);
  });

  it('is disabled for everyone when no secret is configured (even an empty bearer)', async () => {
    const { isHealthAuthorized } = await import('../lib/health-auth');
    expect(isHealthAuthorized(new Headers({ authorization: 'Bearer ' }), {})).toBe(false);
    expect(isHealthAuthorized(new Headers({ authorization: 'Bearer x' }), { HEALTH_TOKEN: '  ' })).toBe(false);
    expect(isHealthAuthorized(new Headers({ 'x-health-token': '' }), { HEALTH_TOKEN: 'abc' })).toBe(false);
  });

  it('anonymous GET returns liveness only and never calls a provider', async () => {
    cfEnv.value = { GROQ_API_KEY: 'k', GEMINI_API_KEY: 'k', HEALTH_TOKEN: 'secret-token' };
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await import('../pages/api/health');
    const res = await GET({ request: new Request(`${HOST}/api/health`), locals: {} } as any);
    const body = await res.json() as any;

    expect(res.status).toBe(200);
    expect(body.status).toBe('ok');
    expect(body.deepChecks).toBe('auth_required');
    expect(body.providers).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('anonymous GET is also liveness-only when no secret is configured', async () => {
    cfEnv.value = { GROQ_API_KEY: 'k' };
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await import('../pages/api/health');
    const res = await GET({ request: new Request(`${HOST}/api/health`, { headers: { authorization: 'Bearer anything' } }), locals: {} } as any);
    expect((await res.json() as any).deepChecks).toBe('auth_required');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a wrong token does not trigger provider pings', async () => {
    cfEnv.value = { GROQ_API_KEY: 'k', HEALTH_TOKEN: 'right-token' };
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await import('../pages/api/health');
    const res = await GET({ request: new Request(`${HOST}/api/health`, { headers: { authorization: 'Bearer wrong-token' } }), locals: {} } as any);
    expect((await res.json() as any).deepChecks).toBe('auth_required');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('authorized GET runs the deep provider check', async () => {
    cfEnv.value = { GROQ_API_KEY: 'k', HEALTH_TOKEN: 'right-token' };
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await import('../pages/api/health');
    const res = await GET({ request: new Request(`${HOST}/api/health`, { headers: { authorization: 'Bearer right-token' } }), locals: {} } as any);
    const body = await res.json() as any;
    expect(body.providers).toBeDefined();
    expect(body.providerCount).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalled();
  });
});

describe('quota helper', () => {
  beforeEach(async () => {
    (await import('../lib/quota')).resetQuotaMemory();
  });

  it('allows up to the limit, then blocks with a retry-after, per key and scope', async () => {
    const { consumeQuota } = await import('../lib/quota');
    const base = { scope: 's', limit: 2, windowMs: 60_000, now: 1_000_000 };
    expect((await consumeQuota({ ...base, key: 'a' })).allowed).toBe(true);
    expect((await consumeQuota({ ...base, key: 'a' })).allowed).toBe(true);
    const blocked = await consumeQuota({ ...base, key: 'a' });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBeGreaterThanOrEqual(1);
    expect(blocked.retryAfter).toBeLessThanOrEqual(60);
    expect((await consumeQuota({ ...base, key: 'b' })).allowed).toBe(true);
    expect((await consumeQuota({ ...base, key: 'a', scope: 'other' })).allowed).toBe(true);
  });

  it('resets after the window', async () => {
    const { consumeQuota } = await import('../lib/quota');
    const base = { scope: 's', key: 'a', limit: 1, windowMs: 60_000 };
    expect((await consumeQuota({ ...base, now: 0 })).allowed).toBe(true);
    expect((await consumeQuota({ ...base, now: 30_000 })).allowed).toBe(false);
    expect((await consumeQuota({ ...base, now: 60_000 })).allowed).toBe(true);
  });

  it('never touches KV unless RATE_LIMIT_BACKEND=kv (protects the free-tier write budget)', async () => {
    const { consumeQuota } = await import('../lib/quota');
    const kv = { get: vi.fn(), put: vi.fn() };
    for (let i = 0; i < 3; i++) {
      await consumeQuota({ scope: 's', key: 'a', limit: 10, windowMs: 60_000, kv, env: {} });
    }
    expect(kv.get).not.toHaveBeenCalled();
    expect(kv.put).not.toHaveBeenCalled();
  });

  it('uses a cross-isolate KV counter when RATE_LIMIT_BACKEND=kv, with a valid TTL', async () => {
    const { consumeQuota } = await import('../lib/quota');
    const store = new Map<string, string>();
    const kv = {
      get: vi.fn(async (k: string) => store.get(k) ?? null),
      put: vi.fn(async (k: string, v: string, _o?: { expirationTtl?: number }) => { store.set(k, v); }),
    };
    const env = { RATE_LIMIT_BACKEND: 'kv', PROJECT_NAME: 'tw-bot' };
    const opts = { scope: 'render', key: 'ip1', limit: 2, windowMs: 60_000, kv, env, now: 5_000_000 };

    expect((await consumeQuota(opts)).allowed).toBe(true);
    // Simulate a different isolate: empty memory, shared KV.
    (await import('../lib/quota')).resetQuotaMemory();
    expect((await consumeQuota(opts)).allowed).toBe(true);
    (await import('../lib/quota')).resetQuotaMemory();
    expect((await consumeQuota(opts)).allowed).toBe(false);

    expect(kv.put).toHaveBeenCalledTimes(2);
    const [key, , options] = kv.put.mock.calls[0];
    expect(key.startsWith('tw-bot:rl:render:ip1:')).toBe(true);
    expect(options?.expirationTtl).toBeGreaterThanOrEqual(60);
  });

  it('fails open to the memory floor when KV errors', async () => {
    const { consumeQuota } = await import('../lib/quota');
    const kv = { get: vi.fn().mockRejectedValue(new Error('kv down')), put: vi.fn().mockRejectedValue(new Error('kv down')) };
    const opts = { scope: 's', key: 'a', limit: 1, windowMs: 60_000, kv, env: { RATE_LIMIT_BACKEND: 'kv' }, now: 10 };
    expect((await consumeQuota(opts)).allowed).toBe(true);
    expect((await consumeQuota(opts)).allowed).toBe(false);
  });

  it('bounds memory under a flood of distinct keys', async () => {
    const { consumeQuota } = await import('../lib/quota');
    for (let i = 0; i < 5200; i++) {
      await consumeQuota({ scope: 's', key: `k${i}`, limit: 5, windowMs: 60_000, now: 1 });
    }
    // Still functional afterwards.
    expect((await consumeQuota({ scope: 's', key: 'fresh', limit: 1, windowMs: 60_000, now: 1 })).allowed).toBe(true);
  });

  it('getClientIp prefers cf-connecting-ip, then first x-forwarded-for hop', async () => {
    const { getClientIp } = await import('../lib/quota');
    expect(getClientIp(new Request(HOST, { headers: { 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' } }))).toBe('1.1.1.1');
    expect(getClientIp(new Request(HOST, { headers: { 'x-forwarded-for': '2.2.2.2, 3.3.3.3' } }))).toBe('2.2.2.2');
    expect(getClientIp(new Request(HOST))).toBe('unknown');
  });
});

describe('/api/render-artifact guards', () => {
  beforeEach(async () => {
    (await import('../lib/quota')).resetQuotaMemory();
  });

  it('rejects cross-origin and header-less POSTs with 403 before any upstream call', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('../pages/api/render-artifact');
    const body = { type: 'mermaid', code: 'graph TD\nA-->B' };

    const cross = await POST({ request: post(`${HOST}/api/render-artifact`, { origin: 'https://evil.test' }, body), locals: {} } as any);
    const bare = await POST({ request: post(`${HOST}/api/render-artifact`, {}, body), locals: {} } as any);

    expect(cross.status).toBe(403);
    expect(bare.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders for a same-origin POST and then rate limits with 429 + Retry-After', async () => {
    const { RENDER_RATE_LIMIT_PER_MINUTE } = await import('../lib/quota');
    const fetchMock = vi.fn(async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('../pages/api/render-artifact');
    const call = () => POST({
      request: post(`${HOST}/api/render-artifact`, { origin: HOST, 'cf-connecting-ip': '9.9.9.9' }, { type: 'mermaid', code: 'graph TD\nA-->B' }),
      locals: {},
    } as any);

    const first = await call();
    expect(first.status).toBe(200);
    for (let i = 1; i < RENDER_RATE_LIMIT_PER_MINUTE; i++) await call();
    const limited = await call();

    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    expect((await limited.json() as any).code).toBe('RATE_LIMITED');
    expect(fetchMock).toHaveBeenCalledTimes(RENDER_RATE_LIMIT_PER_MINUTE);

    // Another client is unaffected.
    const other = await POST({
      request: post(`${HOST}/api/render-artifact`, { origin: HOST, 'cf-connecting-ip': '8.8.8.8' }, { type: 'mermaid', code: 'graph TD\nA-->B' }),
      locals: {},
    } as any);
    expect(other.status).toBe(200);
  });
});

describe('/api/summarize guards', () => {
  beforeEach(async () => {
    (await import('../lib/quota')).resetQuotaMemory();
  });

  it('rejects cross-origin and header-less POSTs with 403 before touching Workers AI', async () => {
    const run = vi.fn();
    cfEnv.value = { AI: { run } };
    const { POST } = await import('../pages/api/summarize');
    const body = { messages: [{ role: 'user', content: 'x'.repeat(300) }] };

    expect((await POST({ request: post(`${HOST}/api/summarize`, { origin: 'https://evil.test' }, body), locals: {} } as any)).status).toBe(403);
    expect((await POST({ request: post(`${HOST}/api/summarize`, {}, body), locals: {} } as any)).status).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });

  it('summarizes for a same-origin POST, then rate limits per client IP', async () => {
    const { SUMMARIZE_RATE_LIMIT_PER_MINUTE } = await import('../lib/quota');
    const run = vi.fn(async () => ({ response: 'ok summary' }));
    cfEnv.value = { AI: { run } };
    const { POST } = await import('../pages/api/summarize');
    const body = { messages: [{ role: 'user', content: 'x'.repeat(300) }] };
    const call = (ip: string) => POST({
      request: post(`${HOST}/api/summarize`, { origin: HOST, 'cf-connecting-ip': ip }, body),
      locals: {},
    } as any);

    const first = await call('7.7.7.7');
    expect(first.status).toBe(200);
    expect((await first.json() as any).summary).toBe('ok summary');
    for (let i = 1; i < SUMMARIZE_RATE_LIMIT_PER_MINUTE; i++) await call('7.7.7.7');
    const limited = await call('7.7.7.7');

    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    expect(run).toHaveBeenCalledTimes(SUMMARIZE_RATE_LIMIT_PER_MINUTE);
    expect((await call('6.6.6.6')).status).toBe(200);
  });

  it('rejects oversized bodies before calling AI', async () => {
    const run = vi.fn();
    cfEnv.value = { AI: { run }, MAX_REQUEST_BODY_BYTES: '100' };
    const { POST } = await import('../pages/api/summarize');
    const res = await POST({
      request: post(`${HOST}/api/summarize`, { origin: HOST, 'content-length': '5000' }, { messages: [] }),
      locals: {},
    } as any);
    expect(res.status).toBe(413);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('header parity and landmine cleanup', () => {
  function parseHeadersFileBlock(path: string): Record<string, string> {
    const text = source('public/_headers');
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex((l) => l.trim() === path);
    const block: Record<string, string> = {};
    for (let i = start + 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.startsWith(' ')) {
        if (line.trim() === '' || line.startsWith('#')) { if (Object.keys(block).length) break; continue; }
        break;
      }
      const idx = line.indexOf(':');
      if (idx > 0 && !line.trim().startsWith('!')) block[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
    return block;
  }

  it('public/_headers /* matches src/lib/security-headers.ts exactly', async () => {
    const { applySecurityHeaders } = await import('../lib/security-headers');
    const middleware = applySecurityHeaders(new Response(null));
    const fileHeaders = parseHeadersFileBlock('/*');

    const expectedNames = [
      'content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy',
      'permissions-policy', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'strict-transport-security',
    ];
    for (const name of expectedNames) {
      expect(fileHeaders[name], `public/_headers is missing ${name}`).toBeDefined();
      expect(fileHeaders[name], `${name} differs from security-headers.ts`).toBe(middleware.headers.get(name));
    }
    // And the middleware sets nothing the static file forgets.
    for (const [name] of middleware.headers) {
      expect(fileHeaders[name], `security-headers.ts sets ${name} but public/_headers does not`).toBeDefined();
    }
  });

  it('static /api/* block no longer contradicts the middleware X-Frame-Options', () => {
    const api = parseHeadersFileBlock('/api/*');
    expect(api['x-frame-options']).toBeUndefined();
    expect(api['x-content-type-options']).toBe('nosniff');
  });

  it('keeps the diagram sandbox override block intact', () => {
    const diagrams = parseHeadersFileBlock('/diagrams/*');
    expect(diagrams['content-security-policy']).toContain("default-src 'none'");
    expect(diagrams['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('removed the unused open-RLS Supabase schema and nothing in src references it', () => {
    expect(existsSync(join(process.cwd(), 'supabase', 'schema.sql'))).toBe(false);
    const files = ['src/lib/rag-db.ts', 'src/lib/rag-client.ts', 'src/pages/api/rag-store.ts', 'package.json', 'wrangler.json'];
    for (const f of files) expect(source(f).toLowerCase()).not.toContain('supabase');
  });
});
