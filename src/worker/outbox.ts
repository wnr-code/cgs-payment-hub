import { decryptSecret, hmacHex, randomId } from './crypto';
import type { Env } from './types';

interface DeliveryCandidate {
  id: string;
}

interface DeliveryRow {
  id: string;
  app_id: string;
  target_url: string;
  payload_json: string;
  attempt_count: number;
  max_attempts: number;
  lease_token: string;
  webhook_secret_ciphertext: string;
}

export function computeRetryDelaySeconds(attempt: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(60 * (2 ** Math.min(safeAttempt - 1, 10)), 21_600);
}

function nextAttemptIso(attempt: number, nowMs = Date.now()): string {
  return new Date(nowMs + computeRetryDelaySeconds(attempt) * 1000).toISOString();
}

// Route only the exact CINVO receiver through its dedicated binding.
export function cinvoCallbackTransport(env: Env, appId: string, url: string, init: RequestInit): Promise<Response> {
  if (env.CINVO_CALLBACK_APP_ID && appId === env.CINVO_CALLBACK_APP_ID &&
      url === 'https://cinvo.zevo.biz.id/api/zevo-pay/webhook' && env.CINVO_CALLBACK_SERVICE) {
    return env.CINVO_CALLBACK_SERVICE.fetch(url, init);
  }
  return fetch(url, init);
}

async function processOne(env: Env, deliveryId: string): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const leaseToken = randomId('lease');
  const leaseUntil = new Date(now.getTime() + 30_000).toISOString();
  const reserved = await env['bin-pay'].prepare(
    `UPDATE webhook_deliveries
     SET status = 'IN_FLIGHT', lease_token = ?, lease_until = ?, attempt_count = attempt_count + 1, updated_at = ?
     WHERE id = ? AND (
       (status = 'PENDING' AND next_attempt_at <= ?) OR
       (status = 'IN_FLIGHT' AND lease_until <= ?)
     )`,
  ).bind(leaseToken, leaseUntil, nowIso, deliveryId, nowIso, nowIso).run();
  if ((reserved.meta?.changes ?? 0) !== 1) return;

  const delivery = await env['bin-pay'].prepare(
    `SELECT d.id, d.app_id, d.target_url, d.payload_json, d.attempt_count, d.max_attempts,
            d.lease_token, a.webhook_secret_ciphertext
     FROM webhook_deliveries d JOIN applications a ON a.id = d.app_id
     WHERE d.id = ? AND d.lease_token = ? LIMIT 1`,
  ).bind(deliveryId, leaseToken).first<DeliveryRow>();
  if (!delivery) return;

  let statusCode: number | null = null;
  let latencyMs: number | null = null;
  let errorMessage: string | null = null;
  const attemptStartedAt = Date.now();
  try {
    if (!env.CREDENTIALS_ENCRYPTION_KEY) throw new Error('Webhook secret encryption is not configured.');
    const secret = await decryptSecret(delivery.webhook_secret_ciphertext, env.CREDENTIALS_ENCRYPTION_KEY);
    const parsedPayload = JSON.parse(delivery.payload_json) as { id?: unknown };
    if (typeof parsedPayload.id !== 'string' || !parsedPayload.id) throw new Error('Stored webhook payload has no event id.');
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = await hmacHex(secret, `${timestamp}.${delivery.payload_json}`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await cinvoCallbackTransport(env, delivery.app_id, delivery.target_url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'CGS-Payment-Hub/1.0',
          'x-cgs-event-id': parsedPayload.id,
          'x-cgs-delivery-id': delivery.id,
          'x-cgs-timestamp': timestamp,
          'x-cgs-signature': `sha256=${signature}`,
        },
        body: delivery.payload_json,
        redirect: 'manual',
        signal: controller.signal,
      });
      statusCode = response.status;
      await response.body?.cancel();
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    errorMessage = 'Webhook request failed or timed out.';
  }
  latencyMs = Math.max(0, Date.now() - attemptStartedAt);

  const completedAt = new Date().toISOString();
  if (statusCode !== null && statusCode >= 200 && statusCode < 300) {
    await env['bin-pay'].prepare(
      `UPDATE webhook_deliveries
       SET status = 'DELIVERED', last_http_status = ?, latency_ms = ?, last_error = NULL, lease_token = NULL,
           lease_until = NULL, delivered_at = ?, updated_at = ?
       WHERE id = ? AND lease_token = ?`,
    ).bind(statusCode, latencyMs, completedAt, completedAt, delivery.id, leaseToken).run();
    await env['bin-pay'].prepare(
      `INSERT INTO audit_logs (id, actor_admin_id, actor_type, action, target_type, target_id, metadata_json, request_id, created_at)
       VALUES (?, NULL, 'SYSTEM', 'webhook.delivery_succeeded', 'webhook_delivery', ?, ?, NULL, ?)`,
    ).bind(randomId('aud'), delivery.id, JSON.stringify({ http_status: statusCode, attempt: delivery.attempt_count }), completedAt).run();
    return;
  }

  const dead = delivery.attempt_count >= delivery.max_attempts;
  const nextAttempt = nextAttemptIso(delivery.attempt_count);
  await env['bin-pay'].prepare(
    `UPDATE webhook_deliveries
     SET status = ?, last_http_status = ?, latency_ms = ?, last_error = ?, next_attempt_at = ?,
         lease_token = NULL, lease_until = NULL, updated_at = ?
     WHERE id = ? AND lease_token = ?`,
  ).bind(dead ? 'DEAD' : 'PENDING', statusCode, latencyMs, errorMessage ?? `Webhook returned HTTP ${statusCode}.`,
    nextAttempt, completedAt, delivery.id, leaseToken).run();
  await env['bin-pay'].prepare(
    `INSERT INTO audit_logs (id, actor_admin_id, actor_type, action, target_type, target_id, metadata_json, request_id, created_at)
     VALUES (?, NULL, 'SYSTEM', 'webhook.delivery_failed', 'webhook_delivery', ?, ?, NULL, ?)`,
  ).bind(randomId('aud'), delivery.id,
    JSON.stringify({ http_status: statusCode, attempt: delivery.attempt_count, retry_scheduled: !dead }), completedAt).run();
}

export async function processPendingDeliveries(env: Env, limit = 20): Promise<void> {
  const now = new Date().toISOString();
  const rows = await env['bin-pay'].prepare(
    `SELECT id FROM webhook_deliveries
     WHERE (status = 'PENDING' AND next_attempt_at <= ?)
        OR (status = 'IN_FLIGHT' AND lease_until <= ?)
     ORDER BY next_attempt_at ASC LIMIT ?`,
  ).bind(now, now, Math.max(1, Math.min(limit, 50))).all<DeliveryCandidate>();
  await Promise.all((rows.results ?? []).map((row) => processOne(env, row.id)));
}

export async function expirePendingPayments(env: Env): Promise<void> {
  const now = new Date().toISOString();
  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `UPDATE payments SET status = 'EXPIRED', updated_at = ?
       WHERE status = 'PENDING' AND expires_at <= ?`,
    ).bind(now, now),
    env['bin-pay'].prepare(
      `UPDATE orders SET status = 'EXPIRED', updated_at = ?
       WHERE status = 'PENDING' AND EXISTS (SELECT 1 FROM payments p WHERE p.order_id = orders.id AND p.status = 'EXPIRED')`,
    ).bind(now),
  ]);
}

const IDEMPOTENCY_CLEANUP_BATCH_SIZE = 500;

export async function cleanupExpiredIdempotencyRecords(env: Env): Promise<void> {
  const now = new Date().toISOString();
  await env['bin-pay'].prepare(
    `DELETE FROM idempotency_records
     WHERE rowid IN (
       SELECT rowid FROM idempotency_records
       WHERE expires_at <= ?
       ORDER BY expires_at ASC
       LIMIT ?
     )`,
  ).bind(now, IDEMPOTENCY_CLEANUP_BATCH_SIZE).run();
}

export async function cleanupExpiredPublicSupportRateLimits(env: Env): Promise<void> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  await env['bin-pay'].prepare(
    'DELETE FROM public_support_rate_limits WHERE window_start < ?',
  ).bind(cutoff).run();
}
