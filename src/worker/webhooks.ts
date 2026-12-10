import { constantTimeEqual, constantTimeHexEqual, hmacHex, randomId, sha256Hex } from './crypto';
import { writeAudit } from './audit';
import { decryptTrakteerConnectorSecrets, type TrakteerConnectorSecrets } from './trakteer-secrets';
import { HttpError } from './errors';
import { jsonResponse, readJson } from './http';
import { asRecord, optionalString, positiveInteger, requiredString } from './validation';
import { processPendingDeliveries } from './outbox';
import type { AdminAuth, Env, PaymentRow, WebhookEventPayload } from './types';

interface ProviderAccountRow {
  id: string;
  secret_ciphertext: string;
  is_active: number;
}

interface VerifiedEventInput {
  providerEventId: string;
  eventType: string;
  paymentId: string | null;
  referenceCode: string | null;
  providerReference: string;
  amount: number;
  currency: string;
  paidAt: string;
  authMethod: 'hmac-sha256';
  signatureVerified: true;
}

function parseProviderEvent(value: unknown): VerifiedEventInput {
  const root = asRecord(value);
  const providerEventId = requiredString(root.id ?? root.event_id, 'id', 160);
  const eventType = requiredString(root.event ?? root.type, 'event', 80).toLowerCase();
  const supported = new Set(['payment.verified', 'tip.verified', 'donation.settled']);
  if (!supported.has(eventType)) throw new HttpError(202, 'event_ignored', 'Event tidak termasuk event pembayaran terverifikasi yang didukung.');
  const data = asRecord(root.data);
  const state = requiredString(data.status, 'data.status', 32).toUpperCase();
  if (!['PAID', 'SUCCESS', 'SETTLED', 'VERIFIED'].includes(state)) {
    throw new HttpError(202, 'event_ignored', 'Event provider belum menunjukkan pembayaran terverifikasi.');
  }
  const paymentId = optionalString(data.payment_id, 'data.payment_id', 100);
  const referenceCode = optionalString(data.reference_code, 'data.reference_code', 100);
  if (!paymentId && !referenceCode) {
    throw new HttpError(400, 'payment_reference_required', 'data.payment_id atau data.reference_code wajib diisi.');
  }
  const providerReference = requiredString(data.provider_reference, 'data.provider_reference', 180);
  const amount = positiveInteger(data.amount, 'data.amount');
  const currency = requiredString(data.currency, 'data.currency', 8).toUpperCase();
  const paidAtValue = optionalString(data.paid_at, 'data.paid_at', 64);
  const now = new Date();
  const paidAt = paidAtValue ? new Date(paidAtValue) : now;
  if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > now.getTime() + 60_000) {
    throw new HttpError(400, 'invalid_paid_at', 'data.paid_at tidak valid atau berada di masa depan.');
  }
  return {
    providerEventId,
    eventType,
    paymentId,
    referenceCode,
    providerReference,
    amount,
    currency,
    paidAt: paidAt.toISOString(),
    authMethod: 'hmac-sha256',
    signatureVerified: true,
  };
}

export async function verifyTrakteerWebhookSignature(
  headers: Headers,
  rawBody: string,
  hmacSecret: string,
): Promise<void> {
  const signatureHeader = headers.get('x-trakteer-signature') || '';
  const tokenHeader = headers.get('x-webhook-token') || '';
  if (!signatureHeader || tokenHeader) {
    throw new HttpError(401, 'provider_signature_required', 'Settlement memerlukan X-Trakteer-Signature HMAC; X-Webhook-Token hanya menerima acknowledgment.');
  }
  const suppliedSignature = signatureHeader.startsWith('sha256=') ? signatureHeader.slice(7) : signatureHeader;
  const expectedSignature = await hmacHex(hmacSecret, rawBody, 31);
  if (!constantTimeHexEqual(suppliedSignature, expectedSignature)) {
    throw new HttpError(401, 'invalid_provider_signature', 'Signature Trakteer tidak valid.');
  }
}

export async function verifyTrakteerWebhookAuthentication(
  headers: Headers,
  rawBody: string,
  secrets: TrakteerConnectorSecrets,
): Promise<'hmac-sha256' | 'shared-token'> {
  const signatureHeader = headers.get('x-trakteer-signature') || '';
  const tokenHeader = headers.get('x-webhook-token') || '';
  if (Boolean(signatureHeader) === Boolean(tokenHeader)) {
    throw new HttpError(401, 'provider_auth_required', 'Kirim tepat satu header X-Webhook-Token (acknowledgment saja) atau X-Trakteer-Signature (HMAC untuk settlement).');
  }
  if (tokenHeader) {
    if (!constantTimeEqual(tokenHeader, secrets.nativeWebhookToken)) {
      throw new HttpError(401, 'invalid_provider_token', 'Token webhook Trakteer tidak valid.');
    }
    return 'shared-token';
  }
  await verifyTrakteerWebhookSignature(headers, rawBody, secrets.hmacSecret);
  return 'hmac-sha256';
}

async function getPaymentByReference(env: Env, event: VerifiedEventInput): Promise<PaymentRow | null> {
  const selector = event.paymentId && event.referenceCode
    ? 'p.id = ? AND p.reference_code = ?'
    : event.paymentId
      ? 'p.id = ?'
      : 'p.reference_code = ?';
  const params = event.paymentId && event.referenceCode
    ? [event.paymentId, event.referenceCode]
    : [event.paymentId || event.referenceCode];
  return env['bin-pay'].prepare(
    `SELECT p.id, p.order_id, p.app_id, p.reference_code, p.amount, p.currency, p.status,
            p.checkout_token_hash, p.expires_at, p.created_at, p.updated_at, p.paid_at,
            p.provider_reference, p.instructions_json, o.description AS order_description,
            o.external_reference, a.name AS app_name, a.webhook_url AS app_webhook_url,
            a.webhook_secret_ciphertext AS app_webhook_secret_ciphertext
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN applications a ON a.id = p.app_id
     WHERE ${selector}
     LIMIT 1`,
  ).bind(...params).first<PaymentRow>();
}

async function recordRejectedEvent(
  env: Env,
  providerAccountId: string,
  event: VerifiedEventInput,
  bodyHash: string,
  payment: PaymentRow | null,
  disposition: 'AMOUNT_MISMATCH' | 'CURRENCY_MISMATCH' | 'PAYMENT_NOT_FOUND' | 'PAYMENT_NOT_PENDING',
  requestId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const eventId = randomId('pevt');
  const summary = {
    event: event.eventType,
    auth_method: event.authMethod,
    amount: event.amount,
    currency: event.currency,
    provider_reference: event.providerReference,
    disposition,
  };
  await env['bin-pay'].prepare(
    `INSERT INTO payment_events
       (id, provider_account_id, provider_event_id, event_type, payment_id, body_hash,
        signature_verified, auth_verified, auth_method, amount, currency, provider_reference,
        disposition, payload_summary_json, received_at, processed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider_account_id, provider_event_id) DO NOTHING`,
  ).bind(eventId, providerAccountId, event.providerEventId, event.eventType, payment?.id ?? null, bodyHash,
    event.signatureVerified ? 1 : 0, event.authMethod, event.amount, event.currency, event.providerReference,
    disposition, JSON.stringify(summary), now, now).run();
  await writeAudit(env, {
    actorType: 'PROVIDER',
    action: `payment.provider_event.${disposition.toLowerCase()}`,
    targetType: 'payment',
    targetId: payment?.id ?? null,
    metadata: { provider_event_id: event.providerEventId, auth_method: event.authMethod, amount: event.amount, currency: event.currency },
    requestId,
  });
}

export async function handleTrakteerWebhook(
  request: Request,
  env: Env,
  executionContext: ExecutionContext,
  requestId: string,
): Promise<Response> {
  if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
  const signatureHeader = request.headers.get('x-trakteer-signature') || '';
  const tokenHeader = request.headers.get('x-webhook-token') || '';
  if (Boolean(signatureHeader) === Boolean(tokenHeader)) {
    throw new HttpError(401, 'provider_auth_required', 'Kirim tepat satu header X-Webhook-Token untuk ingress Trakteer atau X-Trakteer-Signature dari trusted settlement adapter.');
  }
  const { value, raw } = await readJson(request, 64 * 1024);

  // Native Trakteer ingress uses its static shared token, not an HMAC signature.
  // Prefer the Worker secret when configured; D1 remains a backward-compatible fallback.
  if (tokenHeader && env.TRAKTEER_WEBHOOK_TOKEN) {
    if (!constantTimeEqual(tokenHeader, env.TRAKTEER_WEBHOOK_TOKEN)) {
      throw new HttpError(401, 'invalid_provider_token', 'Token webhook Trakteer tidak valid.');
    }
    return jsonResponse({
      received: true,
      accepted: false,
      verified: false,
      disposition: 'SIGNATURE_REQUIRED',
    }, 202);
  }

  const provider = await env['bin-pay'].prepare(
    `SELECT id, secret_ciphertext, is_active FROM provider_accounts
     WHERE provider = 'trakteer' AND account_key = 'primary' AND is_active = 1 LIMIT 1`,
  ).first<ProviderAccountRow>();
  if (!provider) throw new HttpError(503, 'provider_not_configured', 'Trakteer Connector belum dikonfigurasi.');
  if (!env.CREDENTIALS_ENCRYPTION_KEY) throw new HttpError(503, 'encryption_not_configured', 'Secret enkripsi belum dikonfigurasi.');
  const secrets = await decryptTrakteerConnectorSecrets(provider.secret_ciphertext, env.CREDENTIALS_ENCRYPTION_KEY);
  const authMethod = await verifyTrakteerWebhookAuthentication(request.headers, raw, secrets);
  if (authMethod !== 'hmac-sha256') {
    return jsonResponse({
      received: true,
      accepted: false,
      verified: false,
      disposition: 'SIGNATURE_REQUIRED',
    }, 202);
  }
  const event = parseProviderEvent(value);
  const bodyHash = await sha256Hex(raw);
  const existing = await env['bin-pay'].prepare(
    `SELECT body_hash, payment_id, disposition FROM payment_events
     WHERE provider_account_id = ? AND provider_event_id = ? LIMIT 1`,
  ).bind(provider.id, event.providerEventId).first<{ body_hash: string; payment_id: string | null; disposition: string }>();
  if (existing) {
    if (existing.body_hash !== bodyHash) {
      throw new HttpError(409, 'provider_event_id_conflict', 'Provider memakai event id yang sama untuk payload berbeda.');
    }
    return jsonResponse({ received: true, duplicate: true, payment_id: existing.payment_id, disposition: existing.disposition });
  }

  const payment = await getPaymentByReference(env, event);
  if (!payment) {
    await recordRejectedEvent(env, provider.id, event, bodyHash, null, 'PAYMENT_NOT_FOUND', requestId);
    throw new HttpError(404, 'payment_not_found', 'Payment untuk event provider tidak ditemukan.');
  }
  if (event.currency !== payment.currency) {
    await recordRejectedEvent(env, provider.id, event, bodyHash, payment, 'CURRENCY_MISMATCH', requestId);
    throw new HttpError(409, 'currency_mismatch', 'Mata uang provider tidak sama dengan mata uang order.');
  }
  if (event.amount !== payment.amount) {
    await recordRejectedEvent(env, provider.id, event, bodyHash, payment, 'AMOUNT_MISMATCH', requestId);
    throw new HttpError(409, 'amount_mismatch', 'Nominal provider tidak sama persis dengan nominal order.');
  }
  if (payment.status !== 'PENDING' || payment.expires_at <= new Date().toISOString()) {
    await recordRejectedEvent(env, provider.id, event, bodyHash, payment, 'PAYMENT_NOT_PENDING', requestId);
    throw new HttpError(409, 'payment_not_pending', 'Payment sudah diproses, dibatalkan, atau kedaluwarsa.');
  }

  const now = new Date().toISOString();
  const eventRowId = randomId('pevt');
  const deliveryId = randomId('whd');
  const webhookPayload: WebhookEventPayload = {
    id: `cgs_${eventRowId}`,
    event: 'payment.paid',
    data: {
      payment_id: payment.id,
      order_id: payment.order_id,
      reference_code: payment.reference_code,
      external_reference: payment.external_reference ?? undefined,
      amount: payment.amount,
      currency: payment.currency,
      status: 'PAID',
      provider: 'trakteer',
      provider_reference: event.providerReference,
      paid_at: event.paidAt,
    } as WebhookEventPayload['data'],
  };
  const payloadJson = JSON.stringify(webhookPayload);
  const summary = {
    event: event.eventType,
    auth_method: event.authMethod,
    amount: event.amount,
    currency: event.currency,
    provider_reference: event.providerReference,
    disposition: 'ACCEPTED',
  };

  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `INSERT INTO payment_events
         (id, provider_account_id, provider_event_id, event_type, payment_id, body_hash,
          signature_verified, auth_verified, auth_method, amount, currency, provider_reference,
          disposition, payload_summary_json, received_at, processed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'ACCEPTED', ?, ?, ?)
       ON CONFLICT(provider_account_id, provider_event_id) DO NOTHING`,
    ).bind(eventRowId, provider.id, event.providerEventId, event.eventType, payment.id, bodyHash,
      event.signatureVerified ? 1 : 0, event.authMethod, event.amount, event.currency, event.providerReference,
      JSON.stringify(summary), now, now),
    env['bin-pay'].prepare(
      `UPDATE payments
       SET status = 'PAID', provider_account_id = ?, provider_reference = ?, provider_event_id = ?,
           paid_event_id = ?, paid_at = ?, updated_at = ?
       WHERE id = ? AND status = 'PENDING' AND amount = ? AND currency = ? AND expires_at > ?
         AND EXISTS (
           SELECT 1 FROM payment_events e
           WHERE e.id = ? AND e.provider_account_id = ? AND e.provider_event_id = ?
             AND e.body_hash = ? AND e.signature_verified = 1 AND e.auth_verified = 1
             AND e.auth_method = 'hmac-sha256'
         )`,
    ).bind(provider.id, event.providerReference, event.providerEventId, eventRowId, event.paidAt, now,
      payment.id, event.amount, event.currency, now, eventRowId, provider.id, event.providerEventId, bodyHash),
    env['bin-pay'].prepare(
      `UPDATE orders SET status = 'PAID', paid_at = ?, updated_at = ?
       WHERE id = ? AND status = 'PENDING'
         AND EXISTS (SELECT 1 FROM payments p WHERE p.order_id = orders.id AND p.status = 'PAID' AND p.paid_event_id = ?)`,
    ).bind(event.paidAt, now, payment.order_id, eventRowId),
    ...(payment.app_webhook_url ? [env['bin-pay'].prepare(
      `INSERT INTO webhook_deliveries
         (id, app_id, payment_id, payment_event_id, target_url, payload_json, status, attempt_count,
          max_attempts, next_attempt_at, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, 'PENDING', 0, 10, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM payments p WHERE p.id = ? AND p.status = 'PAID' AND p.paid_event_id = ?
       )
       ON CONFLICT(payment_event_id, app_id) DO NOTHING`,
    ).bind(deliveryId, payment.app_id, payment.id, eventRowId, payment.app_webhook_url, payloadJson, now, now, now, payment.id, eventRowId)] : []),
    env['bin-pay'].prepare(
      `INSERT INTO audit_logs
         (id, actor_admin_id, actor_type, action, target_type, target_id, metadata_json, request_id, created_at)
       SELECT ?, NULL, 'PROVIDER', 'payment.paid_verified', 'payment', ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM payments p WHERE p.id = ? AND p.status = 'PAID' AND p.paid_event_id = ?)`,
    ).bind(randomId('aud'), payment.id, JSON.stringify({ provider_event_id: event.providerEventId, auth_method: event.authMethod, amount: event.amount, currency: event.currency }), requestId, now, payment.id, eventRowId),
  ]);

  const after = await env['bin-pay'].prepare('SELECT status, paid_event_id FROM payments WHERE id = ? LIMIT 1')
    .bind(payment.id).first<{ status: string; paid_event_id: string | null }>();
  if (after?.status !== 'PAID' || after.paid_event_id !== eventRowId) {
    const duplicateEvent = await env['bin-pay'].prepare(
      'SELECT body_hash, payment_id, disposition FROM payment_events WHERE provider_account_id = ? AND provider_event_id = ? LIMIT 1',
    ).bind(provider.id, event.providerEventId).first<{ body_hash: string; payment_id: string | null; disposition: string }>();
    if (duplicateEvent?.body_hash === bodyHash && duplicateEvent.payment_id === payment.id) {
      return jsonResponse({ received: true, duplicate: true, payment_id: payment.id, status: after?.status ?? payment.status });
    }
    throw new HttpError(409, 'payment_state_conflict', 'Payment berubah saat event sedang diproses; tidak ada status PAID baru yang diterapkan.');
  }

  if (payment.app_webhook_url) executionContext.waitUntil(processPendingDeliveries(env, 10));
  return jsonResponse({
    received: true,
    verified: true,
    auth_method: event.authMethod,
    payment_id: payment.id,
    order_id: payment.order_id,
    status: 'PAID',
    webhook_queued: Boolean(payment.app_webhook_url),
  });
}

export async function replayWebhookDelivery(request: Request, env: Env, requestId: string, actor: AdminAuth): Promise<Response> {
  const { value } = await readJson(request);
  const body = asRecord(value);
  const id = requiredString(body.delivery_id, 'delivery_id', 180);
  const existing = await env['bin-pay'].prepare(
    'SELECT id, status, attempt_count FROM webhook_deliveries WHERE id = ? LIMIT 1',
  ).bind(id).first<{ id: string; status: string; attempt_count: number }>();
  if (!existing) throw new HttpError(404, 'delivery_not_found', 'Webhook delivery tidak ditemukan.');
  if (existing.status === 'IN_FLIGHT') throw new HttpError(409, 'delivery_in_flight', 'Webhook sedang dikirim.');
  const now = new Date().toISOString();
  await env['bin-pay'].prepare(
    `UPDATE webhook_deliveries SET status = 'PENDING', attempt_count = 0, next_attempt_at = ?,
       lease_token = NULL, lease_until = NULL, last_error = NULL, last_http_status = NULL,
       delivered_at = NULL, updated_at = ? WHERE id = ? AND status != 'IN_FLIGHT'`,
  ).bind(now, now, id).run();
  await writeAudit(env, {
    actor,
    action: 'webhook.delivery_replayed',
    targetType: 'webhook_delivery',
    targetId: id,
    metadata: { previous_status: existing.status, previous_attempt_count: existing.attempt_count },
    requestId,
  });
  return jsonResponse({ accepted: true, delivery_id: id, status: 'PENDING' }, 202);
}
