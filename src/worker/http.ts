import { HttpError } from './errors';
import type { MidtransSnapEnvironment } from './midtrans-snap';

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

export function withSecurityHeaders(
  response: Response,
  midtransSnapEnvironment?: MidtransSnapEnvironment,
): Response {
  const headers = new Headers(response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('x-frame-options', 'DENY');

  if (midtransSnapEnvironment) {
    const appOrigin = midtransSnapEnvironment === 'sandbox'
      ? 'https://app.sandbox.midtrans.com'
      : 'https://app.midtrans.com';
    const apiOrigin = midtransSnapEnvironment === 'sandbox'
      ? 'https://api.sandbox.midtrans.com'
      : 'https://api.midtrans.com';
    headers.set('content-security-policy', [
      "default-src 'self'",
      `script-src 'self' ${appOrigin}`,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: ${appOrigin} ${apiOrigin}`,
      `connect-src 'self' ${appOrigin} ${apiOrigin}`,
      `font-src 'self' ${appOrigin}`,
      `frame-src ${appOrigin} ${apiOrigin}`,
      `form-action 'self' ${appOrigin}`,
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
    ].join('; '));
  } else {
    headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
