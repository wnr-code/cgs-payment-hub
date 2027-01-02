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

type ProviderAuthMethod = 'hmac-sha256' | 'shared-token';

interface ProviderEventInput {
  providerEventId: string;
  eventType: string;
  paymentId: string | null;
  referenceCode: string | null;
  providerReference: string;
  amount: number;
  price: number | null;
  netAmount: number | null;
  currency: string;
  paidAt: string;
  paidAtSource: 'provider_paid_at' | 'provider_created_at' | 'received_at';
  authMethod: ProviderAuthMethod;
  signatureVerified: boolean;
}

const SETTLED_STATES = new Set(['PAID', 'SUCCESS', 'SETTLED', 'VERIFIED']);
const NORMALIZED_ADAPTER_EVENTS = new Set(['payment.verified', 'tip.verified', 'donation.settled']);

function normalizeReferenceCode(value: string): string {
  const trimmed = value.trim();
  const bracketed = /^\[([^\]]+)\]$/.exec(trimmed);
  const code = (bracketed?.[1] ?? trimmed).trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{2,99}$/.test(code)) {
    throw new HttpError(400, 'invalid_payment_reference', 'Kode referensi pembayaran tidak valid.');
  }
  return code;
}

function referenceFromMessage(value: string | null): string | null {
  if (!value) return null;
  const message = value.trimEnd();
  // Match the generated footer at the end even if Trakteer normalizes line
  // breaks in the supporter message to spaces before sending its callback.
  const identityFooter = /(?:^|\s)Support:\s+[\s\S]*\|\s*([A-Z0-9][A-Z0-9-]{2,99})\s*$/i.exec(message);
  if (identityFooter?.[1]) return identityFooter[1].toUpperCase();

  // Keep accepting the original reference-only message for in-flight and
  // historical Trakteer sessions created before app identity footers existed.
  const matches = [...value.matchAll(/\[([A-Z0-9][A-Z0-9-]{2,99})\]/gi)];
  if (matches.length !== 1 || !matches[0]?.[1]) return null;
  return matches[0][1].toUpperCase();
}

function eventObject(root: Record<string, unknown>): Record<string, unknown> {
  if (root.data === undefined || root.data === null) return root;
  return asRecord(root.data);
}

function requiredIdentifier(value: unknown, field: string, maxLength: number): string {
  const normalized = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return requiredString(normalized, field, maxLength);
}

function parseProviderAmount(value: unknown): number {
  const normalized = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  return positiveInteger(normalized, 'amount', 1, 10_000_000);
}

// net_amount is optional audit data, not a settlement input. Preserve a valid
// non-negative integer, but never reject a valid gross payment because this
// provider-side reporting field is zero or malformed.
function parseOptionalNetAmount(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const normalized = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  return typeof normalized === 'number' && Number.isSafeInteger(normalized) && normalized >= 0 && normalized <= 10_000_000
    ? normalized
    : null;
}

export function parseTrakteerProviderEvent(value: unknown, authMethod: ProviderAuthMethod): ProviderEventInput {
  const root = asRecord(value);
  const data = eventObject(root);
  const rawEventType = data.event ?? data.event_type ?? data.type ?? root.event ?? root.event_type ?? root.type;
  const eventType = rawEventType === undefined || rawEventType === null || rawEventType === ''
    ? 'trakteer.transaction'
    : requiredString(rawEventType, 'event', 80).toLowerCase();
  if (authMethod === 'hmac-sha256' && !NORMALIZED_ADAPTER_EVENTS.has(eventType)) {
    throw new HttpError(202, 'event_ignored', 'Event adapter tidak termasuk event settlement terverifikasi yang didukung.');
  }

  const stateValue = [
    data.status, data.payment_status, data.transaction_status,
    root.status, root.payment_status, root.transaction_status,
  ].find((candidate) => candidate !== undefined && candidate !== null && candidate !== '');
  const state = typeof stateValue === 'string' ? stateValue.trim().toUpperCase() : '';
  const hasState = stateValue !== undefined;
  // Trakteer sends native transaction callbacks only for completed support, and
  // some native payload versions omit a status field. If present, status must
  // still be a success state; normalized adapter events require it explicitly.
  if ((authMethod === 'hmac-sha256' && !state) || (hasState && !SETTLED_STATES.has(state))) {
    throw new HttpError(202, 'event_ignored', 'Event belum menunjukkan pembayaran yang berhasil.');
  }

  const providerEventId = requiredIdentifier(
    data.transaction_id ?? root.transaction_id ?? (authMethod === 'hmac-sha256' ? root.id ?? root.event_id : undefined),
    'transaction_id',
    160,
  );
  if (authMethod === 'shared-token' && /^test[-_]/i.test(providerEventId)) {
    throw new HttpError(
      202,
      'trakteer_test_event',
      'Event simulasi Trakteer diterima, tetapi event test tidak dapat menyelesaikan payment.',
    );
  }
  const paymentId = optionalString(data.payment_id ?? root.payment_id, 'payment_id', 100);
  const directReference = optionalString(data.reference_code ?? root.reference_code, 'reference_code', 100);
  const message = optionalString(
    data.supporter_message ?? data.support_message ?? data.message ??
      root.supporter_message ?? root.support_message ?? root.message,
    'supporter_message',
    2048,
  );
  const referenceCode = directReference
    ? normalizeReferenceCode(directReference)
    : referenceFromMessage(message);
  if (!referenceCode) {
    throw new HttpError(400, 'payment_reference_required', 'transaction harus memuat kode referensi yang dibuat Zevo Pay pada pesan dukungan atau reference_code.');
  }

  // Trakteer's documented native payload calls the tip's gross unit total `price`;
  // prefer it over aliases such as `amount` if a payload contains both.
  const transactionAmount = data.price ?? data.amount ?? data.paid_amount ?? data.support_amount ??
    root.price ?? root.amount ?? root.paid_amount ?? root.support_amount;
  const amount = parseProviderAmount(transactionAmount);
  const priceValue = data.price ?? root.price;
  const price = priceValue === undefined || priceValue === null ? null : parseProviderAmount(priceValue);
  const netAmountValue = data.net_amount ?? root.net_amount;
  const netAmount = parseOptionalNetAmount(netAmountValue);
  // The official Trakteer webhook example omits currency; native Trakteer tips are IDR.
  // The separately authenticated settlement adapter must always state its currency.
  const currencyValue = data.currency ?? root.currency ?? (authMethod === 'shared-token' ? 'IDR' : undefined);
  const currency = requiredString(currencyValue, 'currency', 8).toUpperCase();
  const providerReference = optionalString(
    data.provider_reference ?? data.order_id ?? root.provider_reference ?? root.order_id,
    'provider_reference',
    180,
  ) ?? providerEventId;
  const paidAtValue = optionalString(data.paid_at ?? data.created_at ?? root.paid_at ?? root.created_at, 'paid_at', 64);
  const paidAtSource: ProviderEventInput['paidAtSource'] = !paidAtValue ? 'received_at'
    : data.paid_at != null ? 'provider_paid_at' : data.created_at != null ? 'provider_created_at'
      : root.paid_at != null ? 'provider_paid_at' : root.created_at != null ? 'provider_created_at' : 'received_at';
  const now = new Date();
  const paidAt = paidAtValue ? new Date(paidAtValue) : now;
  if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > now.getTime() + 60_000) {
    throw new HttpError(400, 'invalid_paid_at', 'paid_at tidak valid atau berada di masa depan.');
  }

  return {
    providerEventId,
    eventType,
    paymentId,
    referenceCode,
    providerReference,
    amount,
    price,
    netAmount,
    currency,
    paidAt: paidAt.toISOString(),
    paidAtSource,
    authMethod,
    signatureVerified: authMethod === 'hmac-sha256',
  };
}

export async function verifyTrakteerWebhookSignature(
  headers: Headers,
  rawBody: string,
  hmacSecret: string | null,
): Promise<void> {
  const signatureHeader = headers.get('x-trakteer-signature') || '';
  const tokenHeader = headers.get('x-webhook-token') || '';
  if (!signatureHeader || tokenHeader) {
    throw new HttpError(401, 'provider_signature_required', 'Settlement adapter harus mengirim X-Trakteer-Signature tanpa X-Webhook-Token.');
  }
  if (!hmacSecret) {
    throw new HttpError(503, 'provider_hmac_not_configured', 'Secret HMAC adapter tidak dikonfigurasi. Gunakan token native Trakteer untuk ingress utama.');
  }
  const suppliedSignature = signatureHeader.startsWith('sha256=') ? signatureHeader.slice(7) : signatureHeader;
  const expectedSignature = await hmacHex(hmacSecret, rawBody, 31);
  if (!constantTimeHexEqual(suppliedSignature, expectedSignature)) {
    throw new HttpError(401, 'invalid_provider_signature', 'Signature adapter tidak valid.');
  }
}

export async function verifyTrakteerWebhookAuthentication(
  headers: Headers,
  rawBody: string,
  secrets: TrakteerConnectorSecrets,
): Promise<ProviderAuthMethod> {
  const signatureHeader = headers.get('x-trakteer-signature') || '';
  const tokenHeader = headers.get('x-webhook-token') || '';
  if (Boolean(signatureHeader) === Boolean(tokenHeader)) {
    throw new HttpError(401, 'provider_auth_required', 'Kirim tepat satu X-Webhook-Token untuk ingress Trakteer atau X-Trakteer-Signature untuk adapter opsional.');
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

async function loadProviderAccount(env: Env): Promise<ProviderAccountRow> {
  const provider = await env['bin-pay'].prepare(
    `SELECT id, secret_ciphertext, is_active FROM provider_accounts
     WHERE provider = 'trakteer' AND account_key = 'primary' AND is_active = 1 LIMIT 1`,
  ).first<ProviderAccountRow>();
  if (!provider) throw new HttpError(503, 'provider_not_configured', 'Trakteer Connector belum dikonfigurasi.');
  return provider;
}

async function authenticateTrakteerRequest(
  request: Request,
  rawBody: string,
  env: Env,
): Promise<{ provider: ProviderAccountRow; authMethod: ProviderAuthMethod }> {
  const tokenHeader = request.headers.get('x-webhook-token') || '';
  const signatureHeader = request.headers.get('x-trakteer-signature') || '';
  if (Boolean(tokenHeader) === Boolean(signatureHeader)) {
    throw new HttpError(401, 'provider_auth_required', 'Kirim tepat satu X-Webhook-Token atau X-Trakteer-Signature.');
  }

  let authMethod: ProviderAuthMethod;
  if (tokenHeader && env.TRAKTEER_WEBHOOK_TOKEN) {
    if (!constantTimeEqual(tokenHeader, env.TRAKTEER_WEBHOOK_TOKEN)) {
      throw new HttpError(401, 'invalid_provider_token', 'Token webhook Trakteer tidak valid.');
    }
    authMethod = 'shared-token';
  } else {
    const provider = await loadProviderAccount(env);
    if (!env.CREDENTIALS_ENCRYPTION_KEY) {
      throw new HttpError(503, 'encryption_not_configured', 'Secret enkripsi belum dikonfigurasi.');
    }
    const secrets = await decryptTrakteerConnectorSecrets(provider.secret_ciphertext, env.CREDENTIALS_ENCRYPTION_KEY);
    authMethod = await verifyTrakteerWebhookAuthentication(request.headers, rawBody, secrets);
    return { provider, authMethod };
  }

  // A valid Worker secret authenticates the request without decrypting the D1
  // fallback, but the provider row is still needed for event idempotency.
  const provider = await loadProviderAccount(env);
  return { provider, authMethod };
}

// Only the configured CINVO app's Coin attempts qualify for late settlement.
export function canRecoverLateCinvoCoin(payment: PaymentRow, env: Env): boolean {
  return Boolean(env.CINVO_CALLBACK_APP_ID && payment.app_id === env.CINVO_CALLBACK_APP_ID &&
    typeof payment.external_reference === 'string' &&
    /^coin-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(payment.external_reference) &&
    (payment.status === 'PENDING' || payment.status === 'EXPIRED'));
}

function isEligibleForProviderSettlement(payment: PaymentRow, now: string): boolean {
  if (payment.status === 'PENDING') return payment.expires_at > now;
  // Manual cancellation only closes Zevo Pay's checkout. A locally cancelled
  // payment remains eligible for reconciliation while the provider session may
  // still accept payment, even after the original checkout expiry timestamp.
  return payment.status === 'CANCELLED' && Boolean(payment.cancelled_at);
}

async function getPaymentByReference(env: Env, providerAccountId: string, event: ProviderEventInput): Promise<PaymentRow | null> {
  const selector = event.paymentId
    ? 'p.id = ? AND p.reference_code = ?'
    : 'p.reference_code = ?';
  const params = event.paymentId
    ? [providerAccountId, event.paymentId, event.referenceCode]
    : [providerAccountId, event.referenceCode];
  return env['bin-pay'].prepare(
    `SELECT p.id, p.order_id, p.app_id, p.reference_code, p.amount, p.currency, p.status,
            p.cancelled_at, p.checkout_token_hash, p.expires_at, p.created_at, p.updated_at, p.paid_at,
            p.provider_reference, p.instructions_json, p.requested_amount, o.description AS order_description,
            o.external_reference, a.name AS app_name, a.webhook_url AS app_webhook_url,
            a.webhook_secret_ciphertext AS app_webhook_secret_ciphertext
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN applications a ON a.id = p.app_id
     WHERE p.provider_account_id = ? AND a.environment = 'live' AND ${selector}
     LIMIT 1`,
  ).bind(...params).first<PaymentRow>();
}

function paymentChannelDetails(instructionsJson: string | null): { payment_method?: string; gateway?: string } {
  if (!instructionsJson) return {};
  try {
    const instructions = JSON.parse(instructionsJson) as Record<string, unknown>;
    const paymentMethod = typeof instructions.payment_method === 'string' &&
      /^[a-z0-9_-]{1,32}$/i.test(instructions.payment_method)
      ? instructions.payment_method
      : undefined;
    const gateway = instructions.gateway === 'xendit' || instructions.gateway === 'midtrans'
      ? instructions.gateway
      : undefined;
    return { payment_method: paymentMethod, gateway };
  } catch {
    return {};
  }
}

async function recordRejectedEvent(
  env: Env,
  providerAccountId: string,
  event: ProviderEventInput,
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
    reference_code: event.referenceCode,
    amount: event.amount,
    price: event.price,
    net_amount: event.netAmount,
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

function ignoredEventResponse(error: unknown, requestId: string): Response | null {
  if (!(error instanceof HttpError) || (error.status !== 202 && error.status !== 400)) return null;
  return jsonResponse({
    received: true,
    accepted: false,
    verified: false,
    disposition: error.status === 202 ? 'EVENT_IGNORED' : 'EVENT_INVALID',
    reason_code: error.code,
    message: error.message,
    request_id: requestId,
  });
}

function rejectedEventResponse(event: ProviderEventInput, disposition: string, paymentId: string | null = null): Response {
  return jsonResponse({
    received: true,
    accepted: false,
    verified: false,
    transaction_id: event.providerEventId,
    payment_id: paymentId,
    disposition,
  });
}

async function respondToIdempotencyConflict(
  env: Env,
  event: ProviderEventInput,
  existing: { body_hash: string; payment_id: string | null },
  bodyHash: string,
  requestId: string,
): Promise<Response> {
  await writeAudit(env, {
    actorType: 'PROVIDER',
    action: 'payment.provider_event.idempotency_conflict',
    targetType: 'payment_event',
    targetId: existing.payment_id,
    metadata: {
      provider_event_id: event.providerEventId,
      previous_body_hash: existing.body_hash,
      incoming_body_hash: bodyHash,
      auth_method: event.authMethod,
    },
    requestId,
  });
  return rejectedEventResponse(event, 'IDEMPOTENCY_CONFLICT', existing.payment_id);
}

export async function handleTrakteerWebhook(
  request: Request,
  env: Env,
  executionContext: ExecutionContext,
  requestId: string,
): Promise<Response> {
  if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
  const { value, raw } = await readJson(request, 64 * 1024);
  const { provider, authMethod } = await authenticateTrakteerRequest(request, raw, env);
  let event: ProviderEventInput;
  try {
    event = parseTrakteerProviderEvent(value, authMethod);
  } catch (error) {
    const rejectedPayload = ignoredEventResponse(error, requestId);
    if (rejectedPayload) {
      if (error instanceof HttpError) {
        await writeAudit(env, {
          actorType: 'PROVIDER',
          action: error.status === 202 ? 'payment.provider_event.ignored' : 'payment.provider_event.invalid_payload',
          targetType: 'provider_account',
          targetId: provider.id,
          metadata: { auth_method: authMethod, reason_code: error.code },
          requestId,
        });
      }
      return rejectedPayload;
    }
    throw error;
  }
  const bodyHash = await sha256Hex(raw);
  const existing = await env['bin-pay'].prepare(
    `SELECT body_hash, payment_id, disposition FROM payment_events
     WHERE provider_account_id = ? AND provider_event_id = ? LIMIT 1`,
  ).bind(provider.id, event.providerEventId).first<{ body_hash: string; payment_id: string | null; disposition: string }>();
  if (existing) {
    if (existing.body_hash !== bodyHash) {
      return respondToIdempotencyConflict(env, event, existing, bodyHash, requestId);
    }
    return jsonResponse({
      received: true,
      duplicate: true,
      payment_id: existing.payment_id,
      disposition: existing.disposition,
    });
  }

  const payment = await getPaymentByReference(env, provider.id, event);
  if (!payment) {
    await recordRejectedEvent(env, provider.id, event, bodyHash, null, 'PAYMENT_NOT_FOUND', requestId);
    return rejectedEventResponse(event, 'PAYMENT_NOT_FOUND');
  }
  if (event.currency !== payment.currency) {
    await recordRejectedEvent(env, provider.id, event, bodyHash, payment, 'CURRENCY_MISMATCH', requestId);
    return rejectedEventResponse(event, 'CURRENCY_MISMATCH', payment.id);
  }
  // Trakteer documents `price` as the total unit price and `net_amount` as the
  // creator's post-fee proceeds. Only the gross tip amount (price/amount) can
  // match the CGS billed amount; net_amount is retained for audit, never settlement.
  const billedAmount = event.price ?? event.amount;
  if (billedAmount !== payment.amount) {
    await recordRejectedEvent(env, provider.id, event, bodyHash, payment, 'AMOUNT_MISMATCH', requestId);
    return rejectedEventResponse(event, 'AMOUNT_MISMATCH', payment.id);
  }
  const settlementCheckedAt = new Date().toISOString();
  const lateCinvoCoin = canRecoverLateCinvoCoin(payment, env);
  if (!isEligibleForProviderSettlement(payment, settlementCheckedAt) && !lateCinvoCoin) {
    await recordRejectedEvent(env, provider.id, event, bodyHash, payment, 'PAYMENT_NOT_PENDING', requestId);
    return rejectedEventResponse(event, 'PAYMENT_NOT_PENDING', payment.id);
  }

  const now = settlementCheckedAt;
  const eventRowId = randomId('pevt');
  const deliveryId = randomId('whd');
  const paymentChannel = paymentChannelDetails(payment.instructions_json);
  const webhookPayload: WebhookEventPayload = {
    id: `cgs_${eventRowId}`,
    event: 'payment.paid',
    data: {
      payment_id: payment.id,
      order_id: payment.order_id,
      reference_code: payment.reference_code,
      external_reference: payment.external_reference ?? undefined,
      amount: payment.amount,
      requested_amount: payment.requested_amount ?? payment.amount,
      currency: payment.currency,
      status: 'PAID',
      provider: 'trakteer',
      ...paymentChannel,
      provider_reference: event.providerReference,
      paid_at: event.paidAt,
      ...(env.CINVO_CALLBACK_APP_ID && payment.app_id === env.CINVO_CALLBACK_APP_ID ? { paid_at_source: event.paidAtSource } : {}),
    },
  };
  const payloadJson = JSON.stringify(webhookPayload);
  const matchedAmountSource = event.price !== null ? 'price' : 'amount';
  const summary = {
    event: event.eventType,
    auth_method: event.authMethod,
    reference_code: event.referenceCode,
    amount: event.amount,
    price: event.price,
    net_amount: event.netAmount,
    matched_amount: payment.amount,
    matched_amount_source: matchedAmountSource,
    currency: event.currency,
    provider_reference: event.providerReference,
    disposition: 'ACCEPTED',
  };

  // The database PAID guard requires payment_events.amount to equal the billed
  // amount. Raw provider amount/price/net_amount remain in the event summary.
  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `INSERT INTO payment_events
         (id, provider_account_id, provider_event_id, event_type, payment_id, body_hash,
          signature_verified, auth_verified, auth_method, amount, currency, provider_reference,
          disposition, payload_summary_json, received_at, processed_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'ACCEPTED', ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM payments p
         WHERE p.id = ? AND p.provider_account_id = ? AND p.reference_code = ?
           AND p.amount = ? AND p.currency = ?
           AND (
             (p.status = 'PENDING' AND p.expires_at > ?)
             OR (p.status = 'CANCELLED' AND p.cancelled_at IS NOT NULL)
             OR (? = 1 AND p.app_id = ? AND p.status IN ('PENDING','EXPIRED') AND EXISTS
               (SELECT 1 FROM orders o WHERE o.id=p.order_id AND o.app_id=p.app_id AND o.external_reference=?))
           )
       )
       ON CONFLICT(provider_account_id, provider_event_id) DO NOTHING`,
    ).bind(eventRowId, provider.id, event.providerEventId, event.eventType, payment.id, bodyHash,
      event.signatureVerified ? 1 : 0, event.authMethod, payment.amount, event.currency, event.providerReference,
      JSON.stringify(summary), now, now, payment.id, provider.id, event.referenceCode, payment.amount, event.currency, now, lateCinvoCoin ? 1 : 0, env.CINVO_CALLBACK_APP_ID ?? '', payment.external_reference ?? ''),
    env['bin-pay'].prepare(
      `UPDATE payments
       SET status = 'PAID', provider_account_id = ?, provider_reference = ?, provider_event_id = ?,
           paid_event_id = ?, paid_at = ?, updated_at = ?
       WHERE id = ? AND provider_account_id = ? AND reference_code = ?
         AND amount = ? AND currency = ?
         AND (
           (status = 'PENDING' AND expires_at > ?)
           OR (status = 'CANCELLED' AND cancelled_at IS NOT NULL)
           OR (? = 1 AND app_id = ? AND status IN ('PENDING','EXPIRED') AND EXISTS
             (SELECT 1 FROM orders o WHERE o.id=payments.order_id AND o.app_id=payments.app_id AND o.external_reference=?))
         )
         AND EXISTS (
           SELECT 1 FROM payment_events e
           WHERE e.id = ? AND e.provider_account_id = ? AND e.provider_event_id = ?
             AND e.body_hash = ? AND e.auth_verified = 1 AND e.disposition = 'ACCEPTED'
             AND e.auth_method = ? AND e.signature_verified = ?
         )`,
    ).bind(provider.id, event.providerReference, event.providerEventId, eventRowId, event.paidAt, now,
      payment.id, provider.id, event.referenceCode, payment.amount, event.currency, now,
      lateCinvoCoin ? 1 : 0, env.CINVO_CALLBACK_APP_ID ?? '', payment.external_reference ?? '', eventRowId, provider.id, event.providerEventId, bodyHash, event.authMethod, event.signatureVerified ? 1 : 0),
    env['bin-pay'].prepare(
      `UPDATE orders SET status = 'PAID', paid_at = ?, updated_at = ?
       WHERE id = ? AND (status IN ('PENDING', 'CANCELLED') OR (? = 1 AND status = 'EXPIRED' AND app_id = ? AND external_reference = ?))
         AND EXISTS (SELECT 1 FROM payments p WHERE p.order_id = orders.id AND p.status = 'PAID' AND p.paid_event_id = ?)`,
    ).bind(event.paidAt, now, payment.order_id, lateCinvoCoin ? 1 : 0, env.CINVO_CALLBACK_APP_ID ?? '', payment.external_reference ?? '', eventRowId),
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
    ).bind(randomId('aud'), payment.id, JSON.stringify({
      provider_event_id: event.providerEventId,
      auth_method: event.authMethod,
      reference_code: event.referenceCode,
      amount: event.amount,
      price: event.price,
      net_amount: event.netAmount,
      matched_amount: payment.amount,
      matched_amount_source: matchedAmountSource,
      requested_amount: payment.requested_amount ?? payment.amount,
      currency: event.currency,
    }), requestId, now, payment.id, eventRowId),
  ]);

  const after = await env['bin-pay'].prepare('SELECT status, paid_event_id FROM payments WHERE id = ? LIMIT 1')
    .bind(payment.id).first<{ status: string; paid_event_id: string | null }>();
  if (after?.status !== 'PAID' || after.paid_event_id !== eventRowId) {
    const duplicateEvent = await env['bin-pay'].prepare(
      'SELECT id, body_hash, payment_id, disposition FROM payment_events WHERE provider_account_id = ? AND provider_event_id = ? LIMIT 1',
    ).bind(provider.id, event.providerEventId).first<{ id: string; body_hash: string; payment_id: string | null; disposition: string }>();
    if (duplicateEvent) {
      if (duplicateEvent.body_hash !== bodyHash) {
        return respondToIdempotencyConflict(env, event, duplicateEvent, bodyHash, requestId);
      }
      if (duplicateEvent.disposition === 'ACCEPTED') {
        if (after?.status === 'PAID' && after.paid_event_id === duplicateEvent.id) {
          return jsonResponse({
            received: true,
            duplicate: true,
            payment_id: duplicateEvent.payment_id,
            status: after.status,
            disposition: duplicateEvent.disposition,
          });
        }
        throw new HttpError(409, 'payment_state_conflict', 'Event sudah tercatat, tetapi transisi payment tidak konsisten.');
      }
      return rejectedEventResponse(event, duplicateEvent.disposition, duplicateEvent.payment_id);
    }
    if (after && (after.status !== 'PENDING' || payment.expires_at <= new Date().toISOString())) {
      await recordRejectedEvent(env, provider.id, event, bodyHash, payment, 'PAYMENT_NOT_PENDING', requestId);
      return rejectedEventResponse(event, 'PAYMENT_NOT_PENDING', payment.id);
    }
    throw new HttpError(409, 'payment_state_conflict', 'Payment berubah saat event sedang diproses; tidak ada status PAID baru yang diterapkan.');
  }

  if (payment.app_webhook_url) executionContext.waitUntil(processPendingDeliveries(env, 10));
  return jsonResponse({
    received: true,
    verified: true,
    auth_method: event.authMethod,
    transaction_id: event.providerEventId,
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
    `SELECT d.id, d.status, d.attempt_count
     FROM webhook_deliveries d JOIN applications a ON a.id = d.app_id AND a.environment = 'live'
     WHERE d.id = ? LIMIT 1`,
  ).bind(id).first<{ id: string; status: string; attempt_count: number }>();
  if (!existing) throw new HttpError(404, 'delivery_not_found', 'Webhook delivery tidak ditemukan.');
  if (existing.status === 'IN_FLIGHT') throw new HttpError(409, 'delivery_in_flight', 'Webhook sedang dikirim.');
  const now = new Date().toISOString();
  const replay = await env['bin-pay'].prepare(
    `UPDATE webhook_deliveries SET status = 'PENDING', attempt_count = 0, next_attempt_at = ?,
       lease_token = NULL, lease_until = NULL, last_error = NULL, last_http_status = NULL,
       delivered_at = NULL, updated_at = ? WHERE id = ? AND status != 'IN_FLIGHT'
       AND EXISTS (
         SELECT 1 FROM applications a
         WHERE a.id = webhook_deliveries.app_id AND a.environment = 'live'
       )`,
  ).bind(now, now, id).run();
  if ((replay.meta?.changes ?? 0) !== 1) {
    const current = await env['bin-pay'].prepare(
      `SELECT d.status
       FROM webhook_deliveries d JOIN applications a ON a.id = d.app_id AND a.environment = 'live'
       WHERE d.id = ? LIMIT 1`,
    ).bind(id).first<{ status: string }>();
    if (!current) throw new HttpError(404, 'delivery_not_found', 'Webhook delivery tidak ditemukan.');
    if (current.status === 'IN_FLIGHT') throw new HttpError(409, 'delivery_in_flight', 'Webhook sedang dikirim.');
    throw new HttpError(409, 'delivery_replay_conflict', 'Webhook delivery berubah saat replay diminta. Muat ulang status dan coba lagi.');
  }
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
