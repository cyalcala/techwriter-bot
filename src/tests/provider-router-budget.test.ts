import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZEN_REGISTRY, isFreeTierEligible } from '../lib/providers';

function createKV() {
  const data = new Map<string, string>();
  const puts: string[] = [];
  return {
    data,
    puts,
    async get(key: string) {
      const value = data.get(key);
      return value ? JSON.parse(value) : null;
    },
    async put(key: string, value: string) {
      puts.push(key);
      data.set(key, value);
    },
  };
}

async function loadRouter() {
  vi.resetModules();
  return import('../lib/zen-router');
}

function streamResponse() {
  return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('provider router KV budget', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('never writes circuit keys for a successful chat', async () => {
    const { routeChat, initCircuitKV } = await loadRouter();
    const kv = createKV();
    initCircuitKV(kv, { PROJECT_NAME: 'Acme' });

    vi.stubGlobal('fetch', async () => streamResponse());

    const response = await routeChat(
      'chat-fast',
      [{ role: 'user', content: 'hello' }],
      {},
      { GROQ_API_KEY: 'gsk_test' },
      'session-budget-success',
      [],
      undefined,
      ['groq-fast'],
      'fast',
    );

    expect(response.status).toBe(200);
    expect(kv.puts.filter((key) => key.includes('circuit:'))).toEqual([]);
  });

  it('never writes circuit keys for a failed provider followed by a fallback success', async () => {
    const { routeChat, initCircuitKV } = await loadRouter();
    const kv = createKV();
    initCircuitKV(kv, { PROJECT_NAME: 'Acme' });

    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      if (String(input).includes('api.groq.com')) return new Response('unavailable', { status: 503 });
      return streamResponse();
    });

    const response = await routeChat(
      'chat-fast',
      [{ role: 'user', content: 'hello' }],
      {},
      { GROQ_API_KEY: 'gsk_test', GEMINI_API_KEY: 'gemini_test' },
      'session-budget-failover',
      [],
      undefined,
      ['groq-fast', 'gemini-flash'],
      'fast',
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('x-provider')).toBe('gemini-flash');
    expect(kv.puts.filter((key) => key.includes('circuit:'))).toEqual([]);
  });
});

describe('provider router failover deadline', () => {
  it('stops starting provider calls once the global timeout abandons the route', async () => {
    vi.useFakeTimers();
    const { routeChat } = await loadRouter();
    const calls: string[] = [];

    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(input));
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const responsePromise = routeChat(
      'chat-fast',
      [{ role: 'user', content: 'hello' }],
      {},
      { GROQ_API_KEY: 'gsk_test', GEMINI_API_KEY: 'gemini_test' },
      'session-budget-timeout',
      [],
      undefined,
      ['groq-fast', 'gemini-flash'],
      'fast',
    );

    await vi.advanceTimersByTimeAsync(15_000);
    const response = await responsePromise;

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: 'AI_PROVIDER_TIMEOUT' });
    expect(calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
  });

  it('cancels a late success body and does not lock the session provider', async () => {
    vi.useFakeTimers();
    const { routeChat } = await loadRouter();
    const calls: string[] = [];
    let resolveFetch!: (response: Response) => void;

    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Promise<Response>((resolve) => { resolveFetch = resolve; });
    });

    const metadata = {
      provider: null,
      searchTier: 'none' as const,
      searchRemaining: 'unlimited',
      tier: 'dev',
      chatPath: 'fast' as const,
    };

    const responsePromise = routeChat(
      'chat-fast',
      [{ role: 'user', content: 'hello' }],
      {},
      { GROQ_API_KEY: 'gsk_test', GEMINI_API_KEY: 'gemini_test' },
      'session-budget-late',
      [],
      metadata,
      ['groq-fast', 'gemini-flash'],
      'fast',
    );

    await vi.advanceTimersByTimeAsync(15_000);
    const response = await responsePromise;

    expect(response.status).toBe(503);
    expect(metadata.provider).toBeNull();
    expect(calls).toHaveLength(1);

    const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('late')); } });
    const cancel = vi.spyOn(body, 'cancel');
    resolveFetch(new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    await vi.advanceTimersByTimeAsync(0);

    expect(cancel).toHaveBeenCalled();
    expect(metadata.provider).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe('provider free-tier eligibility', () => {
  it('rejects the paid OpenRouter model while accepting every other registry entry', () => {
    const openrouter = ZEN_REGISTRY.find((provider) => provider.id === 'openrouter-fast');
    expect(openrouter).toBeTruthy();
    expect(isFreeTierEligible(openrouter!)).toBe(false);

    for (const provider of ZEN_REGISTRY) {
      expect(isFreeTierEligible(provider)).toBe(provider.id !== 'openrouter-fast');
    }
  });

  it('never calls OpenRouter even when it is explicitly allowed', async () => {
    const { routeChat } = await loadRouter();
    const fetchMock = vi.fn(async () => streamResponse());
    vi.stubGlobal('fetch', fetchMock);

    const response = await routeChat(
      'chat-fast',
      [{ role: 'user', content: 'hello' }],
      {},
      { OPENROUTER_API_KEY: 'or_test' },
      'session-budget-openrouter',
      [],
      undefined,
      ['openrouter-fast'],
      'fast',
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: 'All AI providers are currently unavailable. Please try again in a moment.',
      code: 'AI_PROVIDERS_UNAVAILABLE',
      retryable: true,
    });
  });
});
