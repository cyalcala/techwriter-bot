import { describe, expect, it } from 'vitest';
import { GEMINI_UPSTREAM, handleGeminiEgress } from '../../workers/gemini-egress/src/egress';

const KEY = 'test-gemini-key';

function post(key = KEY, body = '{"model":"gemini-2.5-flash"}') {
  return new Request('https://egress.internal/openai/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body,
  });
}

describe('gemini egress', () => {
  it('forwards an authorized completion to Gemini and streams the response', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const response = await handleGeminiEgress(post(), KEY, async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response('data: ok', { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(GEMINI_UPSTREAM);
    expect((calls[0].init.headers as Headers).get('Authorization')).toBe(`Bearer ${KEY}`);
    expect((calls[0].init.headers as Headers).get('Accept')).toBe('text/event-stream');
    expect(calls[0].init.body).toBeInstanceOf(ReadableStream);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('data: ok');
  });

  it('rejects a missing or different bearer before calling Gemini', async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return new Response('nope');
    };

    const missing = await handleGeminiEgress(post(''), KEY, fetchImpl);
    const wrong = await handleGeminiEgress(post('other-key'), KEY, fetchImpl);

    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(called).toBe(false);
    expect(await missing.text()).not.toContain(KEY);
  });

  it('rejects requests that are not completion posts', async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return new Response('nope');
    };

    const method = await handleGeminiEgress(new Request('https://egress.internal/openai/chat/completions', {
      method: 'GET',
      headers: { Authorization: `Bearer ${KEY}` },
    }), KEY, fetchImpl);
    const path = await handleGeminiEgress(new Request('https://egress.internal/health', {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}` },
      body: '{}',
    }), KEY, fetchImpl);

    expect(method.status).toBe(405);
    expect(path.status).toBe(404);
    expect(called).toBe(false);
  });
});
