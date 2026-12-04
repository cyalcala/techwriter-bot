function readEnvString(env: Record<string, unknown>, key: string): string {
  const value = env[key];
  return typeof value === 'string' ? value.trim() : '';
}

function safeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

/** The secret that unlocks the provider-pinging health check, if one is configured. */
export function getHealthSecret(env: Record<string, unknown>): string {
  return readEnvString(env, 'HEALTH_TOKEN') || readEnvString(env, 'STATS_PASSWORD');
}

/**
 * Deep health pings every AI provider and spends real quota, so it needs a
 * secret: `Authorization: Bearer <secret>` or `x-health-token: <secret>`. The
 * secret is HEALTH_TOKEN, falling back to the existing STATS_PASSWORD. With
 * neither configured the deep check is disabled for everyone.
 */
export function isHealthAuthorized(headers: Headers, env: Record<string, unknown>): boolean {
  const expected = getHealthSecret(env);
  if (!expected) return false;

  const bearer = (headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || '';
  const explicit = headers.get('x-health-token')?.trim() || '';
  const provided = bearer || explicit;

  return provided ? safeEquals(provided, expected) : false;
}
