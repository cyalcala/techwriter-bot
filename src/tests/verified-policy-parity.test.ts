import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  csrfAllows,
  healthDeepAllowed,
  isStateChanging,
  pickHealthSecret,
  toFetchSite,
  toMethod,
  toOriginCheck,
  turnstileDecision,
  type FetchSite,
  type HealthSecret,
  type Method,
  type OriginCheck,
  type VerifyOutcome,
} from '../lib/verified/policy';
import { checkCSRF } from '../lib/csrf';
import { isHealthAuthorized } from '../lib/health-auth';

interface PolicyVectors {
  turnstile: Array<{
    secretConfigured: boolean;
    tokenPresent: boolean;
    required: boolean;
    outcome: VerifyOutcome;
    allow: boolean;
  }>;
  stateChanging: Array<{ method: Method; stateChanging: boolean }>;
  csrf: Array<{
    method: Method;
    origin: OriginCheck;
    referer: OriginCheck;
    site: FetchSite;
    allow: boolean;
  }>;
  pickHealthSecret: Array<{
    healthTokenSet: boolean;
    statsPasswordSet: boolean;
    secret: HealthSecret;
  }>;
  healthDeep: Array<{
    secret: HealthSecret;
    credentialPresent: boolean;
    credentialMatches: boolean;
    allow: boolean;
  }>;
}

const vectors: PolicyVectors = JSON.parse(
  readFileSync(join(process.cwd(), 'src/lib/verified/fixtures/policy-vectors.json'), 'utf8'),
) as PolicyVectors;

const HOST = 'https://tw-bot.pages.dev';
const ALLOWED = 'https://allowed.test';

describe('TS policy port matches the generated Rust vectors', () => {
  it('loads every table with the expected number of rows', () => {
    expect(vectors.turnstile).toHaveLength(24);
    expect(vectors.stateChanging).toHaveLength(8);
    expect(vectors.csrf).toHaveLength(432);
    expect(vectors.pickHealthSecret).toHaveLength(4);
    expect(vectors.healthDeep).toHaveLength(12);
  });

  it('turnstile_decision table (24 rows)', () => {
    for (const row of vectors.turnstile) {
      expect(
        turnstileDecision(row.secretConfigured, row.tokenPresent, row.required, row.outcome),
        JSON.stringify(row),
      ).toBe(row.allow);
    }
  });

  it('is_state_changing table (8 rows)', () => {
    for (const row of vectors.stateChanging) {
      expect(isStateChanging(row.method), JSON.stringify(row)).toBe(row.stateChanging);
    }
  });

  it('csrf_allows table (432 rows)', () => {
    for (const row of vectors.csrf) {
      expect(
        csrfAllows(row.method, row.origin, row.referer, row.site),
        JSON.stringify(row),
      ).toBe(row.allow);
    }
  });

  it('pick_health_secret table (4 rows)', () => {
    for (const row of vectors.pickHealthSecret) {
      expect(
        pickHealthSecret(row.healthTokenSet, row.statsPasswordSet),
        JSON.stringify(row),
      ).toBe(row.secret);
    }
  });

  it('health_deep_allowed table (12 rows)', () => {
    for (const row of vectors.healthDeep) {
      expect(
        healthDeepAllowed(row.secret, row.credentialPresent, row.credentialMatches),
        JSON.stringify(row),
      ).toBe(row.allow);
    }
  });
});

function requestWithMethod(method: string, url: string, headers: Record<string, string> = {}): Request {
  // Node's Request rejects forbidden methods (TRACE, CONNECT) at construction;
  // override the getter so the classifier sees the method a real client sent.
  const request = new Request(url, { method: 'GET', headers });
  Object.defineProperty(request, 'method', { value: method, configurable: true });
  return request;
}

describe('checkCSRF is wired to the verified kernel', () => {
  const methods = ['GET', 'POST', 'DELETE', 'TRACE', 'PROPFIND'];
  const origins: Array<{ label: string; value: string | null }> = [
    { label: 'absent', value: null },
    { label: 'self', value: HOST },
    { label: 'allowed', value: ALLOWED },
    { label: 'evil', value: 'https://evil.test' },
    { label: 'garbage', value: 'not a url' },
  ];
  const referers: Array<{ label: string; value: string | null }> = [
    { label: 'absent', value: null },
    { label: 'same', value: `${HOST}/some/page` },
  ];
  const sites: Array<{ label: string; value: string | null }> = [
    { label: 'absent', value: null },
    { label: 'same-origin', value: 'same-origin' },
    { label: 'same-site', value: 'same-site' },
    { label: 'cross-site', value: 'cross-site' },
    { label: 'none', value: 'none' },
    { label: 'bogus', value: 'bogus' },
  ];

  it('matches csrfAllows(classified inputs) across methods, origins, referers and fetch sites', () => {
    for (const method of methods) {
      for (const origin of origins) {
        for (const referer of referers) {
          for (const site of sites) {
            const headers: Record<string, string> = {};
            if (origin.value !== null) headers.origin = origin.value;
            if (referer.value !== null) headers.referer = referer.value;
            if (site.value !== null) headers['sec-fetch-site'] = site.value;

            const request = requestWithMethod(method, `${HOST}/api/chat`, headers);
            const selfOrigin = new URL(request.url).origin;
            const expected = csrfAllows(
              toMethod(request.method),
              toOriginCheck(request.headers.get('origin'), selfOrigin, [ALLOWED]),
              toOriginCheck(request.headers.get('referer'), selfOrigin, [ALLOWED]),
              toFetchSite(request.headers.get('sec-fetch-site')),
            );

            expect(
              checkCSRF(request, [ALLOWED]),
              `${method} origin=${origin.label} referer=${referer.label} site=${site.label}`,
            ).toBe(expected);
          }
        }
      }
    }
  });

  it('treats unknown methods as state-changing: TRACE needs Sec-Fetch-Site', () => {
    expect(checkCSRF(requestWithMethod('TRACE', `${HOST}/api/chat`), [ALLOWED])).toBe(false);
    expect(
      checkCSRF(
        requestWithMethod('TRACE', `${HOST}/api/chat`, { 'sec-fetch-site': 'same-origin' }),
        [ALLOWED],
      ),
    ).toBe(true);
    expect(checkCSRF(requestWithMethod('PROPFIND', `${HOST}/api/chat`), [ALLOWED])).toBe(false);
  });
});

describe('isHealthAuthorized is wired to the verified kernel', () => {
  it('HEALTH_TOKEN wins over STATS_PASSWORD', () => {
    const env = { HEALTH_TOKEN: 'health-secret', STATS_PASSWORD: 'stats-secret' };
    expect(isHealthAuthorized(new Headers({ authorization: 'Bearer health-secret' }), env)).toBe(true);
    expect(isHealthAuthorized(new Headers({ authorization: 'Bearer stats-secret' }), env)).toBe(false);
  });

  it('denies empty and whitespace credentials', () => {
    const env = { HEALTH_TOKEN: 'health-secret' };
    for (const credential of ['', '   ', '\t']) {
      expect(isHealthAuthorized(new Headers({ authorization: `Bearer ${credential}` }), env)).toBe(false);
      expect(isHealthAuthorized(new Headers({ 'x-health-token': credential }), env)).toBe(false);
    }
  });

  it('denies everyone when no secret is configured', () => {
    expect(isHealthAuthorized(new Headers({ authorization: 'Bearer anything' }), {})).toBe(false);
    expect(isHealthAuthorized(new Headers({ 'x-health-token': 'anything' }), {})).toBe(false);
  });
});

describe('RequestGate order: provider access only after the security checks (TW-SEC, specs/tla/RequestGate.tla)', () => {
  const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  const idx = (s: string, needle: string) => {
    const i = s.indexOf(needle);
    expect(i, `missing ${needle}`).toBeGreaterThanOrEqual(0);
    return i;
  };

  it('chat: CSRF -> Turnstile -> any search/provider call', () => {
    const s = src('src/pages/api/chat.ts');
    const csrf = idx(s, 'checkCSRF(request)');
    const turnstile = idx(s, 'verifyTurnstile(');
    expect(csrf).toBeLessThan(turnstile);
    for (const provider of ['searchRouter(', 'routeChat(', 'fetchTranscript(']) {
      expect(turnstile).toBeLessThan(idx(s, provider));
    }
  });

  it('embed: CSRF -> Turnstile -> Workers AI', () => {
    const s = src('src/pages/api/embed.ts');
    const csrf = idx(s, 'checkCSRF(request)');
    const turnstile = idx(s, 'verifyTurnstile(');
    expect(csrf).toBeLessThan(turnstile);
    expect(turnstile).toBeLessThan(idx(s, 'env.AI.run('));
  });

  it('isStateChanging fails closed on an out-of-type runtime value', () => {
    expect(isStateChanging('TRACE' as never)).toBe(true);
  });
});

describe('Origin classifier (string work the kernel trusts)', () => {
  const allowed = ['https://tw-bot.pages.dev'];
  const self = 'https://preview.tw-bot.pages.dev';
  it.each([
    [null, 'absent'], ['', 'absent'],
    ['https://tw-bot.pages.dev', 'match'], ['https://tw-bot.pages.dev/chat?x=1', 'match'],
    ['https://preview.tw-bot.pages.dev', 'match'],
    ['https://evil.example', 'mismatch'], ['https://tw-bot.pages.dev.evil.example', 'mismatch'],
    ['http://tw-bot.pages.dev', 'mismatch'], ['null', 'mismatch'], ['not a url', 'mismatch'],
  ] as const)('%s -> %s', (raw, want) => {
    expect(toOriginCheck(raw, self, allowed)).toBe(want);
  });

  it('end to end: cross-site POST with a forged-looking Origin is rejected', () => {
    const req = (origin: string) => new Request('https://tw-bot.pages.dev/api/chat', { method: 'POST', headers: { origin } });
    expect(checkCSRF(req('https://evil.example'))).toBe(false);
    expect(checkCSRF(req('null'))).toBe(false);
    expect(checkCSRF(req('https://tw-bot.pages.dev'))).toBe(true);
  });
});
