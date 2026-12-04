import type { APIRoute } from 'astro';
import { env as cfGlobalEnv } from 'cloudflare:workers';
import { apiError, createRequestId, jsonResponse } from '../../lib/api-response';
import { checkAppVersion } from '../../lib/app-version';
import { readEnvKeys } from '../../lib/env-reader';
import { isHealthAuthorized } from '../../lib/health-auth';
import { checkProvidersHealth, toPublicProviderHealth } from '../../lib/provider-health';
import { ZEN_REGISTRY } from '../../lib/providers';

function loadEnv(locals: App.Locals): Record<string, unknown> {
  const env: Record<string, unknown> = {};
  try { if (cfGlobalEnv) Object.assign(env, cfGlobalEnv); } catch {}
  try {
    const runtimeEnv = (locals as any)?.runtime?.env;
    if (runtimeEnv) {
      for (const [key, value] of Object.entries(runtimeEnv)) {
        if (value != null && !env[key]) env[key] = value;
      }
    }
  } catch {}
  readEnvKeys(env);
  return env;
}

function positiveInt(value: unknown, fallback: number): number {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const NO_STORE = { 'Cache-Control': 'no-store, private' };

export const GET: APIRoute = async ({ request, locals }) => {
  const requestId = createRequestId();
  const env = loadEnv(locals);

  // The provider-pinging check spends real Gemini/Groq/etc. quota, so anonymous
  // callers only get a free liveness answer that touches no provider.
  if (!isHealthAuthorized(request.headers, env)) {
    return jsonResponse({
      status: 'ok',
      generatedAt: new Date().toISOString(),
      deepChecks: 'auth_required',
    }, { requestId, headers: NO_STORE });
  }

  try {
    const timeoutMs = positiveInt(env.HEALTH_PING_TIMEOUT_MS, 5000);
    const providers = await checkProvidersHealth(ZEN_REGISTRY, env, { timeoutMs });
    const activeProviders = providers.filter(provider => provider.ok).length;
    const publicProviders = providers.map(toPublicProviderHealth);
    const version = await checkAppVersion((env as any).SESSION, env);
    const status = activeProviders > 0 && !version.mismatch ? 'ok' : 'unavailable';
    const hasJev = typeof env.OPENROUTER_API_KEY === 'string' && env.OPENROUTER_API_KEY.trim().length > 0;

    return jsonResponse({
      status,
      generatedAt: new Date().toISOString(),
      providerCount: publicProviders.length,
      activeProviders,
      version,
      jev: {
        available: hasJev,
        model: typeof env.JEV_MODEL === 'string' ? env.JEV_MODEL : 'typesafe/jev-1.13',
      },
      providers: publicProviders,
    }, { requestId, status: activeProviders > 0 && !version.mismatch ? 200 : 503, headers: NO_STORE });
  } catch {
    return apiError({
      requestId,
      status: 500,
      code: 'HEALTH_CHECK_FAILED',
      message: 'Health check failed.',
      retryable: true,
      headers: NO_STORE,
    });
  }
};
