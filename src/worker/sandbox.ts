import { randomId, sha256Hex } from './crypto';
import { HttpError } from './errors';
import { jsonResponse, readJson } from './http';
import { asRecord } from './validation';
import { processPendingDeliveries } from './outbox';
import type { Env, WebhookEventPayload } from './types';

const SANDBOX_PROVIDER_ACCOUNT_ID = 'prv_cgs_sandbox';
type SandboxOutcome = 'PAID' | 'FAILED' | 'EXPIRED';

interface SandboxCheckoutRow {
  payment_id: string;
  order_id: string;
  app_id: string;
  reference_code: string;
  amount: number;
  currency: string;
  status: string;
  expires_at: string;
  external_reference: string | null;
  description: string | null;
  app_name: string;
  webhook_url: string | null;
  instructions_json: string | null;
  webhook_queued: number;
}

function parsePaymentChannel(instructionsJson: string | null): { payment_method?: string } {
  if (!instructionsJson) return {};
  try {
    const value = JSON.parse(instructionsJson) as Record<string, unknown>;
    return typeof value.payment_method === 'string' ? { payment_method: value.payment_method } : {};
  } catch {
    return {};
  }
}

export async function simulateSandboxPayment(
  request: Request,
  env: Env,
  token: string,
  executionContext: ExecutionContext,
): Promise<Response> {
  if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
  const { value } = await readJson(request, 8 * 1024);
  const body = asRecord(value);
  const outcome = typeof body.outcome === 'string' ? body.outcome.toUpperCase() : '';
  if (!['PAID', 'FAILED', 'EXPIRED'].includes(outcome)) {
    throw new HttpError(400, 'invalid_sandbox_outcome', 'Pilih hasil simulasi PAID, FAILED, atau EXPIRED.');
  }

  const tokenHash = await sha256Hex(token);
  const payment = await env['bin-pay'].prepare(
    `SELECT p.id AS payment_id, p.order_id, p.app_id, p.reference_code, p.amount, p.currency,
            p.status, p.expires_at, p.instructions_json, o.external_reference, o.description,
            a.name AS app_name, a.webhook_url,
            EXISTS(SELECT 1 FROM webhook_deliveries d WHERE d.payment_id = p.id AND d.app_id = p.app_id) AS webhook_queued
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN applications a ON a.id = p.app_id
     WHERE p.checkout_token_hash = ? AND p.provider_account_id = ? AND a.environment = 'sandbox'
     LIMIT 1`,
  ).bind(tokenHash, SANDBOX_PROVIDER_ACCOUNT_ID).first<SandboxCheckoutRow>();
  if (!payment) throw new HttpError(404, 'sandbox_checkout_not_found', 'Checkout sandbox tidak ditemukan atau token tidak valid.');

  const now = new Date();
  const nowIso = now.toISOString();
  if (payment.status !== 'PENDING') {
    return jsonResponse({
      payment_id: payment.payment_id,
      status: payment.status,
      environment: 'sandbox',
      already_simulated: true,
      webhook_queued: Number(payment.webhook_queued) === 1,
    });
  }

  const finalOutcome: SandboxOutcome = payment.expires_at <= nowIso ? 'EXPIRED' : outcome as SandboxOutcome;
  if (finalOutcome !== 'PAID') {
    await env['bin-pay'].batch([
      env['bin-pay'].prepare(
        `UPDATE payments SET status = ?, updated_at = ?
         WHERE id = ? AND app_id = ? AND provider_account_id = ? AND status = 'PENDING'
           AND (expires_at > ? OR ? = 'EXPIRED')`,
      ).bind(finalOutcome, nowIso, payment.payment_id, payment.app_id, SANDBOX_PROVIDER_ACCOUNT_ID, nowIso, finalOutcome),
      env['bin-pay'].prepare(
        `UPDATE orders SET status = ?, updated_at = ?
         WHERE id = ? AND app_id = ? AND status = 'PENDING'
           AND EXISTS (SELECT 1 FROM payments p WHERE p.id = ? AND p.status = ?)`,
      ).bind(finalOutcome, nowIso, payment.order_id, payment.app_id, payment.payment_id, finalOutcome),
    ]);
    const committed = await env['bin-pay'].prepare(
      `SELECT status FROM payments WHERE id = ? AND app_id = ? AND provider_account_id = ? LIMIT 1`,
    ).bind(payment.payment_id, payment.app_id, SANDBOX_PROVIDER_ACCOUNT_ID).first<{ status: string }>();
    if (!committed || committed.status === 'PENDING') {
      throw new HttpError(409, 'sandbox_payment_changed', 'Status pembayaran sandbox berubah sebelum simulasi selesai. Muat ulang checkout.');
    }
    return jsonResponse({
      payment_id: payment.payment_id,
      status: committed.status,
      environment: 'sandbox',
      ...(committed.status !== finalOutcome ? { already_simulated: true } : {}),
    });
  }

  const eventRowId = randomId('pevt_sandbox');
  const providerEventId = randomId('sandbox_evt');
  const providerReference = `sandbox_${payment.payment_id}`;
  const webhookPayload: WebhookEventPayload & { data: WebhookEventPayload['data'] & { environment: 'sandbox'; test_mode: true } } = {
    id: `cgs_${eventRowId}`,
    event: 'payment.paid',
    data: {
      payment_id: payment.payment_id,
      order_id: payment.order_id,
      reference_code: payment.reference_code,
      external_reference: payment.external_reference ?? undefined,
      amount: payment.amount,
      currency: payment.currency,
      status: 'PAID',
      provider: 'sandbox',
      ...parsePaymentChannel(payment.instructions_json),
      provider_reference: providerReference,
      paid_at: nowIso,
      environment: 'sandbox',
      test_mode: true,
    },
  };
  const payloadJson = JSON.stringify(webhookPayload);
  const bodyHash = await sha256Hex(payloadJson);
  const deliveryId = randomId('whd_sandbox');
  const eventSummary = JSON.stringify({
    event: 'sandbox.payment.simulated',
    environment: 'sandbox',
    outcome: 'PAID',
    reference_code: payment.reference_code,
    amount: payment.amount,
    currency: payment.currency,
    provider_reference: providerReference,
  });

  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `INSERT INTO payment_events (
         id, provider_account_id, provider_event_id, event_type, payment_id, body_hash,
         signature_verified, auth_verified, auth_method, amount, currency, provider_reference,
         disposition, payload_summary_json, received_at, processed_at
       )
       SELECT ?, ?, ?, 'sandbox.payment.simulated', ?, ?, 0, 1, 'shared-token', ?, ?, ?,
              'ACCEPTED', ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM payments p JOIN applications a ON a.id = p.app_id
         WHERE p.id = ? AND p.app_id = ? AND p.provider_account_id = ?
           AND p.status = 'PENDING' AND p.amount = ? AND p.currency = ?
           AND p.expires_at > ? AND a.environment = 'sandbox'
       )`,
    ).bind(eventRowId, SANDBOX_PROVIDER_ACCOUNT_ID, providerEventId, payment.payment_id, bodyHash,
      payment.amount, payment.currency, providerReference, eventSummary, nowIso, nowIso,
      payment.payment_id, payment.app_id, SANDBOX_PROVIDER_ACCOUNT_ID, payment.amount, payment.currency, nowIso),
    env['bin-pay'].prepare(
      `UPDATE payments
       SET status = 'PAID', provider_reference = ?, provider_event_id = ?, paid_event_id = ?,
           paid_at = ?, updated_at = ?
       WHERE id = ? AND app_id = ? AND provider_account_id = ? AND status = 'PENDING'
         AND amount = ? AND currency = ? AND expires_at > ?
         AND EXISTS (
           SELECT 1 FROM payment_events e
           WHERE e.id = ? AND e.provider_account_id = ? AND e.provider_event_id = ?
             AND e.auth_verified = 1 AND e.disposition = 'ACCEPTED'
             AND e.auth_method = 'shared-token' AND e.signature_verified = 0
             AND e.amount = ? AND e.currency = ? AND e.provider_reference = ?
         )`,
    ).bind(providerReference, providerEventId, eventRowId, nowIso, nowIso,
      payment.payment_id, payment.app_id, SANDBOX_PROVIDER_ACCOUNT_ID, payment.amount, payment.currency, nowIso,
      eventRowId, SANDBOX_PROVIDER_ACCOUNT_ID, providerEventId, payment.amount, payment.currency, providerReference),
    env['bin-pay'].prepare(
      `UPDATE orders SET status = 'PAID', paid_at = ?, updated_at = ?
       WHERE id = ? AND app_id = ? AND status = 'PENDING'
         AND EXISTS (
           SELECT 1 FROM payments p JOIN payment_events e ON e.id = p.paid_event_id
           WHERE p.id = ? AND p.order_id = orders.id AND p.app_id = orders.app_id AND p.status = 'PAID'
             AND p.paid_event_id = ? AND p.provider_account_id = ? AND p.provider_event_id = ?
             AND p.provider_reference = ? AND p.amount = orders.amount AND p.currency = orders.currency
             AND e.auth_verified = 1 AND e.disposition = 'ACCEPTED'
             AND e.auth_method = 'shared-token' AND e.signature_verified = 0
             AND e.amount = p.amount AND e.currency = p.currency
         )`,
    ).bind(nowIso, nowIso, payment.order_id, payment.app_id, payment.payment_id, eventRowId,
      SANDBOX_PROVIDER_ACCOUNT_ID, providerEventId, providerReference),
    env['bin-pay'].prepare(
      `INSERT INTO webhook_deliveries (
         id, app_id, payment_id, payment_event_id, target_url, payload_json, status,
         attempt_count, max_attempts, next_attempt_at, created_at, updated_at
       )
       SELECT ?, p.app_id, p.id, ?, a.webhook_url, ?, 'PENDING', 0, 10, ?, ?, ?
       FROM payments p JOIN applications a ON a.id = p.app_id
       WHERE p.id = ? AND p.app_id = ? AND p.status = 'PAID' AND p.paid_event_id = ?
         AND a.environment = 'sandbox' AND a.webhook_url IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM payment_events e
           WHERE e.id = p.paid_event_id AND e.payment_id = p.id
             AND e.provider_account_id = p.provider_account_id
             AND e.event_type = 'sandbox.payment.simulated' AND e.disposition = 'ACCEPTED'
             AND e.auth_verified = 1 AND e.auth_method = 'shared-token' AND e.signature_verified = 0
             AND e.amount = p.amount AND e.currency = p.currency
             AND e.provider_reference = p.provider_reference
         )
       ON CONFLICT(payment_event_id, app_id) DO NOTHING`,
    ).bind(deliveryId, eventRowId, payloadJson, nowIso, nowIso, nowIso,
      payment.payment_id, payment.app_id, eventRowId),
  ]);

  const committed = await env['bin-pay'].prepare(
    `SELECT p.status, p.paid_event_id,
            EXISTS(SELECT 1 FROM webhook_deliveries d WHERE d.payment_event_id = p.paid_event_id AND d.app_id = p.app_id) AS webhook_queued
     FROM payments p WHERE p.id = ? AND p.app_id = ? LIMIT 1`,
  ).bind(payment.payment_id, payment.app_id).first<{ status: string; paid_event_id: string | null; webhook_queued: number }>();
  if (!committed || committed.status !== 'PAID') {
    throw new HttpError(409, 'sandbox_payment_changed', 'Status pembayaran sandbox berubah sebelum simulasi selesai. Muat ulang checkout.');
  }
  if (Number(committed.webhook_queued) === 1) {
    executionContext.waitUntil(processPendingDeliveries(env, 10));
  }
  return jsonResponse({
    payment_id: payment.payment_id,
    status: committed.status,
    environment: 'sandbox',
    webhook_queued: Number(committed.webhook_queued) === 1,
    ...(committed.paid_event_id !== eventRowId ? { already_simulated: true } : {}),
  });
}
