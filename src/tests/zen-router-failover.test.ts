import { afterEach, describe, expect, it, vi } from 'vitest';

describe('zen router failover metadata', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('records provider failover events and returns them on successful fallback responses', async () => {
    const { routeChat } = await import('../lib/zen-router');
    const calls: string[] = [];

    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('api.groq.com')) {
        return new Response('unavailable', { status: 503 });
      }
      return new Response('data: {"choices":[{"delta":{"content":"fallback ok"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const metadata = {
      provider: null,
      searchTier: 'none' as const,
      searchRemaining: 'unlimited',
      tier: 'dev',
      chatPath: 'fast' as const,
    };

    const response = await routeChat(
      'chat-fast',
      [{ role: 'user', content: 'hello' }],
      {},
      { GROQ_API_KEY: 'gsk_test', GEMINI_API_KEY: 'gemini_test' },
      'session-zen-failover',
      [],
      metadata,
      ['groq-fast', 'gemini-flash'],
      'fast',
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('x-provider')).toBe('gemini-flash');
    expect(calls.some(url => url.includes('api.groq.com'))).toBe(true);
    expect(calls.some(url => url.includes('tw-gemini-egress.cyrusalcala-agency.workers.dev'))).toBe(true);

    const header = response.headers.get('x-failover-events');
    expect(header).toBeTruthy();
    expect(JSON.parse(header || '[]')[0]).toMatchObject({
      provider: 'groq-fast',
      reason: 'provider_http_503',
      status: 503,
      chatPath: 'fast',
    });
  });

  it('returns a standardized retryable envelope when every provider is unavailable', async () => {
    const { routeChat } = await import('../lib/zen-router');

    vi.stubGlobal('fetch', async () => new Response('unavailable', { status: 503 }));

    const response = await routeChat(
      'chat-fast',
      [{ role: 'user', content: 'hello' }],
      {},
      { GROQ_API_KEY: 'gsk_test' },
      'session-zen-all-down',
      [],
      undefined,
      ['groq-fast'],
      'fast',
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: 'All AI providers are currently unavailable. Please try again in a moment.',
      code: 'AI_PROVIDERS_UNAVAILABLE',
      retryable: true,
    });
  });

  it('can inject provider failure without calling real provider endpoints', async () => {
    const { routeChat } = await import('../lib/zen-router');
    const calls: string[] = [];

    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return new Response('data: {"choices":[{"delta":{"content":"fallback ok"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const metadata = {
      provider: null,
      searchTier: 'none' as const,
      searchRemaining: 'unlimited',
      tier: 'dev',
      chatPath: 'fast' as const,
    };

    const response = await routeChat(
      'chat-fast',
      [{ role: 'user', content: 'hello' }],
      {},
      { GROQ_API_KEY: 'gsk_test', GEMINI_API_KEY: 'gemini_test' },
      'session-zen-injected-failover',
      [],
      metadata,
      ['groq-fast', 'gemini-flash'],
      'fast',
      false,
      undefined,
      { providerStatuses: { 'groq-fast': 503 } },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('x-provider')).toBe('gemini-flash');
    expect(calls.some(url => url.includes('api.groq.com'))).toBe(false);
    expect(calls.some(url => url.includes('tw-gemini-egress.cyrusalcala-agency.workers.dev'))).toBe(true);
    expect(JSON.parse(response.headers.get('x-failover-events') || '[]')[0]).toMatchObject({
      provider: 'groq-fast',
      reason: 'injected_provider_http_503',
      status: 503,
    });
  });

  it('can inject an all-provider outage without provider network calls', async () => {
    const { routeChat } = await import('../lib/zen-router');

    vi.stubGlobal('fetch', async () => {
      throw new Error('fetch should not be called for injected outages');
    });

    const response = await routeChat(
      'chat-fast',
      [{ role: 'user', content: 'hello' }],
      {},
      { GROQ_API_KEY: 'gsk_test', GEMINI_API_KEY: 'gemini_test' },
      'session-zen-injected-all-down',
      [],
      undefined,
      ['groq-fast', 'gemini-flash'],
      'fast',
      false,
      undefined,
      { allStatus: 503, providerStatuses: {} },
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      code: 'AI_PROVIDERS_UNAVAILABLE',
      retryable: true,
    });
  });

  it('explicitly disables Groq tools for ordinary requests and enables them only for agent turns', async () => {
    vi.resetModules();
    const { routeChat } = await import('../lib/zen-router');
    const bodies: any[] = [];

    vi.stubGlobal('fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    await routeChat(
      'chat-fast',
      [{ role: 'user', content: 'generate a diagram' }],
      {},
      { GROQ_API_KEY: 'gsk_test' },
      'session-zen-no-tools',
      [],
      undefined,
      ['groq-fast'],
      'fast',
    );

    await routeChat(
      'agent',
      [{ role: 'user', content: 'search for the latest release' }],
      {},
      { GROQ_API_KEY: 'gsk_test' },
      'session-zen-agent-tools',
      [],
      undefined,
      ['groq-fast'],
      'fast',
      false,
      undefined,
      undefined,
      [{ type: 'function', function: { name: 'search_web', parameters: { type: 'object' } } }],
      false,
    );

    expect(bodies[0].tool_choice).toBe('none');
    expect(bodies[0].tools).toBeUndefined();
    expect(bodies[1].tool_choice).toBe('auto');
    expect(bodies[1].tools).toHaveLength(1);
  });
});
