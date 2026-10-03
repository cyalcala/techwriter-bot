export const GEMINI_UPSTREAM = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

function presentedBearer(request: Request): string {
  const header = request.headers.get('Authorization') ?? '';
  const prefix = 'Bearer ';
  if (!header.startsWith(prefix)) return '';
  return header.slice(prefix.length).trim();
}

function timingSafeEqualBytes(left: Uint8Array, right: Uint8Array): boolean {
  const subtle = crypto.subtle as { timingSafeEqual?: (a: BufferSource, b: BufferSource) => boolean };
  if (typeof subtle.timingSafeEqual === 'function') return subtle.timingSafeEqual(left, right);
  let mismatch = 0;
  for (let index = 0; index < left.byteLength; index += 1) mismatch |= left[index] ^ right[index];
  return mismatch === 0;
}

function sameSecret(presented: string, expected: string): boolean {
  const encodedPresented = new TextEncoder().encode(presented);
  const encodedExpected = new TextEncoder().encode(expected);
  if (encodedPresented.byteLength === 0 || encodedPresented.byteLength !== encodedExpected.byteLength) return false;
  return timingSafeEqualBytes(encodedPresented, encodedExpected);
}

export async function handleGeminiEgress(request: Request, key: string, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (url.pathname !== '/openai/chat/completions') return new Response('Not found', { status: 404 });
  const storedKey = key.trim();
  if (!sameSecret(presentedBearer(request), storedKey)) return new Response('Unauthorized', { status: 401 });

  const headers = new Headers();
  headers.set('Authorization', `Bearer ${storedKey}`);
  headers.set('Content-Type', request.headers.get('Content-Type') || 'application/json');
  const accept = request.headers.get('Accept');
  if (accept) headers.set('Accept', accept);

  return fetchImpl(GEMINI_UPSTREAM, {
    method: 'POST',
    headers,
    body: request.body,
  });
}
