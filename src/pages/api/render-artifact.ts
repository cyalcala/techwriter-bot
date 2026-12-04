import type { APIRoute } from 'astro';
import { env as cfGlobalEnv } from 'cloudflare:workers';
import { apiError, createRequestId, jsonResponse } from '../../lib/api-response';
import { publicRenderMessage, renderApiFailureCode } from '../../lib/artifact-failure';
import { renderViaKroki, KROKI_RENDERABLE } from '../../lib/kroki-renderer';
import { checkCSRF } from '../../lib/csrf';
import { consumeQuota, getClientIp, RENDER_RATE_LIMIT_PER_MINUTE } from '../../lib/quota';
import { readEnvKeys } from '../../lib/env-reader';

const RESPONSE_HEADERS = { 'Cache-Control': 'no-store, private' };

function loadEnv(locals: any): any {
  const env: any = {};
  try { if (cfGlobalEnv) Object.assign(env, cfGlobalEnv); } catch {}
  try { const r = (locals as any)?.runtime?.env; if (r) for (const [k, v] of Object.entries(r)) { if (v != null && !env[k]) env[k] = v; } } catch {}
  readEnvKeys(env);
  return env;
}

export const POST: APIRoute = async ({ request, locals }) => {
  const requestId = createRequestId();
  const env = loadEnv(locals);

  if (!checkCSRF(request)) {
    return apiError({ requestId, status: 403, code: 'FORBIDDEN', message: 'Request origin is not allowed.', headers: RESPONSE_HEADERS });
  }

  const quota = await consumeQuota({
    scope: 'render-artifact',
    key: getClientIp(request),
    limit: RENDER_RATE_LIMIT_PER_MINUTE,
    windowMs: 60_000,
    kv: env.SESSION,
    env,
  });
  if (!quota.allowed) {
    return apiError({ requestId, status: 429, code: 'RATE_LIMITED', message: 'Too many render requests. Please wait and try again.', retryable: true, retryAfter: quota.retryAfter, headers: RESPONSE_HEADERS });
  }

  try {
    const body = await request.json().catch(() => null);
    if (!body?.type || !body?.code) {
      return apiError({ requestId, status: 400, code: 'INVALID_REQUEST', message: 'Artifact type and code are required.', headers: RESPONSE_HEADERS });
    }

    const type = String(body.type || '').toLowerCase();
    const code = String(body.code || '');
    if (code.length > 200_000) {
      return apiError({ requestId, status: 413, code: 'ARTIFACT_TOO_LARGE', message: 'Artifact source is too large to render safely.', headers: RESPONSE_HEADERS });
    }
    if (!KROKI_RENDERABLE.has(type)) {
      return apiError({ requestId, status: 400, code: 'UNSUPPORTED_ARTIFACT_TYPE', message: `${type} is not server-renderable.`, headers: RESPONSE_HEADERS });
    }

    const result = await renderViaKroki(type, code);
    if (result.svg) {
      return jsonResponse({ svg: result.svg, cached: result.cached }, {
        requestId,
        headers: RESPONSE_HEADERS,
      });
    }
    const failureCode = renderApiFailureCode(result);
    const statusCode = failureCode === 'RENDER_TIMEOUT' ? 504 : result.status === 400 ? 400 : 502;
    return apiError({
      requestId,
      status: statusCode,
      code: failureCode,
      message: publicRenderMessage(failureCode),
      retryable: statusCode >= 500,
      headers: RESPONSE_HEADERS,
    });
  } catch {
    return apiError({
      requestId,
      status: 500,
      code: 'SERVER_ERROR',
      message: 'Artifact render failed.',
      retryable: true,
      headers: RESPONSE_HEADERS,
    });
  }
};
