export type ProviderRole = 'fast' | 'balanced' | 'heavy' | 'fallback';

export interface Provider {
  id: string;
  name: string;
  role: ProviderRole;
  endpoint: string;
  model: string;
  timeoutMs: number;
  freeTier: boolean;
}

export const ZEN_REGISTRY: Provider[] = [
  {
    id: 'cerebras-llama',
    name: 'cerebras',
    role: 'balanced',
    endpoint: 'https://api.cerebras.ai/v1',
    // Cerebras dropped Llama models from its public catalog (404 as of 2026-07); gpt-oss-120b is its production model
    model: 'gpt-oss-120b',
    timeoutMs: 12000,
    freeTier: true,
  },
  {
    id: 'groq-fast',
    name: 'groq',
    role: 'fast',
    endpoint: 'https://api.groq.com/openai/v1',
    // Groq deprecated llama-3.1-8b-instant + llama-3.3-70b-versatile 2026-06-17 (404); openai/gpt-oss-20b is the published fast-tier migration target
    model: 'openai/gpt-oss-20b',
    timeoutMs: 18000,
    freeTier: true,
  },
  {
    id: 'gemini-flash',
    name: 'gemini',
    role: 'heavy',
    // Pages serves this app from Hong Kong. Gemini rejects that egress, so chat and health call a Worker placed in aws:us-east-1, which forwards to generativelanguage.googleapis.com.
    endpoint: 'https://tw-gemini-egress.cyrusalcala-agency.workers.dev',
    // gemini-2.0-flash shut down 2026-06-01 (404); gemini-flash-latest alias returns 400 on /v1beta/openai path (not a valid alias there); gemini-2.5-flash is GA and live-probed working on 2026-09-03
    model: 'gemini-2.5-flash',
    timeoutMs: 15000,
    freeTier: true,
  },
  {
    id: 'nvidia-fast',
    name: 'nvidia',
    role: 'fallback',
    endpoint: 'https://integrate.api.nvidia.com/v1',
    // meta/llama + nemotron IDs all return 410 Gone on this endpoint (2026-09) though GET /v1/models is healthy; openai/gpt-oss-20b is live-probed working here (2026-09-03)
    model: 'openai/gpt-oss-20b',
    timeoutMs: 12000,
    freeTier: true,
  },
  {
    id: 'openrouter-fast',
    name: 'openrouter',
    role: 'fallback',
    endpoint: 'https://openrouter.ai/api/v1',
    // Paid model: the public /api/v1/models list on 2026-12-04 prices
    // meta-llama/llama-3.1-8b-instruct at $0.05/M input and $0.08/M output,
    // and there is no :free variant. Eligibility gating keeps it unreachable.
    model: 'meta-llama/llama-3.1-8b-instruct',
    timeoutMs: 10000,
    freeTier: true,
  },
  {
    id: 'cloudflare-llama',
    name: 'cloudflare',
    role: 'fallback',
    endpoint: 'workers-ai',
    // @cf/meta/llama-3.1-8b-instruct was removed from Workers AI 2026-05-30; only the -fast variant remains
    model: '@cf/meta/llama-3.1-8b-instruct-fast',
    timeoutMs: 20000,
    freeTier: true,
  },
];

export function classifyQuery(messages: any[], intent: string): ProviderRole {
  const lastMsg = messages[messages.length - 1]?.content || '';
  const msgLen = String(lastMsg).length;

  if (intent === 'deep-reason' || intent === 'research' || msgLen > 1500) return 'heavy';
  if (msgLen <= 200 && intent === 'chat-fast') return 'fast';
  return 'balanced';
}

const ROLE_PRIORITY: Record<ProviderRole, ProviderRole[]> = {
  fast:     ['fast', 'balanced', 'heavy', 'fallback'],
  balanced: ['balanced', 'fast', 'heavy', 'fallback'],
  heavy:    ['heavy', 'balanced', 'fast', 'fallback'],
  fallback: ['fallback', 'heavy', 'balanced', 'fast'],
};

export function getProvidersForRole(role: ProviderRole): Provider[] {
  const priority = ROLE_PRIORITY[role];
  const selected: Provider[] = [];
  for (const r of priority) {
    for (const p of ZEN_REGISTRY) {
      if (p.role === r && !selected.find(s => s.id === p.id)) {
        selected.push(p);
      }
    }
  }
  return selected;
}

/** Free-tier gate for routing: OpenRouter models must be `:free` ids (2026-12-04: openrouter-fast is paid). */
export function isFreeTierEligible(p: Provider): boolean {
  return p.freeTier && (p.name !== 'openrouter' || p.model.endsWith(':free'));
}

export function getProvider(id: string): Provider | undefined {
  return ZEN_REGISTRY.find(p => p.id === id);
}