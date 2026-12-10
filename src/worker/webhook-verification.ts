import { authenticateAdmin } from './auth';
import { writeAudit } from './audit';
import { decryptSecret, hmacHex, randomId } from './crypto';
import { HttpError } from './errors';
import { jsonResponse } from './http';
import type { Env } from './types';
import { validateWebhookUrl } from './validation';

const VERIFICATION_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BODY_BYTES = 2_048;

type VerificationResult = {
  status: 'VERIFIED' | 'FAILED';
  tested_at: string;
  verified_at: string | null;
  http_status: number | null;
  latency_ms: number;
  error: string | null;
};

function resultMessage(status: number | null, failure: string | null): string | null {
  if (status !== null && status >= 200 && status < 300 && !failure) return null;
  if (failure === 'timeout') return 'Endpoint tidak merespons dalam 8 detik.';
  if (failure === 'network') return 'CGS Pay tidak dapat terhubung ke endpoint webhook.';
  if (failure === 'redirect') return 'Endpoint mengalihkan request. Gunakan URL HTTPS final tanpa redirect.';
  if (failure === 'response_too_large') return 'Respons endpoint melebihi batas 2 KB.';
  if (failure === 'invalid_response') return 'Respons sukses endpoint bukan JSON challenge yang valid.';
  if (status === null) return 'Pengujian endpoint gagal sebelum menerima respons HTTP.';
  return `Endpoint menjawab HTTP ${status}; periksa route webhook dan dukungan event webhook.test.`;
}

function safeResponseDiagnostic(text: string): string | null {
  try {
    const payload = JSON.parse(text) as Record<string, unknown>;
    const nestedError = payload.error && typeof payload.error === 'object'
      ? payload.error as Record<string, unknown>
      : null;
    const candidate = typeof payload.error === 'string'
      ? payload.error
      : (typeof nestedError?.code === 'string' ? nestedError.code : null) ??
        (typeof nestedError?.message === 'string' ? nestedError.message : null) ??
        (typeof payload.message === 'string' ? payload.message : null);
    return candidate?.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 250) || null;
  } catch {
    return null;
  }
}

async function readBoundedResponse(response: Response): Promise<{ text: string; tooLarge: boolean }> {
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > MAX_RESPONSE_BODY_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return { text: '', tooLarge: true };
  }
  const reader = response.body?.getReader();
  if (!reader) return { text: '', tooLarge: false };
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_RESPONSE_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return { text: '', tooLarge: true };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(bytes), tooLarge: false };
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.name === 'AbortError') return 'timeout';
  return error instanceof Error ? error.message : 'Webhook test failed.';
}

export async function verifyApplicationWebhook(
  request: Request,
  env: Env,
  appId: string,
  requestId: string,
): Promise<Response> {
  const actor = await authenticateAdmin(request, env);
  const app = await env['bin-pay'].prepare(
    `SELECT a.id, a.name, a.webhook_url, a.webhook_secret_ciphertext,
            a.webhook_verification_status, a.webhook_last_tested_at, a.webhook_verified_at,
            a.webhook_last_test_http_status, a.webhook_last_test_latency_ms, a.webhook_last_test_error
     FROM applications a WHERE a.id = ? LIMIT 1`,
  ).bind(appId).first<{
    id: string;
    name: string;
    webhook_url: string | null;
    webhook_secret_ciphertext: string;
    webhook_verification_status: string;
    webhook_last_tested_at: string | null;
    webhook_verified_at: string | null;
    webhook_last_test_http_status: number | null;
    webhook_last_test_latency_ms: number | null;
    webhook_last_test_error: string | null;
  }>();
  if (!app) throw new HttpError(404, 'application_not_found', 'Aplikasi tidak ditemukan.');
  if (!app.webhook_url) throw new HttpError(400, 'webhook_url_required', 'Tambahkan URL webhook sebelum menjalankan tes.');
  const webhookUrl = validateWebhookUrl(app.webhook_url);
  if (!webhookUrl) throw new HttpError(400, 'webhook_url_required', 'Tambahkan URL webhook sebelum menjalankan tes.');
  if (!env.CREDENTIALS_ENCRYPTION_KEY) throw new HttpError(503, 'verification_unavailable', 'Secret webhook tidak tersedia untuk verifikasi.');

  let webhookSecret: string;
  try {
    webhookSecret = await decryptSecret(app.webhook_secret_ciphertext, env.CREDENTIALS_ENCRYPTION_KEY);
  } catch {
    throw new HttpError(503, 'verification_unavailable', 'Secret webhook tidak dapat dibaca.');
  }

  const testedAt = new Date().toISOString();
  const eventId = randomId('cgs_test_evt');
  const deliveryId = randomId('cgs_test_del');
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const body = JSON.stringify({
    id: eventId,
    event: 'webhook.test',
    data: {
      challenge: randomId('challenge'),
      application_id: app.id,
      tested_at: testedAt,
    },
  });
  const signature = await hmacHex(webhookSecret, `${timestamp}.${body}`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort('timeout'), VERIFICATION_TIMEOUT_MS);
  const started = Date.now();
  let httpStatus: number | null = null;
  let failure: string | null = null;
  let responseMessage: string | null = null;
  let diagnostic: string | null = null;

  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        'X-CGS-Event-ID': eventId,
        'X-CGS-Delivery-ID': deliveryId,
        'X-CGS-Timestamp': timestamp,
        'X-CGS-Signature': `sha256=${signature}`,
      },
      body,
    });
    httpStatus = response.status;
    if (response.status >= 300 && response.status < 400) {
      failure = 'redirect';
      await response.body?.cancel().catch(() => undefined);
    } else {
      const responseBody = await readBoundedResponse(response);
      if (responseBody.tooLarge) {
        failure = 'response_too_large';
      } else if (response.ok) {
        try {
          const payload = JSON.parse(responseBody.text) as Record<string, unknown>;
          const challenge = (JSON.parse(body) as { data: { challenge: string } }).data.challenge;
          if (payload.event !== 'webhook.test' || payload.challenge !== challenge) {
            failure = 'invalid_response';
          } else if (typeof payload.message === 'string' && payload.message.trim()) {
            responseMessage = payload.message.trim().slice(0, 500);
          }
        } catch {
          failure = 'invalid_response';
        }
      } else {
        diagnostic = safeResponseDiagnostic(responseBody.text);
      }
    }
  } catch (error) {
    failure = controller.signal.aborted ? 'timeout' : 'network';
    diagnostic = controller.signal.aborted ? '' : errorText(error).slice(0, 500);
  } finally {
    clearTimeout(timeout);
  }

  const latencyMs = Date.now() - started;
  const endpointError = resultMessage(httpStatus, failure);
  const result: VerificationResult = {
    status: endpointError ? 'FAILED' : 'VERIFIED',
    tested_at: testedAt,
    verified_at: endpointError ? null : testedAt,
    http_status: httpStatus,
    latency_ms: latencyMs,
    error: endpointError ? [endpointError, diagnostic].filter(Boolean).join(' ') : null,
  };
  const persisted = await env['bin-pay'].prepare(
    `UPDATE applications
     SET webhook_verification_status = ?, webhook_last_tested_at = ?, webhook_verified_at = ?,
         webhook_last_test_http_status = ?, webhook_last_test_latency_ms = ?, webhook_last_test_error = ?,
         updated_at = ?
     WHERE id = ? AND webhook_url = ?`,
  ).bind(result.status, result.tested_at, result.verified_at, result.http_status, result.latency_ms,
    result.error, testedAt, appId, webhookUrl).run();
  if (persisted.meta.changes === 0) {
    throw new HttpError(409, 'webhook_url_changed', 'URL webhook berubah saat tes berlangsung. Simpan URL terbaru lalu jalankan tes kembali.');
  }
  await writeAudit(env, {
    actor,
    action: `application.webhook.${result.status === 'VERIFIED' ? 'verified' : 'verification_failed'}`,
    targetType: 'application',
    targetId: appId,
    metadata: {
      status: result.status,
      http_status: result.http_status,
      latency_ms: result.latency_ms,
      error: result.error,
    },
    requestId,
  });
  return jsonResponse({ application_id: appId, webhook_url: webhookUrl, verification: result, receiver_message: responseMessage });
}
