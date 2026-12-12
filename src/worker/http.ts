import { HttpError } from './errors';

const SUPPORT_PROVIDER_IMAGE_SOURCES = [
  'https://saweria.co',
  'https://bagibagi.co',
  'https://storage.sociabuzz.com',
  'https://tako.id',
  'https://sangu.id',
  'https://www.jajanin.id',
  'https://jajanin.id',
  'https://treetmi.id',
] as const;

export function jsonResponse(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  return new Response(JSON.stringify(data), { status, headers });
}

export function errorResponse(error: unknown, requestId: string): Response {
  if (error instanceof HttpError) {
    return jsonResponse({
      error: { code: error.code, message: error.message },
      request_id: requestId,
    }, error.status);
  }
  return jsonResponse({
    error: { code: 'internal_error', message: 'Permintaan tidak dapat diproses.' },
    request_id: requestId,
  }, 500);
}

export async function readJson(request: Request, maxBytes = 16_384): Promise<{ value: unknown; raw: string }> {
  const declaredLength = Number(request.headers.get('content-length') || '0');
  if (declaredLength > maxBytes) throw new HttpError(413, 'payload_too_large', 'Ukuran body melewati batas.');
  if (!request.body) throw new HttpError(400, 'invalid_json', 'Body JSON wajib diisi.');

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, 'payload_too_large', 'Ukuran body melewati batas.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let raw: string;
  try {
    raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new HttpError(400, 'invalid_json', 'Body harus menggunakan UTF-8 yang valid.');
  }
  try {
    return { value: JSON.parse(raw) as unknown, raw };
  } catch {
    throw new HttpError(400, 'invalid_json', 'Body harus berupa JSON yang valid.');
  }
}

export function requestId(request: Request): string {
  return request.headers.get('cf-ray') || crypto.randomUUID();
}

export function withSecurityHeaders(response: Response, assetPath?: string): Response {
  const headers = new Headers(response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('x-frame-options', 'DENY');
  // Keep external image access scoped to the public Support page's first-party provider marks.
  const supportImageSources = assetPath === '/support-developers.html' ? ` ${SUPPORT_PROVIDER_IMAGE_SOURCES.join(' ')}` : '';
  headers.set('content-security-policy', `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:${supportImageSources}; connect-src 'self'; font-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
