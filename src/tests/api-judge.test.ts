import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({ env: {} }));

import { POST, GET } from '../pages/api/judge';

function createMockContext(body: unknown, origin = 'http://localhost:4321'): any {
  const req = new Request('http://localhost:4321/api/judge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
    },
    body: JSON.stringify(body),
  });

  return {
    request: req,
    locals: {
      runtime: {
        env: {
          OPENROUTER_API_KEY: 'test-key',
        },
      },
    },
  };
}

describe('/api/judge endpoint', { timeout: 20000 }, () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('unauthorized', { status: 401 })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects GET requests with 405 Method Not Allowed', async () => {
    const res = await (GET as any)({} as any);
    expect(res.status).toBe(405);
    const data = await res.json();
    expect(data.code).toBe('METHOD_NOT_ALLOWED');
  });

  it('rejects forbidden origins with 403', async () => {
    const ctx = createMockContext({ action: 'review', content: 'test' }, 'https://malicious-site.com');
    const res = await POST(ctx);
    expect(res.status).toBe(403);
  });

  it('rejects invalid non-object bodies with 400', async () => {
    const req = new Request('http://localhost:4321/api/judge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:4321' },
      body: 'invalid-string',
    });
    const res = await POST({ request: req, locals: {} } as any);
    expect(res.status).toBe(400);
  });

  it('rejects review request without content with 400', async () => {
    const ctx = createMockContext({ action: 'review', content: '' });
    const res = await POST(ctx);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.code).toBe('MISSING_CONTENT');
  });

  it('processes review action returning deterministic findings and JEV quality metrics', async () => {
    const doc = `
# Getting Started

## Prerequisites
- Node.js 18+

## Steps
1. Run npm install.
2. Run npm test.
    `.trim();

    const ctx = createMockContext({ action: 'review', content: doc });
    const res = await POST(ctx);
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.action).toBe('review');
    expect(Array.isArray(data.deterministicFindings)).toBe(true);
    expect(data.quality).toBeDefined();
    expect(data.quality.score).toBeGreaterThan(0);
    expect(data.classification).toBeDefined();
    expect(data.audience).toBeDefined();
    expect(data.summary).toBeDefined();
    expect(res.headers.get('x-judgment-used')).toBe('true');
  });

  it('processes classify action', async () => {
    const ctx = createMockContext({
      action: 'classify',
      content: 'Troubleshooting memory leaks in production servers with crash logs.',
    });
    const res = await POST(ctx);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.action).toBe('classify');
    expect(data.classification.docType).toBe('troubleshooting');
  });

  it('processes sufficiency action', async () => {
    const ctx = createMockContext({
      action: 'sufficiency',
      query: 'How to build project',
      context: 'Run `npm run build` in root.',
    });
    const res = await POST(ctx);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.action).toBe('sufficiency');
    expect(data.sufficiency.status).toBe('SUFFICIENT');
  });

  it('processes diagram action', async () => {
    const ctx = createMockContext({
      action: 'diagram',
      query: 'Show the deployment workflow steps',
    });
    const res = await POST(ctx);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.action).toBe('diagram');
    expect(data.diagram.recommended).toBe('workflow');
  });
});
