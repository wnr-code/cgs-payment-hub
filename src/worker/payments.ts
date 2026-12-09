import { authenticateApp } from './auth';
import { randomId, sha256Hex, deriveCheckoutToken } from './crypto';
import { HttpError } from './errors';
import { jsonResponse, readJson } from './http';
import { asRecord, optionalString, positiveInteger, validateCurrency, validateMetadata } from './validation';
import type { AppAuth, Env, PaymentRow } from './types';

interface CreateInput {
  amount: number;
  currency: 'IDR';
  description: string | null;
  externalReference: string | null;
  metadata: Record<string, unknown> | null;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, canonicalize(child)]),
    );
  }
  return value;
}

function parseCreateInput(value: unknown, auth: AppAuth): CreateInput {
  const body = asRecord(value);
  const requestedAppId = body.app_id ?? body.application_id;
  if (requestedAppId !== undefined && requestedAppId !== auth.appId) {
    throw new HttpError(403, 'application_mismatch', 'API key tidak memiliki akses ke app_id tersebut.');
  }
  const amount = positiveInteger(body.amount, 'amount');
  const currency = validateCurrency(body.currency);
  const description = optionalString(body.description, 'description', 250);
  const externalReference = optionalString(body.external_reference ?? body.client_reference_id, 'external_reference', 128);
  const metadata = validateMetadata(body.metadata);
  return { amount, currency, description, externalReference, metadata };
}

function baseUrlFor(request: Request, env: Env): string {
  const requestUrl = new URL(request.url);
  const localHost = requestUrl.hostname === 'localhost' || requestUrl.hostname === '127.0.0.1' || requestUrl.hostname === '0.0.0.0';
  const value = env.ENVIRONMENT === 'development' || localHost
    ? requestUrl.origin
    : (env.PUBLIC_BASE_URL || requestUrl.origin);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(503, 'base_url_not_configured', 'PUBLIC_BASE_URL belum dikonfigurasi sebagai URL yang valid.');
  }
  if (url.protocol !== 'https:' && env.ENVIRONMENT !== 'development' && !localHost) {
    throw new HttpError(503, 'base_url_not_configured', 'PUBLIC_BASE_URL produksi harus menggunakan HTTPS.');
  }
  return url.origin;
}

async function loadPayment(env: Env, appId: string, paymentId: string): Promise<PaymentRow | null> {
  return env['bin-pay'].prepare(
    `SELECT p.id, p.order_id, p.app_id, p.reference_code, p.amount, p.currency, p.status,
            p.checkout_token_hash, p.expires_at, p.created_at, p.updated_at, p.paid_at,
            p.provider_reference, p.instructions_json, o.description AS order_description,
            o.external_reference, a.name AS app_name
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN applications a ON a.id = p.app_id
     WHERE p.id = ? AND p.app_id = ? LIMIT 1`,
  ).bind(paymentId, appId).first<PaymentRow>();
}

async function responseForPayment(
  request: Request,
  env: Env,
  payment: PaymentRow,
  statusCode: number,
  includeToken: boolean,
): Promise<Response> {
  const checkoutToken = includeToken
    ? await deriveCheckoutToken(payment.id, env.CHECKOUT_TOKEN_SECRET || '')
    : undefined;
  const response: Record<string, unknown> = {
    payment_id: payment.id,
    order_id: payment.order_id,
    app_id: payment.app_id,
    reference_code: payment.reference_code,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    expires_at: payment.expires_at,
    created_at: payment.created_at,
  };
  if (checkoutToken) {
    response.checkout_token = checkoutToken;
    response.checkout_url = `${baseUrlFor(request, env)}/checkout/${encodeURIComponent(checkoutToken)}`;
  }
  return jsonResponse(response, statusCode);
}

export async function createPayment(request: Request, env: Env): Promise<Response> {
  const auth = await authenticateApp(request, env);
  if (!env.CHECKOUT_TOKEN_SECRET || env.CHECKOUT_TOKEN_SECRET.length < 32) {
    throw new HttpError(503, 'checkout_token_not_configured', 'CHECKOUT_TOKEN_SECRET belum dikonfigurasi.');
  }
  const idemKey = request.headers.get('idempotency-key')?.trim() || '';
  if (!/^[\x21-\x7e]{8,128}$/.test(idemKey)) {
    throw new HttpError(400, 'idempotency_key_required', 'Header Idempotency-Key wajib diisi (8–128 karakter ASCII tanpa spasi).');
  }

  const { value } = await readJson(request);
  const input = parseCreateInput(value, auth);
  const requestHash = await sha256Hex(JSON.stringify(canonicalize({
    app_id: auth.appId,
    amount: input.amount,
    currency: input.currency,
    description: input.description,
    external_reference: input.externalReference,
    metadata: input.metadata,
  })));

  const prior = await env['bin-pay'].prepare(
    `SELECT request_hash, order_id, payment_id FROM idempotency_records
     WHERE app_id = ? AND idempotency_key = ? LIMIT 1`,
  ).bind(auth.appId, idemKey).first<{ request_hash: string; order_id: string; payment_id: string }>();
  if (prior) {
    if (prior.request_hash !== requestHash) {
      throw new HttpError(409, 'idempotency_conflict', 'Idempotency-Key ini sudah digunakan untuk payload yang berbeda.');
    }
    const payment = await loadPayment(env, auth.appId, prior.payment_id);
    if (!payment) throw new HttpError(500, 'idempotency_incomplete', 'Data idempotensi tidak lengkap; hubungi administrator.');
    return responseForPayment(request, env, payment, 200, true);
  }

  if (input.externalReference) {
    const existingReference = await env['bin-pay'].prepare(
      'SELECT id FROM orders WHERE app_id = ? AND external_reference = ? LIMIT 1',
    ).bind(auth.appId, input.externalReference).first<{ id: string }>();
    if (existingReference) throw new HttpError(409, 'external_reference_conflict', 'external_reference tersebut sudah pernah dipakai.');
  }

  const orderId = randomId('ord');
  const paymentId = randomId('pay');
  const referenceCode = `CGS${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
  const checkoutToken = await deriveCheckoutToken(paymentId, env.CHECKOUT_TOKEN_SECRET);
  const checkoutTokenHash = await sha256Hex(checkoutToken);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
  const idempotencyExpiresAt = new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString();
  const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `INSERT INTO idempotency_records (app_id, idempotency_key, request_hash, order_id, payment_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(app_id, idempotency_key) DO NOTHING`,
    ).bind(auth.appId, idemKey, requestHash, orderId, paymentId, nowIso, idempotencyExpiresAt),
    env['bin-pay'].prepare(
      `INSERT INTO orders
         (id, app_id, external_reference, reference_code, amount, currency, description, metadata_json, status, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?
       WHERE EXISTS (
         SELECT 1 FROM idempotency_records
         WHERE app_id = ? AND idempotency_key = ? AND request_hash = ? AND payment_id = ?
       )`,
    ).bind(orderId, auth.appId, input.externalReference, referenceCode, input.amount, input.currency,
      input.description, metadataJson, nowIso, nowIso, auth.appId, idemKey, requestHash, paymentId),
    env['bin-pay'].prepare(
      `INSERT INTO payments
         (id, order_id, app_id, reference_code, amount, currency, status, checkout_token_hash,
          expires_at, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND app_id = ?)`,
    ).bind(paymentId, orderId, auth.appId, referenceCode, input.amount, input.currency, checkoutTokenHash,
      expiresAt, nowIso, nowIso, orderId, auth.appId),
  ]);

  const committed = await env['bin-pay'].prepare(
    `SELECT request_hash, payment_id FROM idempotency_records WHERE app_id = ? AND idempotency_key = ? LIMIT 1`,
  ).bind(auth.appId, idemKey).first<{ request_hash: string; payment_id: string }>();
  if (!committed) throw new HttpError(500, 'payment_create_failed', 'Payment intent tidak berhasil dibuat.');
  if (committed.request_hash !== requestHash) {
    throw new HttpError(409, 'idempotency_conflict', 'Idempotency-Key ini sudah digunakan untuk payload yang berbeda.');
  }
  const payment = await loadPayment(env, auth.appId, committed.payment_id);
  if (!payment) throw new HttpError(500, 'payment_create_failed', 'Payment intent tidak berhasil dibuat.');
  return responseForPayment(request, env, payment, committed.payment_id === paymentId ? 201 : 200, true);
}

export async function getPayment(request: Request, env: Env, paymentId: string): Promise<Response> {
  const auth = await authenticateApp(request, env);
  const payment = await loadPayment(env, auth.appId, paymentId);
  if (!payment) throw new HttpError(404, 'payment_not_found', 'Payment tidak ditemukan.');
  return responseForPayment(request, env, payment, 200, false);
}

export async function getOrderStatus(request: Request, env: Env, orderId: string): Promise<Response> {
  const auth = await authenticateApp(request, env);
  const row = await env['bin-pay'].prepare(
    `SELECT o.id AS order_id, o.status, o.amount, o.currency, o.reference_code, o.created_at, o.paid_at,
            p.id AS payment_id, p.expires_at
     FROM orders o JOIN payments p ON p.order_id = o.id
     WHERE o.id = ? AND o.app_id = ? LIMIT 1`,
  ).bind(orderId, auth.appId).first<Record<string, unknown>>();
  if (!row) throw new HttpError(404, 'order_not_found', 'Order tidak ditemukan.');
  return jsonResponse(row);
}

export async function getCheckoutInfo(env: Env, token: string): Promise<Record<string, unknown>> {
  if (!env.CHECKOUT_TOKEN_SECRET || env.CHECKOUT_TOKEN_SECRET.length < 32) {
    throw new HttpError(503, 'checkout_not_configured', 'Checkout belum dikonfigurasi.');
  }
  const tokenHash = await sha256Hex(token);
  const row = await env['bin-pay'].prepare(
    `SELECT p.id AS payment_id, p.order_id, p.reference_code, p.amount, p.currency, p.status,
            p.expires_at, p.created_at, p.paid_at, o.description, a.name AS application_name
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN applications a ON a.id = p.app_id
     WHERE p.checkout_token_hash = ? LIMIT 1`,
  ).bind(tokenHash).first<Record<string, unknown>>();
  if (!row) throw new HttpError(404, 'checkout_not_found', 'Checkout tidak ditemukan atau token tidak valid.');

  if (row.status === 'PENDING' && typeof row.expires_at === 'string' && row.expires_at <= new Date().toISOString()) {
    const now = new Date().toISOString();
    await env['bin-pay'].batch([
      env['bin-pay'].prepare("UPDATE payments SET status = 'EXPIRED', updated_at = ? WHERE id = ? AND status = 'PENDING' AND expires_at <= ?")
        .bind(now, row.payment_id, now),
      env['bin-pay'].prepare("UPDATE orders SET status = 'EXPIRED', updated_at = ? WHERE id = ? AND status = 'PENDING' AND EXISTS (SELECT 1 FROM payments WHERE order_id = ? AND status = 'EXPIRED')")
        .bind(now, row.order_id, row.order_id),
    ]);
    row.status = 'EXPIRED';
  }

  return {
    payment_id: row.payment_id,
    order_id: row.order_id,
    reference_code: row.reference_code,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    expires_at: row.expires_at,
    paid_at: row.paid_at,
    payment_instructions: null,
    description: row.description,
    application_name: row.application_name,
    provider_checkout_ready: false,
  };
}

export async function listAppPayments(request: Request, env: Env): Promise<Response> {
  const auth = await authenticateApp(request, env);
  const url = new URL(request.url);
  const rawLimit = url.searchParams.get('limit');
  const parsedLimit = rawLimit === null ? 25 : Number(rawLimit);
  if (!Number.isInteger(parsedLimit)) throw new HttpError(400, 'invalid_limit', 'limit harus bilangan bulat.');
  const limit = Math.min(100, Math.max(1, parsedLimit));
  const status = url.searchParams.get('status');
  if (status && !['PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'FAILED'].includes(status)) {
    throw new HttpError(400, 'invalid_status', 'Filter status tidak valid.');
  }
  const rows = await env['bin-pay'].prepare(
    `SELECT p.id AS payment_id, p.order_id, p.reference_code, p.amount, p.currency, p.status,
            p.provider_reference, p.expires_at, p.created_at, p.paid_at, o.description, o.external_reference
     FROM payments p JOIN orders o ON o.id = p.order_id
     WHERE p.app_id = ? AND (? IS NULL OR p.status = ?)
     ORDER BY p.created_at DESC LIMIT ?`,
  ).bind(auth.appId, status, status, limit).all<Record<string, unknown>>();
  return jsonResponse({ payments: rows.results ?? [] });
}
