import type { RawJudgmentResponse } from './types';

const DEFAULT_JEV_MODEL = 'typesafe/jev-1.13';
const DEFAULT_BASE_URL = 'https://openrouter.ai/api';
const DEFAULT_TIMEOUT_MS = 15000;

export interface CallJevOptions {
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  env?: Record<string, unknown>;
}

export function resolveOpenRouterApiKey(env?: Record<string, unknown>): string {
  // An explicit key on the passed env wins, including an empty string.
  // Missing property falls through to process and import.meta.
  if (env && Object.prototype.hasOwnProperty.call(env, 'OPENROUTER_API_KEY')) {
    const value = env.OPENROUTER_API_KEY;
    return typeof value === 'string' ? value.trim() : '';
  }

  // 2. Check process.env (Node / SSR)
  if (typeof process !== 'undefined' && process.env && process.env.OPENROUTER_API_KEY) {
    const key = process.env.OPENROUTER_API_KEY.trim();
    if (key) return key;
  }

  // 3. Check import.meta.env (Vite / Astro)
  try {
    const metaEnv = (import.meta as any)?.env?.OPENROUTER_API_KEY;
    if (typeof metaEnv === 'string' && metaEnv.trim()) {
      return metaEnv.trim();
    }
  } catch {}

  return '';
}

export async function callJevSystemOne(
  state: string,
  questions: Record<string, { type: 'choice' | 'score' | 'noul'; instructions: string; criteria?: Record<string, string> }>,
  options: CallJevOptions = {},
): Promise<RawJudgmentResponse> {
  const enabled = options.env?.JEV_ENABLED;
  if (typeof enabled === 'string' && enabled.trim().toLowerCase() === 'false') {
    return {
      ok: false,
      error: 'JEV is disabled',
      fallback: true,
    };
  }

  const apiKey = resolveOpenRouterApiKey(options.env);
  if (!apiKey) {
    return {
      ok: false,
      error: 'OPENROUTER_API_KEY is not configured',
      fallback: true,
    };
  }

  const model = options.model || (options.env?.JEV_MODEL as string) || (typeof process !== 'undefined' ? process.env?.JEV_MODEL : undefined) || DEFAULT_JEV_MODEL;
  const baseUrl = (options.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${baseUrl}/v1/systemone`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        state,
        questions,
      }),
      signal: controller.signal,
    });

    clearTimeout(timer);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        error: `HTTP ${res.status}: ${errText.slice(0, 300)}`,
        fallback: true,
      };
    }

    const data = await res.json() as any;
    const answers = data.answers || {};
    const primaryAnswer = Object.values(answers)[0] as any;

    return {
      ok: true,
      decision: primaryAnswer?.choice,
      confidence: primaryAnswer?.confidence ?? 0,
      probabilities: primaryAnswer?.probabilities ?? {},
      answers,
      usage: data.usage,
      model: data.model || model,
      fallback: false,
    };
  } catch (err: any) {
    clearTimeout(timer);
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'JEV request timed out' : (err?.message || 'Network error'),
      fallback: true,
    };
  }
}
