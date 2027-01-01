import { authenticateAdmin } from './auth';
import { writeAudit } from './audit';
import { decryptSecret, encryptSecret, hmacHex, randomId, randomToken, sha256Hex } from './crypto';
import { decryptTrakteerConnectorSecrets, encryptTrakteerConnectorSecrets, type TrakteerConnectorSecrets } from './trakteer-secrets';
import { HttpError } from './errors';
import { jsonResponse, readJson } from './http';
import { asRecord, normalizeSlug, optionalString, requiredString, validateApplicationWebsiteUrl, validateWebhookUrl } from './validation';
import { MAX_CUSTOM_TRAKTEER_MESSAGE_LENGTH } from './trakteer-content';
import { publicBaseUrlFor } from './public-url';
import type { AdminAuth, Env } from './types';

function configuredBaseUrl(request: Request, env: Env): string | null {
  if (env.ENVIRONMENT !== 'development' && !env.PUBLIC_BASE_URL) return null;
  return publicBaseUrlFor(request, env);
}

function queryLimit(request: Request, fallback = 50): number {
  const raw = new URL(request.url).searchParams.get('limit');
  const parsed = raw ? Number(raw) : fallback;
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(100, Math.max(1, parsed));
}

function validateApplicationPrefix(value: unknown): string {
  const prefix = requiredString(value, 'prefix', 5).toUpperCase();
  if (!/^[A-Z0-9]{2,5}$/.test(prefix)) {
    throw new HttpError(400, 'invalid_prefix', 'prefix harus terdiri dari 2–5 huruf atau angka.');
  }
  return prefix;
}

function optionalCredential(value: unknown, field: string, maxLength: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new HttpError(400, 'invalid_request', `${field} harus berupa secret teks (maksimal ${maxLength} karakter).`);
  }
  // Credentials are opaque values: validate without trimming or normalizing them.
  return value;
}

function databaseBoolean(value: unknown, fallback: boolean): boolean {
  if (value === true || value === 1 || value === '1') return true;
  if (value === false || value === 0 || value === '0') return false;
  return fallback;
}

function optionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') {
    throw new HttpError(400, 'invalid_request', `${field} harus bernilai true atau false.`);
  }
  return value;
}

function optionalTrakteerMessageTemplate(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  if (value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > MAX_CUSTOM_TRAKTEER_MESSAGE_LENGTH) {
    throw new HttpError(
      400,
      'invalid_request',
      `trakteer_support_message_template harus berupa teks (maksimal ${MAX_CUSTOM_TRAKTEER_MESSAGE_LENGTH} karakter).`,
    );
  }
  return value.trim();
}

async function admin(request: Request, env: Env): Promise<AdminAuth> {
  return authenticateAdmin(request, env);
}

async function computeWebhookSecretFingerprint(secret: string): Promise<string | null> {
  const normalizedSecret = secret.trim().replace(/^["']|["']$/g, '').trim();
  if (!normalizedSecret) return null;
  try {
    return (await hmacHex(normalizedSecret, 'quranku-cgs-webhook')).slice(0, 8);
  } catch {
    return null;
  }
}

async function webhookSecretFingerprint(ciphertext: unknown, env: Env): Promise<string | null> {
  if (typeof ciphertext !== 'string' || !ciphertext || !env.CREDENTIALS_ENCRYPTION_KEY) return null;
  try {
    return await computeWebhookSecretFingerprint(await decryptSecret(ciphertext, env.CREDENTIALS_ENCRYPTION_KEY));
  } catch {
    return null;
  }
}

export async function getAdminOverview(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const [payments, deliveries, provider] = await Promise.all([
    env['bin-pay'].prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'PAID' THEN 1 ELSE 0 END) AS paid,
              SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pending,
              COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount ELSE 0 END), 0) AS paid_amount
       FROM payments
       WHERE EXISTS (SELECT 1 FROM applications a WHERE a.id = payments.app_id AND a.environment = 'live')`,
    ).first<Record<string, number>>(),
    env['bin-pay'].prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN d.status = 'PENDING' THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN d.status = 'DEAD' THEN 1 ELSE 0 END) AS dead
       FROM webhook_deliveries d
       JOIN applications a ON a.id = d.app_id AND a.environment = 'live'`,
    ).first<Record<string, number>>(),
    env['bin-pay'].prepare(
      `SELECT display_name, creator_user_id, is_active, updated_at FROM provider_accounts
       WHERE provider = 'trakteer' AND account_key = 'primary' LIMIT 1`,
    ).first<{ display_name: string; creator_user_id: string | null; is_active: number; updated_at: string }>(),
  ]);
  const recent = await env['bin-pay'].prepare(
    `SELECT d.id, d.status, d.last_http_status, d.latency_ms, d.attempt_count, d.created_at, d.updated_at,
            d.payment_id, a.name AS app_name
     FROM webhook_deliveries d JOIN applications a ON a.id = d.app_id
     WHERE a.environment = 'live'
     ORDER BY d.created_at DESC LIMIT 6`,
  ).all<Record<string, unknown>>();
  return jsonResponse({
    environment: env.ENVIRONMENT || 'unknown',
    public_base_url: configuredBaseUrl(request, env),
    summary: {
      payments_total: payments?.total ?? 0,
      payments_paid: payments?.paid ?? 0,
      payments_pending: payments?.pending ?? 0,
      paid_amount_idr: payments?.paid_amount ?? 0,
      deliveries_total: deliveries?.total ?? 0,
      deliveries_pending: deliveries?.pending ?? 0,
      deliveries_dead: deliveries?.dead ?? 0,
    },
    trakteer: provider ? {
      configured: Boolean(provider.is_active),
      checkout_ready: Boolean(provider.is_active && provider.creator_user_id),
      creator_user_id: provider.creator_user_id,
      display_name: provider.display_name,
      updated_at: provider.updated_at,
    } : { configured: false, checkout_ready: false },
    recent_deliveries: recent.results ?? [],
    payment_transition_policy: 'PAID hanya setelah event Trakteer terautentikasi, idempotensi transaction_id, dan kecocokan referensi, nominal, serta currency; relay keluar memakai HMAC per aplikasi.'
  });
}

export async function listApplications(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const rows = await env['bin-pay'].prepare(
    `SELECT a.id, a.slug, a.prefix, a.name, a.description, a.website_url, a.webhook_url, a.status, a.created_at, a.updated_at,
            a.webhook_secret_ciphertext, a.webhook_secret_pending_ciphertext,
            a.webhook_secret_pending_created_at, a.webhook_secret_pending_last_tested_at,
            a.webhook_secret_pending_verified_at, a.webhook_secret_pending_last_test_http_status,
            a.webhook_secret_pending_last_test_latency_ms, a.webhook_secret_pending_last_test_error,
            a.trakteer_settings_enabled, a.trakteer_is_anonym, a.trakteer_is_private, a.trakteer_is_showing_email,
            a.trakteer_support_message_enabled, a.trakteer_support_message_template,
            a.trakteer_random_name_enabled, a.trakteer_random_message_enabled,
            a.webhook_verification_status, a.webhook_last_tested_at, a.webhook_verified_at,
            a.webhook_last_test_http_status, a.webhook_last_test_latency_ms, a.webhook_last_test_error,
            (SELECT COUNT(*) FROM application_credentials c WHERE c.app_id = a.id AND c.revoked_at IS NULL) AS active_credentials,
            (SELECT COUNT(*) FROM application_credentials c WHERE c.app_id = a.id AND c.revoked_at IS NULL AND c.rotation_pending = 1) AS api_key_rotation_pending,
            (SELECT COUNT(*) FROM orders o WHERE o.app_id = a.id) AS order_count,
            (SELECT COUNT(*) FROM payments p WHERE p.app_id = a.id) AS payment_count,
            (SELECT COUNT(*) FROM webhook_deliveries d WHERE d.app_id = a.id) AS delivery_count,
            s.id AS sandbox_application_id, s.webhook_url AS sandbox_webhook_url,
            s.webhook_verification_status AS sandbox_webhook_verification_status,
            s.webhook_last_tested_at AS sandbox_webhook_last_tested_at,
            s.webhook_verified_at AS sandbox_webhook_verified_at,
            s.webhook_last_test_http_status AS sandbox_webhook_last_test_http_status,
            s.webhook_last_test_latency_ms AS sandbox_webhook_last_test_latency_ms,
            s.webhook_last_test_error AS sandbox_webhook_last_test_error,
            (SELECT COUNT(*) FROM application_credentials sc WHERE sc.app_id = s.id AND sc.revoked_at IS NULL) AS sandbox_active_credentials,
            (SELECT COUNT(*) FROM orders so WHERE so.app_id = s.id) AS sandbox_order_count,
            (SELECT COUNT(*) FROM payments sp WHERE sp.app_id = s.id) AS sandbox_payment_count,
            (SELECT COUNT(*) FROM webhook_deliveries sd WHERE sd.app_id = s.id) AS sandbox_delivery_count
     FROM applications a
     LEFT JOIN applications s ON s.parent_application_id = a.id AND s.environment = 'sandbox'
     WHERE a.environment = 'live'
     ORDER BY a.created_at DESC LIMIT ?`,
  ).bind(queryLimit(request)).all<Record<string, unknown>>();
  const applications = await Promise.all((rows.results ?? []).map(async (row) => {
    const application = { ...row };
    const fingerprint = await webhookSecretFingerprint(application.webhook_secret_ciphertext, env);
    const pendingFingerprint = await webhookSecretFingerprint(application.webhook_secret_pending_ciphertext, env);
    const pending = Boolean(application.webhook_secret_pending_ciphertext);
    delete application.webhook_secret_ciphertext;
    delete application.webhook_secret_pending_ciphertext;
    const trakteerSettings = {
      trakteer_settings_enabled: databaseBoolean(application.trakteer_settings_enabled, false),
      trakteer_is_anonym: databaseBoolean(application.trakteer_is_anonym, true),
      trakteer_is_private: databaseBoolean(application.trakteer_is_private, true),
      trakteer_is_showing_email: databaseBoolean(application.trakteer_is_showing_email, false),
      trakteer_support_message_enabled: databaseBoolean(application.trakteer_support_message_enabled, false),
      trakteer_support_message_template: typeof application.trakteer_support_message_template === 'string'
        ? application.trakteer_support_message_template
        : '',
      trakteer_random_name_enabled: databaseBoolean(application.trakteer_random_name_enabled, false),
      trakteer_random_message_enabled: databaseBoolean(application.trakteer_random_message_enabled, false),
    };
    return {
      ...application,
      ...trakteerSettings,
      sandbox_enabled: Boolean(application.sandbox_application_id),
      sandbox_application_id: application.sandbox_application_id ?? null,
      sandbox_webhook_url: application.sandbox_webhook_url ?? null,
      sandbox_webhook_verification_status: application.sandbox_webhook_verification_status ?? 'UNVERIFIED',
      sandbox_webhook_last_tested_at: application.sandbox_webhook_last_tested_at ?? null,
      sandbox_webhook_verified_at: application.sandbox_webhook_verified_at ?? null,
      sandbox_webhook_last_test_http_status: application.sandbox_webhook_last_test_http_status ?? null,
      sandbox_webhook_last_test_latency_ms: application.sandbox_webhook_last_test_latency_ms ?? null,
      sandbox_webhook_last_test_error: application.sandbox_webhook_last_test_error ?? null,
      sandbox_active_credentials: Number(application.sandbox_active_credentials ?? 0),
      sandbox_order_count: Number(application.sandbox_order_count ?? 0),
      sandbox_payment_count: Number(application.sandbox_payment_count ?? 0),
      sandbox_delivery_count: Number(application.sandbox_delivery_count ?? 0),
      webhook_secret_fingerprint: fingerprint,
      webhook_secret_pending_fingerprint: pendingFingerprint,
      webhook_secret_rotation_pending: pending,
      api_key_rotation_pending: Number(application.api_key_rotation_pending ?? 0) > 0,
    };
  }));
  return jsonResponse({ applications });
}

export async function listAdminPayments(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const params = new URL(request.url).searchParams;
  const status = params.get('status')?.trim().toUpperCase();
  const allowedStatuses = ['PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'FAILED'];
  if (status && !allowedStatuses.includes(status)) {
    throw new HttpError(400, 'invalid_payment_status', 'Filter status payment tidak valid.');
  }
  const appId = params.get('app_id')?.trim() || null;
  if (appId && appId.length > 180) throw new HttpError(400, 'invalid_app_id', 'ID aplikasi filter terlalu panjang.');
  const filters: string[] = ["a.environment = 'live'"];
  const bindings: string[] = [];
  if (status) {
    filters.push('p.status = ?');
    bindings.push(status);
  }
  if (appId) {
    filters.push('p.app_id = ?');
    bindings.push(appId);
  }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const rows = await env['bin-pay'].prepare(
    `SELECT p.id, p.app_id, a.name AS app_name, a.slug AS app_slug,
            o.external_reference, p.reference_code, p.amount, p.requested_amount, p.currency, p.status,
            p.provider_reference, p.expires_at, p.created_at, p.updated_at, p.paid_at
     FROM payments p
     JOIN applications a ON a.id = p.app_id
     JOIN orders o ON o.id = p.order_id
     ${where}
     ORDER BY p.created_at DESC LIMIT ?`,
  ).bind(...bindings, queryLimit(request, 100)).all<Record<string, unknown>>();
  return jsonResponse({ payments: rows.results ?? [] });
}

export async function createApplication(request: Request, env: Env, requestId: string): Promise<Response> {
  const actor = await admin(request, env);
  if (!env.CREDENTIALS_ENCRYPTION_KEY) throw new HttpError(503, 'encryption_not_configured', 'CREDENTIALS_ENCRYPTION_KEY belum dikonfigurasi.');
  const { value } = await readJson(request);
  const body = asRecord(value);
  const name = requiredString(body.name, 'name', 120);
  const description = optionalString(body.description, 'description', 255);
  const slug = normalizeSlug(typeof body.slug === 'string' && body.slug.trim() ? body.slug : name);
  const prefix = validateApplicationPrefix(body.prefix);
  const websiteUrl = validateApplicationWebsiteUrl(body.website_url);
  const webhookUrl = validateWebhookUrl(body.webhook_url);
  if (!webhookUrl) throw new HttpError(400, 'webhook_url_required', 'Setiap aplikasi aktif memerlukan URL webhook HTTPS publik untuk menerima relay PAID.');
  const duplicate = await env['bin-pay'].prepare('SELECT id FROM applications WHERE slug = ? LIMIT 1')
    .bind(slug).first<{ id: string }>();
  if (duplicate) throw new HttpError(409, 'slug_conflict', 'Slug aplikasi sudah digunakan.');
  const duplicatePrefix = await env['bin-pay'].prepare('SELECT id FROM applications WHERE prefix = ? COLLATE NOCASE LIMIT 1')
    .bind(prefix).first<{ id: string }>();
  if (duplicatePrefix) throw new HttpError(409, 'prefix_conflict', 'Prefix aplikasi sudah digunakan.');

  const appId = randomId('app');
  const credentialId = randomId('cred');
  const apiKey = `cgs_live_${randomToken(32)}`;
  const webhookSecret = `cgs_whsec_${randomToken(32)}`;
  const webhookSecretFingerprint = await computeWebhookSecretFingerprint(webhookSecret);
  const now = new Date().toISOString();
  const webhookSecretCiphertext = await encryptSecret(webhookSecret, env.CREDENTIALS_ENCRYPTION_KEY);
  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `INSERT INTO applications (id, slug, prefix, name, description, website_url, webhook_url, webhook_secret_ciphertext, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
    ).bind(appId, slug, prefix, name, description, websiteUrl, webhookUrl, webhookSecretCiphertext, now, now),
    env['bin-pay'].prepare(
      `INSERT INTO application_credentials (id, app_id, key_prefix, secret_hash, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).bind(credentialId, appId, apiKey.slice(0, 16), await sha256Hex(apiKey), now),
  ]);
  await writeAudit(env, {
    actor,
    action: 'application.created',
    targetType: 'application',
    targetId: appId,
    metadata: { slug, prefix, website_url_configured: Boolean(websiteUrl), webhook_configured: Boolean(webhookUrl) },
    requestId,
  });
  return jsonResponse({
    application: {
      id: appId, slug, prefix, name, description, website_url: websiteUrl, webhook_url: webhookUrl, status: 'ACTIVE',
      trakteer_settings_enabled: false,
      trakteer_is_anonym: true,
      trakteer_is_private: true,
      trakteer_is_showing_email: false,
      trakteer_support_message_enabled: false,
      trakteer_support_message_template: '',
      trakteer_random_name_enabled: false,
      trakteer_random_message_enabled: false,
      sandbox_enabled: false,
      sandbox_application_id: null,
      sandbox_webhook_url: null,
      sandbox_webhook_verification_status: 'UNVERIFIED',
      sandbox_webhook_last_tested_at: null,
      sandbox_webhook_verified_at: null,
      sandbox_webhook_last_test_http_status: null,
      sandbox_webhook_last_test_latency_ms: null,
      sandbox_webhook_last_test_error: null,
      sandbox_active_credentials: 0,
      sandbox_order_count: 0,
      sandbox_payment_count: 0,
      sandbox_delivery_count: 0,
      webhook_secret_fingerprint: webhookSecretFingerprint,
      webhook_secret_pending_fingerprint: null,
      webhook_secret_rotation_pending: false,
      webhook_secret_pending_created_at: null,
      webhook_secret_pending_last_tested_at: null,
      webhook_secret_pending_verified_at: null,
      webhook_secret_pending_last_test_http_status: null,
      webhook_secret_pending_last_test_latency_ms: null,
      webhook_secret_pending_last_test_error: null,
      api_key_rotation_pending: false,
      webhook_verification_status: 'UNVERIFIED', webhook_last_tested_at: null, webhook_verified_at: null,
      webhook_last_test_http_status: null, webhook_last_test_latency_ms: null, webhook_last_test_error: null,
    },
    credentials: {
      api_key: apiKey,
      webhook_secret: webhookSecret,
      note: 'Secret hanya ditampilkan sekali. Simpan di secret manager backend aplikasi, jangan di browser atau repository.',
    },
  }, 201);
}

export async function issueSandboxCredentials(request: Request, env: Env, appId: string, requestId: string): Promise<Response> {
  const actor = await admin(request, env);
  if (!env.CREDENTIALS_ENCRYPTION_KEY) {
    throw new HttpError(503, 'encryption_not_configured', 'CREDENTIALS_ENCRYPTION_KEY belum dikonfigurasi; kredensial sandbox tidak dapat disimpan dengan aman.');
  }
  const parent = await env['bin-pay'].prepare(
    `SELECT id, slug, name FROM applications WHERE id = ? AND environment = 'live' LIMIT 1`,
  ).bind(appId).first<{ id: string; slug: string; name: string }>();
  if (!parent) throw new HttpError(404, 'application_not_found', 'Aplikasi live tidak ditemukan.');

  const sandbox = await env['bin-pay'].prepare(
    `SELECT id, prefix, webhook_url FROM applications
     WHERE parent_application_id = ? AND environment = 'sandbox' LIMIT 1`,
  ).bind(appId).first<{ id: string; prefix: string; webhook_url: string | null }>();
  const sandboxApplicationId = sandbox?.id ?? randomId('app_sandbox');
  const credentialId = randomId('cred');
  const apiKey = `cgs_test_${randomToken(32)}`;
  const webhookSecret = `cgs_test_whsec_${randomToken(32)}`;
  const encryptedWebhookSecret = await encryptSecret(webhookSecret, env.CREDENTIALS_ENCRYPTION_KEY);
  const now = new Date().toISOString();
  let prefix = sandbox?.prefix ?? '';

  if (!sandbox) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      prefix = `T${crypto.randomUUID().replace(/-/g, '').slice(0, 4).toUpperCase()}`;
      const duplicate = await env['bin-pay'].prepare(
        'SELECT id FROM applications WHERE prefix = ? COLLATE NOCASE LIMIT 1',
      ).bind(prefix).first<{ id: string }>();
      if (!duplicate) break;
      prefix = '';
    }
    if (!prefix) throw new HttpError(503, 'sandbox_prefix_unavailable', 'Prefix sandbox belum dapat dibuat. Coba lagi.');
  }

  const applicationName = `${parent.name.slice(0, 108)} (Sandbox)`;
  const slug = `sandbox-${crypto.randomUUID().replace(/-/g, '').slice(0, 12).toLowerCase()}`;
  const statements = sandbox ? [
    env['bin-pay'].prepare(
      `UPDATE application_credentials SET revoked_at = ?
       WHERE app_id = ? AND revoked_at IS NULL`,
    ).bind(now, sandboxApplicationId),
    env['bin-pay'].prepare(
      `UPDATE applications
       SET webhook_secret_ciphertext = ?, status = 'ACTIVE',
           webhook_secret_pending_ciphertext = NULL, webhook_secret_pending_created_at = NULL,
           webhook_secret_pending_last_tested_at = NULL, webhook_secret_pending_verified_at = NULL,
           webhook_secret_pending_last_test_http_status = NULL,
           webhook_secret_pending_last_test_latency_ms = NULL, webhook_secret_pending_last_test_error = NULL,
           webhook_verification_status = 'UNVERIFIED', webhook_last_tested_at = NULL,
           webhook_verified_at = NULL, webhook_last_test_http_status = NULL,
           webhook_last_test_latency_ms = NULL, webhook_last_test_error = NULL, updated_at = ?
       WHERE id = ? AND environment = 'sandbox' AND parent_application_id = ?`,
    ).bind(encryptedWebhookSecret, now, sandboxApplicationId, appId),
    env['bin-pay'].prepare(
      `INSERT INTO application_credentials (id, app_id, key_prefix, secret_hash, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).bind(credentialId, sandboxApplicationId, apiKey.slice(0, 16), await sha256Hex(apiKey), now),
  ] : [
    env['bin-pay'].prepare(
      `INSERT INTO applications (
         id, slug, prefix, name, description, website_url, webhook_url, webhook_secret_ciphertext,
         status, created_at, updated_at, environment, parent_application_id
       ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, 'ACTIVE', ?, ?, 'sandbox', ?)`,
    ).bind(sandboxApplicationId, slug, prefix, applicationName,
      `Environment uji terpisah untuk ${parent.name}. Pembayaran tidak menggunakan uang sungguhan.`,
      encryptedWebhookSecret, now, now, appId),
    env['bin-pay'].prepare(
      `INSERT INTO application_credentials (id, app_id, key_prefix, secret_hash, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).bind(credentialId, sandboxApplicationId, apiKey.slice(0, 16), await sha256Hex(apiKey), now),
  ];
  await env['bin-pay'].batch(statements);

  await writeAudit(env, {
    actor,
    action: sandbox ? 'application.sandbox.credentials_reissued' : 'application.sandbox.created',
    targetType: 'application',
    targetId: appId,
    metadata: { sandbox_application_id: sandboxApplicationId, prefix, webhook_configured: Boolean(sandbox?.webhook_url) },
    requestId,
  });

  return jsonResponse({
    application_id: appId,
    sandbox_application: {
      id: sandboxApplicationId,
      name: applicationName,
      prefix,
      status: 'ACTIVE',
      webhook_url: sandbox?.webhook_url ?? null,
      webhook_verification_status: 'UNVERIFIED',
      active_credentials: 1,
    },
    credentials: {
      api_key: apiKey,
      webhook_secret: webhookSecret,
      note: 'Kredensial sandbox hanya ditampilkan sekali. Simpan di secret manager backend pengembangan; jangan gunakan untuk transaksi live.',
    },
    installation: {
      api_key_environment_variable: 'CGS_TEST_APP_API_KEY',
      webhook_secret_environment_variable: 'CGS_TEST_WH_SECRET',
      base_url: publicBaseUrlFor(request, env),
      request_header: 'Authorization: Bearer <CGS_TEST_APP_API_KEY>',
    },
  }, 201);
}

export async function updateSandboxApplication(request: Request, env: Env, appId: string, requestId: string): Promise<Response> {
  const actor = await admin(request, env);
  const parent = await env['bin-pay'].prepare(
    'SELECT id FROM applications WHERE id = ? AND environment = \'live\' LIMIT 1',
  ).bind(appId).first<{ id: string }>();
  if (!parent) throw new HttpError(404, 'application_not_found', 'Aplikasi live tidak ditemukan.');
  const sandbox = await env['bin-pay'].prepare(
    `SELECT id, webhook_url, webhook_verification_status, webhook_last_tested_at,
            webhook_verified_at, webhook_last_test_http_status, webhook_last_test_latency_ms,
            webhook_last_test_error
     FROM applications WHERE parent_application_id = ? AND environment = 'sandbox' LIMIT 1`,
  ).bind(appId).first<{
    id: string;
    webhook_url: string | null;
    webhook_verification_status: string;
    webhook_last_tested_at: string | null;
    webhook_verified_at: string | null;
    webhook_last_test_http_status: number | null;
    webhook_last_test_latency_ms: number | null;
    webhook_last_test_error: string | null;
  }>();
  if (!sandbox) throw new HttpError(404, 'sandbox_not_configured', 'Aktifkan mode uji dan buat kredensial sandbox terlebih dahulu.');

  const { value } = await readJson(request);
  const body = asRecord(value);
  const webhookUrl = body.webhook_url === undefined ? sandbox.webhook_url : validateWebhookUrl(body.webhook_url);
  const changed = webhookUrl !== sandbox.webhook_url;
  const now = new Date().toISOString();
  const verification = changed
    ? { status: 'UNVERIFIED', testedAt: null, verifiedAt: null, httpStatus: null, latencyMs: null, error: null }
    : {
      status: sandbox.webhook_verification_status,
      testedAt: sandbox.webhook_last_tested_at,
      verifiedAt: sandbox.webhook_verified_at,
      httpStatus: sandbox.webhook_last_test_http_status,
      latencyMs: sandbox.webhook_last_test_latency_ms,
      error: sandbox.webhook_last_test_error,
    };
  await env['bin-pay'].prepare(
    `UPDATE applications
     SET webhook_url = ?, webhook_verification_status = ?, webhook_last_tested_at = ?,
         webhook_verified_at = ?, webhook_last_test_http_status = ?,
         webhook_last_test_latency_ms = ?, webhook_last_test_error = ?, updated_at = ?
     WHERE id = ? AND environment = 'sandbox' AND parent_application_id = ?`,
  ).bind(webhookUrl, verification.status, verification.testedAt, verification.verifiedAt,
    verification.httpStatus, verification.latencyMs, verification.error, now, sandbox.id, appId).run();
  await writeAudit(env, {
    actor,
    action: changed ? 'application.sandbox.webhook_updated' : 'application.sandbox.webhook_saved',
    targetType: 'application',
    targetId: appId,
    metadata: { sandbox_application_id: sandbox.id, webhook_configured: Boolean(webhookUrl) },
    requestId,
  });
  return jsonResponse({
    application_id: appId,
    sandbox_application: {
      id: sandbox.id,
      webhook_url: webhookUrl,
      webhook_verification_status: verification.status,
      webhook_last_tested_at: verification.testedAt,
      webhook_verified_at: verification.verifiedAt,
      webhook_last_test_http_status: verification.httpStatus,
      webhook_last_test_latency_ms: verification.latencyMs,
      webhook_last_test_error: verification.error,
    },
  });
}

export async function updateApplication(request: Request, env: Env, appId: string, requestId: string): Promise<Response> {
  const actor = await admin(request, env);
  const existing = await env['bin-pay'].prepare(
    `SELECT id, prefix, name, description, website_url, webhook_url, status,
            trakteer_settings_enabled, trakteer_is_anonym, trakteer_is_private, trakteer_is_showing_email,
            trakteer_support_message_enabled, trakteer_support_message_template,
            trakteer_random_name_enabled, trakteer_random_message_enabled,
            webhook_verification_status, webhook_last_tested_at, webhook_verified_at,
            webhook_last_test_http_status, webhook_last_test_latency_ms, webhook_last_test_error
     FROM applications WHERE id = ? AND environment = 'live' LIMIT 1`,
  ).bind(appId).first<{
    id: string;
    prefix: string | null;
    name: string;
    description: string | null;
    website_url: string | null;
    webhook_url: string | null;
    status: string;
    trakteer_settings_enabled?: number | null;
    trakteer_is_anonym?: number | null;
    trakteer_is_private?: number | null;
    trakteer_is_showing_email?: number | null;
    trakteer_support_message_enabled?: number | null;
    trakteer_support_message_template?: string | null;
    trakteer_random_name_enabled?: number | null;
    trakteer_random_message_enabled?: number | null;
    webhook_verification_status: string;
    webhook_last_tested_at: string | null;
    webhook_verified_at: string | null;
    webhook_last_test_http_status: number | null;
    webhook_last_test_latency_ms: number | null;
    webhook_last_test_error: string | null;
  }>();
  if (!existing) throw new HttpError(404, 'application_not_found', 'Aplikasi tidak ditemukan.');
  const { value } = await readJson(request);
  const body = asRecord(value);
  const name = body.name === undefined ? existing.name : requiredString(body.name, 'name', 120);
  const description = body.description === undefined ? existing.description : optionalString(body.description, 'description', 255);
  const statusValue = body.status === undefined ? existing.status : String(body.status).toUpperCase();
  if (!['ACTIVE', 'SUSPENDED'].includes(statusValue)) throw new HttpError(400, 'invalid_status', 'status harus ACTIVE atau SUSPENDED.');
  const prefix = body.prefix === undefined ? existing.prefix : validateApplicationPrefix(body.prefix);
  if (statusValue === 'ACTIVE' && !prefix) {
    throw new HttpError(400, 'prefix_required', 'Aplikasi aktif memerlukan prefix korelasi 2–5 karakter.');
  }
  if (prefix && prefix !== existing.prefix) {
    const duplicatePrefix = await env['bin-pay'].prepare('SELECT id FROM applications WHERE prefix = ? COLLATE NOCASE AND id != ? LIMIT 1')
      .bind(prefix, appId).first<{ id: string }>();
    if (duplicatePrefix) throw new HttpError(409, 'prefix_conflict', 'Prefix aplikasi sudah digunakan.');
  }
  const websiteUrl = body.website_url === undefined ? existing.website_url : validateApplicationWebsiteUrl(body.website_url);
  const webhookUrl = body.webhook_url === undefined ? existing.webhook_url : validateWebhookUrl(body.webhook_url);
  if (statusValue === 'ACTIVE' && !webhookUrl) {
    throw new HttpError(400, 'webhook_url_required', 'Aplikasi aktif memerlukan URL webhook HTTPS publik untuk menerima relay PAID.');
  }
  const trakteerSettingsEnabled = optionalBoolean(
    body.trakteer_settings_enabled,
    'trakteer_settings_enabled',
    databaseBoolean(existing.trakteer_settings_enabled, false),
  );
  const trakteerIsAnonym = optionalBoolean(
    body.trakteer_is_anonym,
    'trakteer_is_anonym',
    databaseBoolean(existing.trakteer_is_anonym, true),
  );
  const trakteerIsPrivate = optionalBoolean(
    body.trakteer_is_private,
    'trakteer_is_private',
    databaseBoolean(existing.trakteer_is_private, true),
  );
  const trakteerIsShowingEmail = optionalBoolean(
    body.trakteer_is_showing_email,
    'trakteer_is_showing_email',
    databaseBoolean(existing.trakteer_is_showing_email, false),
  );
  const trakteerSupportMessageEnabled = optionalBoolean(
    body.trakteer_support_message_enabled,
    'trakteer_support_message_enabled',
    databaseBoolean(existing.trakteer_support_message_enabled, false),
  );
  const trakteerSupportMessageTemplate = optionalTrakteerMessageTemplate(
    body.trakteer_support_message_template,
    typeof existing.trakteer_support_message_template === 'string' ? existing.trakteer_support_message_template : '',
  );
  const trakteerRandomNameEnabled = optionalBoolean(
    body.trakteer_random_name_enabled,
    'trakteer_random_name_enabled',
    databaseBoolean(existing.trakteer_random_name_enabled, false),
  );
  const trakteerRandomMessageEnabled = optionalBoolean(
    body.trakteer_random_message_enabled,
    'trakteer_random_message_enabled',
    databaseBoolean(existing.trakteer_random_message_enabled, false),
  );
  const now = new Date().toISOString();
  const webhookUrlChanged = webhookUrl !== existing.webhook_url;
  const verificationStatus = webhookUrlChanged ? 'UNVERIFIED' : existing.webhook_verification_status;
  const verificationTest = webhookUrlChanged
    ? { testedAt: null, verifiedAt: null, httpStatus: null, latencyMs: null, error: null }
    : {
      testedAt: existing.webhook_last_tested_at,
      verifiedAt: existing.webhook_verified_at,
      httpStatus: existing.webhook_last_test_http_status,
      latencyMs: existing.webhook_last_test_latency_ms,
      error: existing.webhook_last_test_error,
    };
  await env['bin-pay'].prepare(
    `UPDATE applications
     SET prefix = ?, name = ?, description = ?, website_url = ?, webhook_url = ?, status = ?,
         webhook_verification_status = ?, webhook_last_tested_at = ?, webhook_verified_at = ?,
         webhook_last_test_http_status = ?, webhook_last_test_latency_ms = ?, webhook_last_test_error = ?,
         trakteer_settings_enabled = ?, trakteer_is_anonym = ?, trakteer_is_private = ?,
         trakteer_is_showing_email = ?, trakteer_support_message_enabled = ?,
         trakteer_support_message_template = ?, trakteer_random_name_enabled = ?, trakteer_random_message_enabled = ?,
         updated_at = ?
     WHERE id = ?`,
  ).bind(prefix, name, description, websiteUrl, webhookUrl, statusValue, verificationStatus,
    verificationTest.testedAt, verificationTest.verifiedAt, verificationTest.httpStatus,
    verificationTest.latencyMs, verificationTest.error,
    trakteerSettingsEnabled ? 1 : 0,
    trakteerIsAnonym ? 1 : 0,
    trakteerIsPrivate ? 1 : 0,
    trakteerIsShowingEmail ? 1 : 0,
    trakteerSupportMessageEnabled ? 1 : 0,
    trakteerSupportMessageTemplate,
    trakteerRandomNameEnabled ? 1 : 0,
    trakteerRandomMessageEnabled ? 1 : 0,
    now, appId).run();
  await writeAudit(env, {
    actor,
    action: 'application.updated',
    targetType: 'application',
    targetId: appId,
    metadata: {
      prefix,
      status: statusValue,
      website_url_changed: websiteUrl !== existing.website_url,
      webhook_configured: Boolean(webhookUrl),
      webhook_url_changed: webhookUrlChanged,
      webhook_verification_status: verificationStatus,
      trakteer_settings_enabled: trakteerSettingsEnabled,
      trakteer_is_anonym: trakteerIsAnonym,
      trakteer_is_private: trakteerIsPrivate,
      trakteer_is_showing_email: trakteerIsShowingEmail,
      trakteer_support_message_enabled: trakteerSupportMessageEnabled,
      trakteer_support_message_template_changed: trakteerSupportMessageTemplate !== (existing.trakteer_support_message_template ?? ''),
      trakteer_random_name_enabled: trakteerRandomNameEnabled,
      trakteer_random_message_enabled: trakteerRandomMessageEnabled,
    },
    requestId,
  });
  return jsonResponse({ application: {
    id: appId, prefix, name, description, website_url: websiteUrl, webhook_url: webhookUrl, status: statusValue,
    trakteer_settings_enabled: trakteerSettingsEnabled,
    trakteer_is_anonym: trakteerIsAnonym,
    trakteer_is_private: trakteerIsPrivate,
    trakteer_is_showing_email: trakteerIsShowingEmail,
    trakteer_support_message_enabled: trakteerSupportMessageEnabled,
    trakteer_support_message_template: trakteerSupportMessageTemplate,
    trakteer_random_name_enabled: trakteerRandomNameEnabled,
    trakteer_random_message_enabled: trakteerRandomMessageEnabled,
    webhook_verification_status: verificationStatus,
    webhook_last_tested_at: verificationTest.testedAt,
    webhook_verified_at: verificationTest.verifiedAt,
    webhook_last_test_http_status: verificationTest.httpStatus,
    webhook_last_test_latency_ms: verificationTest.latencyMs,
    webhook_last_test_error: verificationTest.error,
  } });
}

export async function deleteApplication(request: Request, env: Env, appId: string, requestId: string): Promise<Response> {
  const actor = await admin(request, env);
  const existing = await env['bin-pay'].prepare(
    "SELECT id, slug, prefix, name, status FROM applications WHERE id = ? AND environment = 'live' LIMIT 1",
  ).bind(appId).first<{ id: string; slug: string; prefix: string | null; name: string; status: string }>();
  if (!existing) throw new HttpError(404, 'application_not_found', 'Aplikasi tidak ditemukan.');
  if (existing.status !== 'SUSPENDED') {
    throw new HttpError(409, 'application_must_be_suspended', 'Tangguhkan aplikasi sebelum menghapusnya.');
  }

  const usage = await env['bin-pay'].prepare(
    `SELECT (SELECT COUNT(*) FROM orders WHERE app_id = ? OR app_id IN (SELECT id FROM applications WHERE parent_application_id = ?)) AS order_count,
            (SELECT COUNT(*) FROM payments WHERE app_id = ? OR app_id IN (SELECT id FROM applications WHERE parent_application_id = ?)) AS payment_count,
            (SELECT COUNT(*) FROM webhook_deliveries WHERE app_id = ? OR app_id IN (SELECT id FROM applications WHERE parent_application_id = ?)) AS delivery_count`,
  ).bind(appId, appId, appId, appId, appId, appId).first<{ order_count: number; payment_count: number; delivery_count: number }>();
  const orderCount = Number(usage?.order_count ?? 0);
  const paymentCount = Number(usage?.payment_count ?? 0);
  const deliveryCount = Number(usage?.delivery_count ?? 0);
  if (orderCount > 0 || paymentCount > 0 || deliveryCount > 0) {
    throw new HttpError(409, 'application_has_history', 'Aplikasi memiliki riwayat order, payment, atau relay. Data finansial dipertahankan; biarkan aplikasi berstatus SUSPENDED.');
  }

  const result = await env['bin-pay'].prepare(
    `DELETE FROM applications
     WHERE id = ? AND status = 'SUSPENDED' AND environment = 'live'
       AND NOT EXISTS (SELECT 1 FROM orders WHERE app_id = ? OR app_id IN (SELECT id FROM applications WHERE parent_application_id = ?))
       AND NOT EXISTS (SELECT 1 FROM payments WHERE app_id = ? OR app_id IN (SELECT id FROM applications WHERE parent_application_id = ?))
       AND NOT EXISTS (SELECT 1 FROM webhook_deliveries WHERE app_id = ? OR app_id IN (SELECT id FROM applications WHERE parent_application_id = ?))`,
  ).bind(appId, appId, appId, appId, appId, appId, appId).run();
  if ((result.meta?.changes ?? 0) !== 1) {
    const stillExists = await env['bin-pay'].prepare('SELECT id FROM applications WHERE id = ? LIMIT 1')
      .bind(appId).first<{ id: string }>();
    if (!stillExists) throw new HttpError(404, 'application_not_found', 'Aplikasi sudah tidak ditemukan.');
    throw new HttpError(409, 'application_delete_conflict', 'Aplikasi berubah atau mulai digunakan saat penghapusan. Muat ulang halaman dan coba lagi.');
  }

  await writeAudit(env, {
    actor,
    action: 'application.deleted',
    targetType: 'application',
    targetId: appId,
    metadata: { slug: existing.slug, prefix: existing.prefix, name: existing.name, order_count: orderCount, payment_count: paymentCount, delivery_count: deliveryCount },
    requestId,
  });
  return jsonResponse({ deleted: true, application: { id: appId, slug: existing.slug, name: existing.name } });
}

export async function getTrakteerConnector(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const row = await env['bin-pay'].prepare(
    `SELECT id, display_name, creator_user_id, secret_ciphertext, is_active, created_at, updated_at FROM provider_accounts
     WHERE provider = 'trakteer' AND account_key = 'primary' LIMIT 1`,
  ).first<{ id: string; display_name: string; creator_user_id: string | null; secret_ciphertext: string; is_active: number; created_at: string; updated_at: string }>();
  let secrets: TrakteerConnectorSecrets | null = null;
  if (row && env.CREDENTIALS_ENCRYPTION_KEY) {
    try {
      secrets = await decryptTrakteerConnectorSecrets(row.secret_ciphertext, env.CREDENTIALS_ENCRYPTION_KEY);
    } catch {
      secrets = null;
    }
  }
  const nativeTokenConfigured = Boolean(env.TRAKTEER_WEBHOOK_TOKEN || (row?.is_active && secrets?.nativeWebhookToken));
  const nativeTokenSource = env.TRAKTEER_WEBHOOK_TOKEN
    ? 'worker_secret'
    : row?.is_active && secrets?.nativeWebhookToken ? 'encrypted_connector' : 'unconfigured';
  return jsonResponse({
    connector: row ? {
      id: row.id,
      display_name: row.display_name,
      creator_user_id: row.creator_user_id,
      is_active: row.is_active,
      created_at: row.created_at,
      updated_at: row.updated_at,
      configured: Boolean(row.is_active),
      checkout_ready: Boolean(row.is_active && row.creator_user_id),
      hmac_secret_configured: Boolean(row.is_active && secrets?.hmacSecret),
      native_webhook_token_configured: nativeTokenConfigured,
      native_token_source: nativeTokenSource,
      endpoint: '/api/v1/webhooks/trakteer',
    } : {
      configured: false,
      checkout_ready: false,
      hmac_secret_configured: false,
      native_webhook_token_configured: Boolean(env.TRAKTEER_WEBHOOK_TOKEN),
      native_token_source: env.TRAKTEER_WEBHOOK_TOKEN ? 'worker_secret' : 'unconfigured',
      provider: 'trakteer',
      endpoint: '/api/v1/webhooks/trakteer',
    },
  });
}

export async function configureTrakteerConnector(request: Request, env: Env, requestId: string): Promise<Response> {
  const actor = await admin(request, env);
  if (!env.CREDENTIALS_ENCRYPTION_KEY) throw new HttpError(503, 'encryption_not_configured', 'CREDENTIALS_ENCRYPTION_KEY belum dikonfigurasi.');
  const { value } = await readJson(request);
  const body = asRecord(value);
  const displayName = body.display_name === undefined ? 'Trakteer Primary' : requiredString(body.display_name, 'display_name', 100);
  if (body.adapter_hmac_secret !== undefined && body.webhook_secret !== undefined && body.adapter_hmac_secret !== body.webhook_secret) {
    throw new HttpError(400, 'adapter_secret_conflict', 'Gunakan satu nilai untuk adapter_hmac_secret.');
  }
  const submittedHmacSecret = optionalCredential(body.adapter_hmac_secret ?? body.webhook_secret, 'adapter_hmac_secret', 256);
  const submittedNativeToken = optionalCredential(body.native_webhook_token, 'native_webhook_token', 256);

  const current = await env['bin-pay'].prepare(
    `SELECT creator_user_id, secret_ciphertext FROM provider_accounts WHERE provider = 'trakteer' AND account_key = 'primary' LIMIT 1`,
  ).first<{ creator_user_id: string | null; secret_ciphertext: string }>();
  const existingSecrets = current
    ? await decryptTrakteerConnectorSecrets(current.secret_ciphertext, env.CREDENTIALS_ENCRYPTION_KEY)
    : null;
  const hmacSecret = submittedHmacSecret ?? existingSecrets?.hmacSecret ?? null;
  if (submittedHmacSecret && submittedHmacSecret.length < 31) {
    throw new HttpError(400, 'weak_provider_secret', 'Secret HMAC adapter harus memiliki minimal 31 karakter.');
  }
  const nativeWebhookToken = submittedNativeToken ?? existingSecrets?.nativeWebhookToken ?? env.TRAKTEER_WEBHOOK_TOKEN ?? null;
  if (!nativeWebhookToken || !nativeWebhookToken.trim() || nativeWebhookToken.length > 256) {
    throw new HttpError(400, 'native_webhook_token_required', 'Token Trakteer X-Webhook-Token wajib tersedia dari Worker secret atau token yang disimpan di connector.');
  }

  const creatorUserId = body.creator_user_id === undefined
    ? current?.creator_user_id ?? null
    : optionalString(body.creator_user_id, 'creator_user_id', 100);
  if (creatorUserId && !/^[A-Za-z0-9_-]{1,100}$/.test(creatorUserId)) {
    throw new HttpError(400, 'invalid_creator_user_id', 'creator_user_id harus berupa ID Trakteer, bukan URL atau slug halaman.');
  }

  const ciphertext = await encryptTrakteerConnectorSecrets(
    { hmacSecret, nativeWebhookToken },
    env.CREDENTIALS_ENCRYPTION_KEY,
  );
  const now = new Date().toISOString();
  const id = 'prov_trakteer_primary';
  await env['bin-pay'].prepare(
    `INSERT INTO provider_accounts (id, provider, account_key, display_name, creator_user_id, secret_ciphertext, is_active, created_at, updated_at)
     VALUES (?, 'trakteer', 'primary', ?, ?, ?, 1, ?, ?)
     ON CONFLICT(provider, account_key) DO UPDATE SET
       display_name = excluded.display_name,
       creator_user_id = excluded.creator_user_id,
       secret_ciphertext = excluded.secret_ciphertext,
       is_active = 1,
       updated_at = excluded.updated_at`,
  ).bind(id, displayName, creatorUserId, ciphertext, now, now).run();
  await writeAudit(env, {
    actor,
    action: 'provider.trakteer.configured',
    targetType: 'provider_account',
    targetId: id,
    metadata: {
      display_name: displayName,
      creator_user_id_configured: Boolean(creatorUserId),
      hmac_secret_updated: Boolean(submittedHmacSecret),
      native_webhook_token_updated: Boolean(submittedNativeToken),
    },
    requestId,
  });
  return jsonResponse({
    configured: true,
    checkout_ready: Boolean(creatorUserId),
    provider: 'trakteer',
    creator_user_id: creatorUserId,
    display_name: displayName,
    hmac_secret_configured: Boolean(hmacSecret),
    native_webhook_token_configured: true,
    native_token_source: env.TRAKTEER_WEBHOOK_TOKEN ? 'worker_secret' : 'encrypted_connector',
    endpoint: '/api/v1/webhooks/trakteer',
  });
}

export async function listWebhookDeliveries(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const url = new URL(request.url);
  const status = url.searchParams.get('status');
  if (status && !['PENDING', 'IN_FLIGHT', 'DELIVERED', 'DEAD'].includes(status)) {
    throw new HttpError(400, 'invalid_status', 'Filter status tidak valid.');
  }
  const appId = url.searchParams.get('app_id')?.trim() || null;
  if (appId && appId.length > 180) throw new HttpError(400, 'invalid_app_id', 'ID aplikasi filter terlalu panjang.');

  const filters: string[] = ["a.environment = 'live'"];
  const bindings: string[] = [];
  if (status) {
    filters.push('d.status = ?');
    bindings.push(status);
  }
  if (appId) {
    filters.push('d.app_id = ?');
    bindings.push(appId);
  }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const [rows, summary] = await Promise.all([
    env['bin-pay'].prepare(
      `SELECT d.id, d.app_id, a.name AS app_name, d.payment_id, d.target_url,
              CASE WHEN json_valid(d.payload_json) THEN json_extract(d.payload_json, '$.id') ELSE NULL END AS event_id,
              d.status, d.attempt_count, d.max_attempts, d.next_attempt_at,
              d.last_http_status, d.latency_ms, d.last_error,
              d.created_at, d.updated_at, d.delivered_at
       FROM webhook_deliveries d JOIN applications a ON a.id = d.app_id
       ${where}
       ORDER BY d.created_at DESC LIMIT ?`,
    ).bind(...bindings, queryLimit(request)).all<Record<string, unknown>>(),
    env['bin-pay'].prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN d.status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending,
              COALESCE(SUM(CASE WHEN d.status = 'IN_FLIGHT' THEN 1 ELSE 0 END), 0) AS in_flight,
              COALESCE(SUM(CASE WHEN d.status = 'DELIVERED' THEN 1 ELSE 0 END), 0) AS delivered,
              COALESCE(SUM(CASE WHEN d.status = 'DEAD' THEN 1 ELSE 0 END), 0) AS dead
       FROM webhook_deliveries d JOIN applications a ON a.id = d.app_id
       WHERE a.environment = 'live' AND (? IS NULL OR d.app_id = ?)`,
    ).bind(appId, appId).first<Record<string, number>>(),
  ]);
  return jsonResponse({
    deliveries: rows.results ?? [],
    summary: {
      total: Number(summary?.total ?? 0),
      pending: Number(summary?.pending ?? 0),
      in_flight: Number(summary?.in_flight ?? 0),
      delivered: Number(summary?.delivered ?? 0),
      dead: Number(summary?.dead ?? 0),
    },
  });
}

export async function listAuditLogs(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const rows = await env['bin-pay'].prepare(
    `SELECT l.id, l.actor_type, l.action, l.target_type, l.target_id, l.metadata_json,
            l.request_id, l.created_at, a.display_name AS actor_name
     FROM audit_logs l LEFT JOIN admin_users a ON a.id = l.actor_admin_id
     ORDER BY l.created_at DESC LIMIT ?`,
  ).bind(queryLimit(request)).all<Record<string, unknown>>();
  return jsonResponse({ audit_logs: rows.results ?? [] });
}

export async function getAdminSettings(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const provider = await env['bin-pay'].prepare(
    `SELECT is_active, creator_user_id, secret_ciphertext, updated_at FROM provider_accounts
     WHERE provider = 'trakteer' AND account_key = 'primary' LIMIT 1`,
  ).first<{ is_active: number; creator_user_id: string | null; secret_ciphertext: string; updated_at: string }>();
  let encryptedFallbackConfigured = false;
  if (provider?.is_active && env.CREDENTIALS_ENCRYPTION_KEY) {
    try {
      const secrets = await decryptTrakteerConnectorSecrets(provider.secret_ciphertext, env.CREDENTIALS_ENCRYPTION_KEY);
      encryptedFallbackConfigured = Boolean(secrets.nativeWebhookToken);
    } catch {
      encryptedFallbackConfigured = false;
    }
  }
  const workerTokenConfigured = Boolean(env.TRAKTEER_WEBHOOK_TOKEN);
  const webhookTokenConfigured = workerTokenConfigured || encryptedFallbackConfigured;
  return jsonResponse({
    environment: env.ENVIRONMENT || 'unknown',
    public_base_url: configuredBaseUrl(request, env),
    d1_binding: 'bin-pay',
    d1_ready: Boolean(env['bin-pay']),
    encryption_key_configured: Boolean(env.CREDENTIALS_ENCRYPTION_KEY),
    checkout_token_secret_configured: Boolean(env.CHECKOUT_TOKEN_SECRET && env.CHECKOUT_TOKEN_SECRET.length >= 32),
    admin_key_configured: Boolean(env.ADMIN_API_KEY && env.ADMIN_API_KEY.length >= 32),
    trakteer_configured: Boolean(provider?.is_active),
    trakteer_checkout_ready: Boolean(provider?.is_active && provider.creator_user_id),
    trakteer_webhook_token_configured: webhookTokenConfigured,
    trakteer_webhook_token_source: workerTokenConfigured
      ? 'Worker secret TRAKTEER_WEBHOOK_TOKEN'
      : encryptedFallbackConfigured ? 'Encrypted connector fallback' : 'Not configured',
    webhook_policy: 'Trakteer native X-Webhook-Token events can settle after transaction idempotency and exact reference, amount, and currency checks. Outgoing application relays use a separate per-app X-CGS-Signature HMAC.',
    updated_at: provider?.updated_at ?? null,
  });
}

export async function listPaymentEvents(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const rows = await env['bin-pay'].prepare(
    `SELECT e.id, e.provider_event_id, e.event_type, e.payment_id, e.amount, e.currency,
            e.provider_reference, e.disposition, e.signature_verified, e.auth_verified, e.auth_method,
            e.received_at, e.processed_at
     FROM payment_events e
     WHERE e.payment_id IS NULL OR EXISTS (
       SELECT 1 FROM payments p JOIN applications a ON a.id = p.app_id
       WHERE p.id = e.payment_id AND a.environment = 'live'
     )
     ORDER BY e.received_at DESC LIMIT ?`,
  ).bind(queryLimit(request)).all<Record<string, unknown>>();
  return jsonResponse({ payment_events: rows.results ?? [] });
}
