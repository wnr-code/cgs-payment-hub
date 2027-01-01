import { authenticateApp } from './auth';
import { randomId, sha256Hex, deriveCheckoutToken, hmacHex } from './crypto';
import { HttpError } from './errors';
import { getQrisAmount } from './qris';
import { jsonResponse, readJson } from './http';
import { asRecord, optionalString, positiveInteger, validateCurrency, validateMetadata, validateReturnUrl, validateWebhookUrl } from './validation';
import { publicBaseUrlFor } from './public-url';
import {
  MAX_CUSTOM_TRAKTEER_MESSAGE_LENGTH,
  resolveTrakteerSessionContent,
} from './trakteer-content';
import type { AppAuth, Env, PaymentRow } from './types';
import {
  createTrakteerSession,
  getPublicSupportPaymentCategory,
  getSupportedTrakteerMethod,
  getTrakteerMethodRequiredFields,
  getTrakteerUnitPrice,
  planTrakteerUnits,
  sanitizeGatewayCheckoutUrl,
  sanitizePublicSupportCheckoutUrl,
  validateTrakteerMethodAmount,
  validateTrakteerMethodFields,
  type TrakteerPaymentInstructions,
} from './trakteer';

export const PUBLIC_SUPPORT_APPLICATION_ID = 'app_support_developers';
export const PUBLIC_SUPPORT_PAYMENT_METHOD_ID = 'midtrans-qris';

const IDEMPOTENCY_RETENTION_MS = 48 * 60 * 60 * 1000;
const PUBLIC_SUPPORT_RATE_WINDOW_MS = 15 * 60 * 1000;
const PUBLIC_SUPPORT_RATE_LIMIT = 5;

async function enforcePublicSupportRateLimit(request: Request, env: Env): Promise<void> {
  const rawIp = request.headers.get('cf-connecting-ip')?.trim() || 'unknown';
  const windowStartMs = Math.floor(Date.now() / PUBLIC_SUPPORT_RATE_WINDOW_MS) * PUBLIC_SUPPORT_RATE_WINDOW_MS;
  const windowStart = new Date(windowStartMs).toISOString();
  const ipHash = await hmacHex(env.CHECKOUT_TOKEN_SECRET || '', `public-support-rate-limit:${rawIp}`);
  const result = await env['bin-pay'].prepare(
    `INSERT INTO public_support_rate_limits (ip_hash, window_start, hit_count, updated_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(ip_hash, window_start) DO UPDATE SET
       hit_count = public_support_rate_limits.hit_count + 1,
       updated_at = excluded.updated_at
     WHERE public_support_rate_limits.hit_count < ?`,
  ).bind(ipHash, windowStart, new Date().toISOString(), PUBLIC_SUPPORT_RATE_LIMIT).run();
  if ((result.meta?.changes ?? 0) !== 1) {
    throw new HttpError(429, 'support_rate_limited', 'Batas percobaan dukungan tercapai. Coba lagi beberapa menit.');
  }
}

interface CreateInput {
  amount: number;
  currency: 'IDR';
  description: string | null;
  externalReference: string | null;
  returnUrl: string | null;
  metadata: Record<string, unknown> | null;
  paymentMethod: string;
  rounding: 'up' | null;
  phone: string | null;
  cashtag: string | null;
  /** null means omitted; an explicit empty string suppresses app/random text for this attempt. */
  supportMessage: string | null;
}

function optionalSupportMessage(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length > MAX_CUSTOM_TRAKTEER_MESSAGE_LENGTH) {
    throw new HttpError(
      400,
      'invalid_support_message',
      `support_message harus berupa teks (maksimal ${MAX_CUSTOM_TRAKTEER_MESSAGE_LENGTH} karakter).`,
    );
  }
  return value.trim();
}

function databaseBoolean(value: unknown, fallback: boolean): boolean {
  if (value === true || value === 1 || value === '1') return true;
  if (value === false || value === 0 || value === '0') return false;
  return fallback;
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
  const amount = positiveInteger(body.amount, 'amount', 1, 10_000_000);
  const currency = validateCurrency(body.currency);
  const description = optionalString(body.description, 'description', 250);
  const externalReference = optionalString(body.external_reference ?? body.client_reference_id, 'external_reference', 128);
  const returnUrl = validateReturnUrl(body.return_url);
  const metadata = validateMetadata(body.metadata);
  if (body.payment_method !== undefined && body.method !== undefined && body.payment_method !== body.method) {
    throw new HttpError(400, 'payment_method_conflict', 'Gunakan satu nilai yang sama untuk payment_method dan method.');
  }
  const paymentMethodValue = body.payment_method ?? body.method ?? 'qris';
  if (typeof paymentMethodValue !== 'string' || !/^[a-z0-9_-]{1,32}$/i.test(paymentMethodValue.trim())) {
    throw new HttpError(400, 'invalid_payment_method', 'payment_method harus berupa ID metode Trakteer yang valid.');
  }
  const paymentMethod = paymentMethodValue.trim().toLowerCase();
  const roundingValue = body.rounding;
  if (roundingValue !== undefined && roundingValue !== null && roundingValue !== 'up') {
    throw new HttpError(400, 'invalid_rounding', 'rounding hanya menerima nilai "up".');
  }
  const phone = optionalString(body.phone, 'phone', 20);
  const cashtag = optionalString(body.cashtag, 'cashtag', 64);
  const supportMessage = optionalSupportMessage(body.support_message);
  return {
    amount,
    currency,
    description,
    externalReference,
    returnUrl,
    metadata,
    paymentMethod,
    rounding: roundingValue === 'up' ? 'up' : null,
    phone,
    cashtag,
    supportMessage,
  };
}

async function loadPayment(env: Env, appId: string, paymentId: string): Promise<PaymentRow | null> {
  return env['bin-pay'].prepare(
    `SELECT p.id, p.order_id, p.app_id, p.reference_code, p.amount, p.currency, p.status,
            p.cancelled_at, p.checkout_token_hash, p.expires_at, p.created_at, p.updated_at, p.paid_at,
            p.provider_reference, p.instructions_json, p.requested_amount, o.description AS order_description,
            o.external_reference, o.return_url, a.name AS app_name, a.environment AS app_environment
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     JOIN applications a ON a.id = p.app_id
     WHERE p.id = ? AND p.app_id = ? LIMIT 1`,
  ).bind(paymentId, appId).first<PaymentRow>();
}

function parseTrakteerInstructions(value: string | null, publicSupport = false): TrakteerPaymentInstructions | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<TrakteerPaymentInstructions>;
    if (parsed.provider !== 'trakteer') return null;
    const qrString = typeof parsed.qr_string === 'string' && parsed.qr_string.length <= 2000 &&
      /^[\x20-\x7E]+$/.test(parsed.qr_string)
      ? parsed.qr_string
      : null;
    const qrAmount = getQrisAmount(qrString);
    const amount = typeof parsed.amount === 'number' && Number.isSafeInteger(parsed.amount) && parsed.amount >= 0
      ? parsed.amount
      : null;
    const totalPrice = typeof parsed.total_price === 'number' && Number.isSafeInteger(parsed.total_price) &&
      amount !== null && parsed.total_price >= amount
      ? parsed.total_price
      : null;
    return {
      ...parsed,
      payment_method: typeof parsed.payment_method === 'string' ? parsed.payment_method : '',
      payment_method_label: typeof parsed.payment_method_label === 'string' ? parsed.payment_method_label : '',
      payment_method_group: typeof parsed.payment_method_group === 'string' && parsed.payment_method_group.length <= 120
        ? parsed.payment_method_group
        : '',
      gateway: parsed.gateway === 'xendit' || parsed.gateway === 'midtrans' ? parsed.gateway : null,
      total_price: totalPrice,
      estimated_fee: totalPrice !== null && amount !== null ? totalPrice - amount : null,
      qr_amount: qrAmount,
      checkout_url: publicSupport
        ? sanitizePublicSupportCheckoutUrl(parsed.checkout_url)
        : sanitizeGatewayCheckoutUrl(parsed.checkout_url),
      qr_string: qrString,
    } as TrakteerPaymentInstructions;
  } catch {
    return null;
  }
}

function publicSupportPaymentInstructions(instructions: TrakteerPaymentInstructions | null): TrakteerPaymentInstructions | null {
  if (!instructions) return null;
  const category = getPublicSupportPaymentCategory({
    id: instructions.payment_method,
    label: instructions.payment_method_label,
    group_label: instructions.payment_method_group ?? '',
    gateway: instructions.gateway ?? null,
  });
  if (category !== 'qris') return null;
  return instructions.qr_string && !instructions.checkout_url
    ? { ...instructions, checkout_url: null }
    : null;
}

async function responseForPayment(
  request: Request,
  env: Env,
  payment: PaymentRow,
  statusCode: number,
  includeToken: boolean,
  publicSupport = false,
): Promise<Response> {
  const checkoutToken = includeToken
    ? await deriveCheckoutToken(payment.id, env.CHECKOUT_TOKEN_SECRET || '')
    : undefined;
  const parsedInstructions = parseTrakteerInstructions(payment.instructions_json, publicSupport);
  const availableInstructions = publicSupport ? publicSupportPaymentInstructions(parsedInstructions) : parsedInstructions;
  const paymentInstructions = payment.status === 'CANCELLED' ? null : availableInstructions;
  const response: Record<string, unknown> = {
    payment_id: payment.id,
    order_id: payment.order_id,
    app_id: payment.app_id,
    reference_code: payment.reference_code,
    amount: payment.amount,
    requested_amount: payment.requested_amount ?? payment.amount,
    currency: payment.currency,
    status: payment.status,
    cancelled_at: payment.cancelled_at ?? null,
    expires_at: payment.expires_at,
    created_at: payment.created_at,
    return_url: payment.return_url ?? null,
    payment_instructions: paymentInstructions,
    provider_checkout_ready: payment.status !== 'CANCELLED' &&
      (payment.app_environment === 'sandbox' || Boolean(paymentInstructions?.qr_string || paymentInstructions?.checkout_url)),
    environment: payment.app_environment === 'sandbox' ? 'sandbox' : 'live',
    ...(payment.app_environment === 'sandbox' ? { test_mode: true } : {}),
  };
  if (checkoutToken) {
    response.checkout_token = checkoutToken;
    response.checkout_url = `${publicBaseUrlFor(request, env)}/checkout/${encodeURIComponent(checkoutToken)}`;
  }
  return jsonResponse(response, statusCode);
}

export async function createPayment(request: Request, env: Env, requestId?: string): Promise<Response> {
  const auth = await authenticateApp(request, env);
  return createPaymentForApp(request, env, auth, requestId);
}

const SANDBOX_PROVIDER_ACCOUNT_ID = 'prv_cgs_sandbox';

async function createSandboxPaymentForApp(
  request: Request,
  env: Env,
  auth: AppAuth,
  input: CreateInput,
  idemKey: string,
): Promise<Response> {
  const application = await env['bin-pay'].prepare(
    `SELECT id, prefix, name FROM applications
     WHERE id = ? AND environment = 'sandbox' AND status = 'ACTIVE' LIMIT 1`,
  ).bind(auth.appId).first<{ id: string; prefix: string | null; name: string }>();
  if (!application || !application.prefix) {
    throw new HttpError(401, 'sandbox_key_inactive', 'Kredensial sandbox tidak aktif. Periksa status aplikasi pada dashboard.');
  }

  const [phoneFingerprint, cashtagFingerprint] = await Promise.all([
    input.phone ? hmacHex(env.CHECKOUT_TOKEN_SECRET || '', `sandbox-phone:${input.phone}`) : Promise.resolve(null),
    input.cashtag ? hmacHex(env.CHECKOUT_TOKEN_SECRET || '', `sandbox-cashtag:${input.cashtag}`) : Promise.resolve(null),
  ]);
  const requestHashPayload: Record<string, unknown> = {
    environment: 'sandbox',
    app_id: auth.appId,
    amount: input.amount,
    currency: input.currency,
    description: input.description,
    external_reference: input.externalReference,
    return_url: input.returnUrl,
    metadata: input.metadata,
    payment_method: input.paymentMethod,
    rounding: input.rounding,
    phone_fingerprint: phoneFingerprint,
    cashtag_fingerprint: cashtagFingerprint,
  };
  if (input.supportMessage !== null) requestHashPayload.support_message = input.supportMessage;
  const requestHash = await sha256Hex(JSON.stringify(canonicalize(requestHashPayload)));
  const checkedAt = new Date().toISOString();
  const prior = await env['bin-pay'].prepare(
    `SELECT request_hash, payment_id FROM idempotency_records
     WHERE app_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1`,
  ).bind(auth.appId, idemKey, checkedAt).first<{ request_hash: string; payment_id: string }>();
  if (prior) {
    if (prior.request_hash !== requestHash) {
      throw new HttpError(409, 'idempotency_conflict', 'Idempotency-Key ini sudah digunakan untuk payload sandbox yang berbeda.');
    }
    const existing = await loadPayment(env, auth.appId, prior.payment_id);
    if (!existing) throw new HttpError(500, 'idempotency_incomplete', 'Data idempotensi sandbox tidak lengkap; hubungi administrator.');
    return responseForPayment(request, env, existing, 200, true);
  }

  if (input.externalReference) {
    const existingReference = await env['bin-pay'].prepare(
      'SELECT id FROM orders WHERE app_id = ? AND external_reference = ? LIMIT 1',
    ).bind(auth.appId, input.externalReference).first<{ id: string }>();
    if (existingReference) throw new HttpError(409, 'external_reference_conflict', 'external_reference tersebut sudah pernah dipakai dalam sandbox aplikasi ini.');
  }

  const orderId = randomId('ord_sandbox');
  const paymentId = randomId('pay_sandbox');
  const referenceCode = `${application.prefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
  const checkoutToken = await deriveCheckoutToken(paymentId, env.CHECKOUT_TOKEN_SECRET || '');
  const checkoutTokenHash = await sha256Hex(checkoutToken);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
  const idempotencyExpiresAt = new Date(now.getTime() + IDEMPOTENCY_RETENTION_MS).toISOString();
  const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;
  const instructionsJson = JSON.stringify({
    provider: 'sandbox',
    environment: 'sandbox',
    payment_method: input.paymentMethod,
    payment_method_label: input.paymentMethod.toUpperCase(),
  });

  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `INSERT INTO idempotency_records (app_id, idempotency_key, request_hash, order_id, payment_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(app_id, idempotency_key) DO UPDATE SET
         request_hash = excluded.request_hash, order_id = excluded.order_id,
         payment_id = excluded.payment_id, created_at = excluded.created_at,
         expires_at = excluded.expires_at
       WHERE idempotency_records.expires_at <= excluded.created_at`,
    ).bind(auth.appId, idemKey, requestHash, orderId, paymentId, nowIso, idempotencyExpiresAt),
    env['bin-pay'].prepare(
      `INSERT INTO orders
         (id, app_id, external_reference, reference_code, amount, currency, description, metadata_json, return_url, status, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?
       WHERE EXISTS (
         SELECT 1 FROM idempotency_records
         WHERE app_id = ? AND idempotency_key = ? AND request_hash = ? AND payment_id = ?
       )`,
    ).bind(orderId, auth.appId, input.externalReference, referenceCode, input.amount, input.currency,
      input.description, metadataJson, input.returnUrl, nowIso, nowIso, auth.appId, idemKey, requestHash, paymentId),
    env['bin-pay'].prepare(
      `INSERT INTO payments
         (id, order_id, app_id, reference_code, amount, requested_amount, currency, status,
          checkout_token_hash, provider_account_id, instructions_json, expires_at, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND app_id = ?)`,
    ).bind(paymentId, orderId, auth.appId, referenceCode, input.amount, input.amount, input.currency,
      checkoutTokenHash, SANDBOX_PROVIDER_ACCOUNT_ID, instructionsJson, expiresAt, nowIso, nowIso, orderId, auth.appId),
  ]);

  const committed = await env['bin-pay'].prepare(
    `SELECT request_hash, payment_id FROM idempotency_records WHERE app_id = ? AND idempotency_key = ? LIMIT 1`,
  ).bind(auth.appId, idemKey).first<{ request_hash: string; payment_id: string }>();
  if (!committed) throw new HttpError(500, 'sandbox_payment_create_failed', 'Payment sandbox tidak berhasil dibuat.');
  if (committed.request_hash !== requestHash) {
    throw new HttpError(409, 'idempotency_conflict', 'Idempotency-Key ini sudah dipakai untuk payload sandbox yang berbeda.');
  }
  const createdHere = committed.payment_id === paymentId;
  const payment = await loadPayment(env, auth.appId, committed.payment_id);
  if (!payment) throw new HttpError(500, 'idempotency_incomplete', 'Data payment sandbox tidak lengkap; hubungi administrator.');
  return responseForPayment(request, env, payment, createdHere ? 201 : 200, true);
}

export interface CreatePaymentOptions {
  publicSupport?: boolean;
  expectedCreatorUserId?: string;
}

export async function createPaymentForApp(
  request: Request,
  env: Env,
  auth: AppAuth,
  requestId?: string,
  options: CreatePaymentOptions = {},
): Promise<Response> {
  if (!env.CHECKOUT_TOKEN_SECRET || env.CHECKOUT_TOKEN_SECRET.length < 32) {
    throw new HttpError(503, 'checkout_token_not_configured', 'CHECKOUT_TOKEN_SECRET belum dikonfigurasi.');
  }
  const idemKey = request.headers.get('idempotency-key')?.trim() || '';
  if (!/^[\x21-\x7e]{8,128}$/.test(idemKey)) {
    throw new HttpError(400, 'idempotency_key_required', 'Header Idempotency-Key wajib diisi (8–128 karakter ASCII tanpa spasi).');
  }

  const { value } = await readJson(request);
  if (options.publicSupport) {
    const body = asRecord(value);
    const allowedFields = new Set(['amount', 'currency', 'payment_method', 'phone', 'cashtag']);
    if (Object.keys(body).some((field) => !allowedFields.has(field)) ||
        typeof body.payment_method !== 'string' || !body.payment_method.trim()) {
      throw new HttpError(400, 'support_payment_request_invalid', 'Halaman dukungan hanya menerima nominal IDR, metode yang tersedia, dan data pembayaran yang diminta metode tersebut.');
    }
  }
  const input = parseCreateInput(value, auth);
  if (auth.environment === 'sandbox') {
    if (options.publicSupport) {
      throw new HttpError(403, 'sandbox_public_support_not_allowed', 'Sandbox tidak dapat membuat checkout Support Developers.');
    }
    return createSandboxPaymentForApp(request, env, auth, input, idemKey);
  }
  if (auth.environment !== 'live') {
    throw new HttpError(401, 'application_environment_invalid', 'Environment kredensial aplikasi tidak valid.');
  }
  const [phoneFingerprint, cashtagFingerprint] = await Promise.all([
    input.phone ? hmacHex(env.CHECKOUT_TOKEN_SECRET, `trakteer-phone:${input.phone}`) : Promise.resolve(null),
    input.cashtag ? hmacHex(env.CHECKOUT_TOKEN_SECRET, `trakteer-cashtag:${input.cashtag}`) : Promise.resolve(null),
  ]);
  const requestHashPayload: Record<string, unknown> = {
    app_id: auth.appId,
    amount: input.amount,
    currency: input.currency,
    description: input.description,
    external_reference: input.externalReference,
    return_url: input.returnUrl,
    metadata: input.metadata,
    payment_method: input.paymentMethod,
    rounding: input.rounding,
    phone_fingerprint: phoneFingerprint,
    cashtag_fingerprint: cashtagFingerprint,
  };
  // Keep the exact legacy idempotency hash for older API requests that omit
  // support_message, including retries against records created before rollout.
  if (input.supportMessage !== null) requestHashPayload.support_message = input.supportMessage;
  const requestHash = await sha256Hex(JSON.stringify(canonicalize(requestHashPayload)));

  const idempotencyCheckedAt = new Date().toISOString();
  const prior = await env['bin-pay'].prepare(
    `SELECT request_hash, order_id, payment_id FROM idempotency_records
     WHERE app_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1`,
  ).bind(auth.appId, idemKey, idempotencyCheckedAt).first<{ request_hash: string; order_id: string; payment_id: string }>();
  if (prior) {
    if (prior.request_hash !== requestHash) {
      throw new HttpError(409, 'idempotency_conflict', 'Idempotency-Key ini sudah digunakan untuk payload yang berbeda.');
    }
    const payment = await loadPayment(env, auth.appId, prior.payment_id);
    if (!payment) throw new HttpError(500, 'idempotency_incomplete', 'Data idempotensi tidak lengkap; hubungi administrator.');
    const stillCreating = payment.app_environment !== 'sandbox' && payment.status === 'PENDING' && !parseTrakteerInstructions(payment.instructions_json);
    return responseForPayment(request, env, payment, stillCreating ? 202 : 200, true, Boolean(options.publicSupport));
  }

  if (options.publicSupport) await enforcePublicSupportRateLimit(request, env);

  if (input.externalReference) {
    const existingReference = await env['bin-pay'].prepare(
      'SELECT id FROM orders WHERE app_id = ? AND external_reference = ? LIMIT 1',
    ).bind(auth.appId, input.externalReference).first<{ id: string }>();
    if (existingReference) throw new HttpError(409, 'external_reference_conflict', 'external_reference tersebut sudah pernah dipakai.');
  }

  const provider = await env['bin-pay'].prepare(
    `SELECT p.id, p.creator_user_id, a.prefix, a.name AS app_name, a.webhook_url,
            a.trakteer_settings_enabled, a.trakteer_is_anonym, a.trakteer_is_private,
            a.trakteer_is_showing_email, a.trakteer_support_message_enabled,
            a.trakteer_support_message_template, a.trakteer_random_name_enabled,
            a.trakteer_random_message_enabled
     FROM provider_accounts p
     JOIN applications a ON a.id = ? AND a.environment = 'live'
     WHERE p.provider = 'trakteer' AND p.account_key = 'primary' AND p.is_active = 1 LIMIT 1`,
  ).bind(auth.appId).first<{
    id: string;
    creator_user_id: string | null;
    prefix: string | null;
    app_name?: string | null;
    webhook_url: string | null;
    trakteer_settings_enabled?: number | boolean | null;
    trakteer_is_anonym?: number | boolean | null;
    trakteer_is_private?: number | boolean | null;
    trakteer_is_showing_email?: number | boolean | null;
    trakteer_support_message_enabled?: number | boolean | null;
    trakteer_support_message_template?: string | null;
    trakteer_random_name_enabled?: number | boolean | null;
    trakteer_random_message_enabled?: number | boolean | null;
  }>();
  if (!provider?.creator_user_id) {
    throw new HttpError(503, 'trakteer_not_configured', 'Konfigurasikan Creator user ID dan token webhook Trakteer di dashboard admin terlebih dahulu.');
  }
  if (options.expectedCreatorUserId && provider.creator_user_id !== options.expectedCreatorUserId) {
    throw new HttpError(503, 'support_creator_not_configured', 'Connector Trakteer utama tidak sesuai dengan akun Support Developers.');
  }
  if (!provider.prefix || !/^[A-Z0-9]{2,5}$/.test(provider.prefix)) {
    throw new HttpError(503, 'application_prefix_not_configured', 'Aplikasi belum memiliki prefix korelasi. Atur prefix 2–5 karakter di dashboard admin sebelum membuat payment.');
  }
  if (!provider.webhook_url && !options.publicSupport) {
    throw new HttpError(503, 'application_webhook_not_configured', 'Aplikasi belum memiliki URL relay HTTPS. Atur webhook URL di dashboard admin sebelum membuat payment.');
  }
  if (provider.webhook_url) {
    try {
      validateWebhookUrl(provider.webhook_url);
    } catch {
      throw new HttpError(503, 'application_webhook_invalid', 'URL relay aplikasi tidak valid. Perbarui ke URL HTTPS publik melalui dashboard admin sebelum membuat payment.');
    }
  }
  const trakteerSettingsEnabled = databaseBoolean(provider.trakteer_settings_enabled, false);
  const supportMessageEnabled = trakteerSettingsEnabled &&
    databaseBoolean(provider.trakteer_support_message_enabled, false);
  if (input.supportMessage !== null && !trakteerSettingsEnabled) {
    throw new HttpError(
      400,
      'trakteer_settings_disabled',
      'Teks support_message hanya dapat dikirim setelah pengaturan Trakteer per aplikasi diaktifkan di dashboard Bridge.',
    );
  }
  if (input.supportMessage && !supportMessageEnabled) {
    throw new HttpError(
      400,
      'support_message_disabled',
      'Aktifkan teks Support Message untuk aplikasi ini di dashboard Bridge sebelum mengirim support_message.',
    );
  }

  const [method, unitPrice] = await Promise.all([
    getSupportedTrakteerMethod(input.paymentMethod, requestId),
    getTrakteerUnitPrice(provider.creator_user_id, requestId),
  ]);
  const supportCategory = options.publicSupport
    ? getPublicSupportPaymentCategory({
      id: input.paymentMethod,
      label: method.label,
      group_label: method.group_label,
      gateway: method.gateway,
    })
    : null;
  if (options.publicSupport && supportCategory !== 'qris') {
    throw new HttpError(
      400,
      'support_payment_method_unavailable',
      'Untuk sementara, Support Developers hanya menerima QRIS yang dapat ditampilkan inline di checkout Zevo Pay. Metode bank, virtual account, dan dompet digital dinonaktifkan sampai Trakteer menyediakan instruksi pembayaran native resmi.',
    );
  }
  validateTrakteerMethodFields(input.paymentMethod, input.phone, input.cashtag, method.gateway);
  if (options.publicSupport) {
    const requiredFields = getTrakteerMethodRequiredFields(input.paymentMethod, method.gateway);
    if ((input.phone && !requiredFields.includes('phone')) ||
        (input.cashtag && !requiredFields.includes('cashtag'))) {
      throw new HttpError(400, 'support_payment_request_invalid', 'Data telepon atau cashtag hanya boleh dikirim untuk metode yang memerlukannya.');
    }
  }
  const plan = planTrakteerUnits(input.amount, unitPrice, input.rounding);
  validateTrakteerMethodAmount(method, plan.amount);

  const orderId = randomId('ord');
  const paymentId = randomId('pay');
  const referenceSuffix = crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase();
  const referenceCode = `${provider.prefix}-${referenceSuffix}`;
  const checkoutToken = await deriveCheckoutToken(paymentId, env.CHECKOUT_TOKEN_SECRET);
  const checkoutTokenHash = await sha256Hex(checkoutToken);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
  const idempotencyExpiresAt = new Date(now.getTime() + IDEMPOTENCY_RETENTION_MS).toISOString();
  const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `INSERT INTO idempotency_records (app_id, idempotency_key, request_hash, order_id, payment_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(app_id, idempotency_key) DO UPDATE SET
         request_hash = excluded.request_hash,
         order_id = excluded.order_id,
         payment_id = excluded.payment_id,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at
       WHERE idempotency_records.expires_at <= excluded.created_at`,
    ).bind(auth.appId, idemKey, requestHash, orderId, paymentId, nowIso, idempotencyExpiresAt),
    env['bin-pay'].prepare(
      `INSERT INTO orders
         (id, app_id, external_reference, reference_code, amount, currency, description, metadata_json, return_url, status, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?
       WHERE EXISTS (
         SELECT 1 FROM idempotency_records
         WHERE app_id = ? AND idempotency_key = ? AND request_hash = ? AND payment_id = ?
       )`,
    ).bind(orderId, auth.appId, input.externalReference, referenceCode, plan.amount, input.currency,
      input.description, metadataJson, input.returnUrl, nowIso, nowIso, auth.appId, idemKey, requestHash, paymentId),
    env['bin-pay'].prepare(
      `INSERT INTO payments
         (id, order_id, app_id, reference_code, amount, requested_amount, currency, status, checkout_token_hash,
          provider_account_id, expires_at, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND app_id = ?)`,
    ).bind(paymentId, orderId, auth.appId, referenceCode, plan.amount, input.amount, input.currency, checkoutTokenHash,
      provider.id, expiresAt, nowIso, nowIso, orderId, auth.appId),
  ]);

  const committed = await env['bin-pay'].prepare(
    `SELECT request_hash, payment_id FROM idempotency_records WHERE app_id = ? AND idempotency_key = ? LIMIT 1`,
  ).bind(auth.appId, idemKey).first<{ request_hash: string; payment_id: string }>();
  if (!committed) throw new HttpError(500, 'payment_create_failed', 'Payment intent tidak berhasil dibuat.');
  if (committed.request_hash !== requestHash) {
    throw new HttpError(409, 'idempotency_conflict', 'Idempotency-Key ini sudah digunakan untuk payload yang berbeda.');
  }

  const createdHere = committed.payment_id === paymentId;
  if (!createdHere) {
    const existing = await loadPayment(env, auth.appId, committed.payment_id);
    if (!existing) throw new HttpError(500, 'idempotency_incomplete', 'Data idempotensi tidak lengkap; hubungi administrator.');
    const stillCreating = existing.app_environment !== 'sandbox' && existing.status === 'PENDING' && !parseTrakteerInstructions(existing.instructions_json);
    return responseForPayment(request, env, existing, stillCreating ? 202 : 200, true, Boolean(options.publicSupport));
  }

  try {
    const sessionContent = resolveTrakteerSessionContent({
      settings: {
        enabled: trakteerSettingsEnabled,
        isAnonym: databaseBoolean(provider.trakteer_is_anonym, true),
        isPrivate: databaseBoolean(provider.trakteer_is_private, true),
        isShowingEmail: databaseBoolean(provider.trakteer_is_showing_email, false),
        supportMessageEnabled,
        supportMessageTemplate: typeof provider.trakteer_support_message_template === 'string'
          ? provider.trakteer_support_message_template
          : '',
        randomNameEnabled: databaseBoolean(provider.trakteer_random_name_enabled, false),
        randomMessageEnabled: databaseBoolean(provider.trakteer_random_message_enabled, false),
      },
      appName: typeof provider.app_name === 'string' && provider.app_name.trim()
        ? provider.app_name
        : auth.appName,
      referenceCode,
      supportMessageOverride: input.supportMessage,
    });
    const instructions = await createTrakteerSession({
      creatorUserId: provider.creator_user_id,
      paymentMethod: input.paymentMethod,
      referenceCode,
      phone: input.phone,
      cashtag: input.cashtag,
      requestedAmount: input.amount,
      plan,
      method,
      publicSupport: Boolean(options.publicSupport),
      ...sessionContent,
    }, requestId);
    const sessionInstructions = options.publicSupport
      ? { ...instructions, payment_method_group: method.group_label }
      : instructions;
    const safeInstructions = parseTrakteerInstructions(JSON.stringify(sessionInstructions), Boolean(options.publicSupport));
    const supportInstructionsReady = Boolean(safeInstructions?.payment_method === input.paymentMethod &&
      safeInstructions.payment_method_label === method.label &&
      safeInstructions.payment_method_group === method.group_label &&
      safeInstructions.gateway === method.gateway && supportCategory &&
      (supportCategory === 'qris'
        ? safeInstructions.qr_string && !safeInstructions.checkout_url
        : safeInstructions.qr_string || safeInstructions.checkout_url));
    if (options.publicSupport ? !supportInstructionsReady : !safeInstructions?.qr_string && !safeInstructions?.checkout_url) {
      throw new HttpError(
        502,
        options.publicSupport ? 'support_checkout_unavailable' : 'trakteer_checkout_unavailable',
        options.publicSupport
          ? 'Trakteer belum mengembalikan QR atau halaman pembayaran terverifikasi untuk metode ini. Intent dibatalkan tanpa tautan arbitrer.'
          : 'Trakteer tidak menyediakan QR inline atau URL checkout gateway terverifikasi untuk metode ini; pembayaran tidak dapat dilanjutkan dengan aman.',
      );
    }
    const storedInstructions = safeInstructions;
    const savedAt = new Date().toISOString();
    await env['bin-pay'].prepare(
      `UPDATE payments SET instructions_json = ?, updated_at = ?
       WHERE id = ? AND status IN ('PENDING', 'PAID')`,
    ).bind(JSON.stringify(storedInstructions), savedAt, paymentId).run();
  } catch (error) {
    const failedAt = new Date().toISOString();
    await env['bin-pay'].batch([
      env['bin-pay'].prepare(
        `UPDATE payments SET status = 'FAILED', updated_at = ?
         WHERE id = ? AND status = 'PENDING'`,
      ).bind(failedAt, paymentId),
      env['bin-pay'].prepare(
        `UPDATE orders SET status = 'FAILED', updated_at = ?
         WHERE id = ? AND status = 'PENDING'
           AND EXISTS (SELECT 1 FROM payments WHERE id = ? AND status = 'FAILED')`,
      ).bind(failedAt, orderId, paymentId),
    ]);
    throw error;
  }

  const payment = await loadPayment(env, auth.appId, paymentId);
  if (!payment) throw new HttpError(500, 'payment_create_failed', 'Payment intent tidak berhasil disimpan.');
  return responseForPayment(request, env, payment, 201, true, Boolean(options.publicSupport));
}

export async function getPayment(request: Request, env: Env, paymentId: string): Promise<Response> {
  const auth = await authenticateApp(request, env);
  const payment = await loadPayment(env, auth.appId, paymentId);
  if (!payment) throw new HttpError(404, 'payment_not_found', 'Payment tidak ditemukan.');
  return responseForPayment(request, env, payment, 200, false);
}

function cancellationEnvironmentFields(environment: AppAuth['environment']): Record<string, unknown> {
  return {
    environment,
    ...(environment === 'sandbox' ? { test_mode: true } : {}),
  };
}

function cancellationSuccessResponse(
  payment: PaymentRow,
  environment: AppAuth['environment'],
  alreadyCancelled: boolean,
): Response {
  return jsonResponse({
    payment_id: payment.id,
    order_id: payment.order_id,
    status: 'CANCELLED',
    cancelled_at: payment.cancelled_at ?? null,
    already_cancelled: alreadyCancelled,
    cancellation_scope: 'local_only',
    provider_session_revoked: false,
    refund_issued: false,
    ...cancellationEnvironmentFields(environment),
  });
}

function cancellationConflictResponse(
  payment: PaymentRow,
  environment: AppAuth['environment'],
  requestId?: string,
): Response {
  return jsonResponse({
    error: {
      code: 'payment_not_cancellable',
      message: `Payment berstatus ${payment.status} dan tidak dapat dibatalkan.`,
    },
    payment_id: payment.id,
    order_id: payment.order_id,
    status: payment.status,
    cancelled_at: payment.cancelled_at ?? null,
    request_id: requestId ?? null,
    ...cancellationEnvironmentFields(environment),
  }, 409);
}

async function expirePaymentForCancellation(
  env: Env,
  payment: PaymentRow,
  auth: AppAuth,
  now: string,
): Promise<void> {
  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `UPDATE payments SET status = 'EXPIRED', updated_at = ?
       WHERE id = ? AND app_id = ? AND status = 'PENDING' AND expires_at <= ?
         AND EXISTS (
           SELECT 1 FROM applications a
           WHERE a.id = payments.app_id AND a.environment = ?
         )`,
    ).bind(now, payment.id, auth.appId, now, auth.environment),
    env['bin-pay'].prepare(
      `UPDATE orders SET status = 'EXPIRED', updated_at = ?
       WHERE id = ? AND app_id = ? AND status = 'PENDING'
         AND EXISTS (
           SELECT 1 FROM payments p
           JOIN applications a ON a.id = p.app_id
           WHERE p.id = ? AND p.order_id = orders.id AND p.app_id = orders.app_id
             AND p.status = 'EXPIRED' AND p.expires_at <= ? AND a.environment = ?
         )`,
    ).bind(now, payment.order_id, auth.appId, payment.id, now, auth.environment),
  ]);
}

export async function cancelPayment(
  request: Request,
  env: Env,
  paymentId: string,
  requestId?: string,
): Promise<Response> {
  const auth = await authenticateApp(request, env);
  const payment = await loadPayment(env, auth.appId, paymentId);
  if (!payment || payment.app_environment !== auth.environment) {
    throw new HttpError(404, 'payment_not_found', 'Payment tidak ditemukan.');
  }

  if (payment.status === 'CANCELLED' && payment.cancelled_at) {
    return cancellationSuccessResponse(payment, auth.environment, true);
  }
  if (payment.status !== 'PENDING') {
    return cancellationConflictResponse(payment, auth.environment, requestId);
  }

  const now = new Date().toISOString();
  if (payment.expires_at <= now) {
    await expirePaymentForCancellation(env, payment, auth, now);
    const latest = await loadPayment(env, auth.appId, paymentId);
    if (!latest || latest.app_environment !== auth.environment) {
      throw new HttpError(404, 'payment_not_found', 'Payment tidak ditemukan.');
    }
    if (latest.status === 'CANCELLED' && latest.cancelled_at) {
      return cancellationSuccessResponse(latest, auth.environment, true);
    }
    return cancellationConflictResponse(latest, auth.environment, requestId);
  }

  const cancelledAt = now;
  const cancellationResults = await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `UPDATE payments SET status = 'CANCELLED', cancelled_at = ?, updated_at = ?
       WHERE id = ? AND app_id = ? AND status = 'PENDING' AND expires_at > ?
         AND EXISTS (
           SELECT 1 FROM applications a
           WHERE a.id = payments.app_id AND a.environment = ?
         )`,
    ).bind(cancelledAt, now, payment.id, auth.appId, now, auth.environment),
    env['bin-pay'].prepare(
      `UPDATE orders SET status = 'CANCELLED', updated_at = ?
       WHERE id = ? AND app_id = ? AND status = 'PENDING'
         AND EXISTS (
           SELECT 1 FROM payments p
           WHERE p.id = ? AND p.order_id = orders.id AND p.app_id = orders.app_id
             AND p.status = 'CANCELLED' AND p.cancelled_at = ?
         )`,
    ).bind(now, payment.order_id, auth.appId, payment.id, cancelledAt),
    env['bin-pay'].prepare(
      `INSERT INTO audit_logs
         (id, actor_admin_id, actor_type, action, target_type, target_id, metadata_json, request_id, created_at)
       SELECT ?, NULL, 'SYSTEM', 'payment.cancelled_by_application', 'payment', ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM payments p
         WHERE p.id = ? AND p.app_id = ? AND p.status = 'CANCELLED' AND p.cancelled_at = ?
       )
         AND NOT EXISTS (
           SELECT 1 FROM audit_logs
           WHERE action = 'payment.cancelled_by_application' AND target_type = 'payment' AND target_id = ?
         )`,
    ).bind(randomId('aud'), payment.id, JSON.stringify({
      actor: 'application_api',
      app_id: auth.appId,
      credential_id: auth.credentialId,
      environment: auth.environment,
      cancellation_scope: 'local_only',
      provider_session_revoked: false,
      refund_issued: false,
    }), requestId ?? null, now, payment.id, auth.appId, cancelledAt, payment.id),
  ]);

  const latest = await loadPayment(env, auth.appId, paymentId);
  if (!latest || latest.app_environment !== auth.environment) {
    throw new HttpError(404, 'payment_not_found', 'Payment tidak ditemukan.');
  }
  if (latest.status === 'CANCELLED' && latest.cancelled_at) {
    const appliedByThisRequest = (cancellationResults[0]?.meta?.changes ?? 0) === 1;
    return cancellationSuccessResponse(latest, auth.environment, !appliedByThisRequest);
  }
  return cancellationConflictResponse(latest, auth.environment, requestId);
}

export async function getOrderStatus(request: Request, env: Env, orderId: string): Promise<Response> {
  const auth = await authenticateApp(request, env);
  const row = await env['bin-pay'].prepare(
    `SELECT o.id AS order_id, o.status, o.amount, o.currency, o.reference_code, o.created_at, o.paid_at, o.return_url,
            p.id AS payment_id, p.requested_amount, p.expires_at, a.environment
     FROM orders o JOIN payments p ON p.order_id = o.id
     JOIN applications a ON a.id = o.app_id
     WHERE o.id = ? AND o.app_id = ? LIMIT 1`,
  ).bind(orderId, auth.appId).first<Record<string, unknown>>();
  if (!row) throw new HttpError(404, 'order_not_found', 'Order tidak ditemukan.');
  const environment = row.environment === 'sandbox' ? 'sandbox' : 'live';
  return jsonResponse({ ...row, environment, ...(environment === 'sandbox' ? { test_mode: true } : {}) });
}

export async function getCheckoutInfo(env: Env, token: string): Promise<Record<string, unknown>> {
  if (!env.CHECKOUT_TOKEN_SECRET || env.CHECKOUT_TOKEN_SECRET.length < 32) {
    throw new HttpError(503, 'checkout_not_configured', 'Checkout belum dikonfigurasi.');
  }
  const tokenHash = await sha256Hex(token);
  const row = await env['bin-pay'].prepare(
    `SELECT p.id AS payment_id, p.order_id, p.reference_code, p.amount, p.requested_amount, p.currency, p.status,
            p.expires_at, p.created_at, p.paid_at, p.instructions_json, o.description, o.return_url,
            a.id AS application_id, a.website_url AS application_website_url,
            a.updated_at AS application_updated_at, a.name AS application_name,
            a.environment AS application_environment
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
    // A settlement webhook may win the race with the expiry update. Return the
    // committed state instead of reporting EXPIRED when the payment is PAID.
    const latest = await env['bin-pay'].prepare('SELECT status, paid_at FROM payments WHERE id = ? LIMIT 1')
      .bind(row.payment_id).first<{ status: string; paid_at: string | null }>();
    row.status = latest?.status ?? 'EXPIRED';
    if (latest?.status === 'PAID') row.paid_at = latest.paid_at;
  }

  const isPublicSupportCheckout = row.application_id === PUBLIC_SUPPORT_APPLICATION_ID;
  const parsedInstructions = parseTrakteerInstructions(row.instructions_json as string | null, isPublicSupportCheckout);
  const availableInstructions = isPublicSupportCheckout
    ? publicSupportPaymentInstructions(parsedInstructions)
    : parsedInstructions;
  const paymentInstructions = row.status === 'CANCELLED' ? null : availableInstructions;
  return {
    payment_id: row.payment_id,
    application_id: row.application_id,
    order_id: row.order_id,
    reference_code: row.reference_code,
    amount: row.amount,
    requested_amount: row.requested_amount ?? row.amount,
    currency: row.currency,
    status: row.status,
    expires_at: row.expires_at,
    paid_at: row.paid_at,
    return_url: row.return_url,
    payment_instructions: paymentInstructions,
    description: row.description,
    application_name: row.application_name,
    application_icon_url: row.application_id === PUBLIC_SUPPORT_APPLICATION_ID
      ? '/zevo-mark.svg'
      : typeof row.application_website_url === 'string' && row.application_website_url &&
        typeof row.application_updated_at === 'string'
        ? `/api/v1/public/applications/${encodeURIComponent(String(row.application_id))}/icon?v=${encodeURIComponent(row.application_updated_at)}`
        : null,
    provider_checkout_ready: row.status !== 'CANCELLED' &&
      (row.application_environment === 'sandbox' || Boolean(paymentInstructions?.qr_string || paymentInstructions?.checkout_url)),
    provider: row.application_environment === 'sandbox' ? 'sandbox' : 'trakteer',
    environment: row.application_environment === 'sandbox' ? 'sandbox' : 'live',
    ...(row.application_environment === 'sandbox' ? { test_mode: true } : {}),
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
  const environment = auth.environment === 'sandbox' ? 'sandbox' : 'live';
  const rows = await env['bin-pay'].prepare(
    `SELECT p.id AS payment_id, p.order_id, p.reference_code, p.amount, p.requested_amount, p.currency, p.status,
            p.provider_reference, p.expires_at, p.created_at, p.paid_at, o.description, o.external_reference
     FROM payments p JOIN orders o ON o.id = p.order_id
     JOIN applications a ON a.id = p.app_id AND a.environment = ?
     WHERE p.app_id = ? AND (? IS NULL OR p.status = ?)
     ORDER BY p.created_at DESC LIMIT ?`,
  ).bind(environment, auth.appId, status, status, limit).all<Record<string, unknown>>();
  return jsonResponse({ payments: (rows.results ?? []).map((payment) => ({
    ...payment,
    environment,
    ...(environment === 'sandbox' ? { test_mode: true } : {}),
  })) });
}
