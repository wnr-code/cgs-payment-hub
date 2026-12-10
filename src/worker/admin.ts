import { authenticateAdmin } from './auth';
import { writeAudit } from './audit';
import { encryptSecret, randomId, randomToken, sha256Hex } from './crypto';
import { decryptTrakteerConnectorSecrets, encryptTrakteerConnectorSecrets } from './trakteer-secrets';
import { HttpError } from './errors';
import { jsonResponse, readJson } from './http';
import { asRecord, normalizeSlug, optionalString, requiredString, validateWebhookUrl } from './validation';
import type { AdminAuth, Env } from './types';

function configuredBaseUrl(request: Request, env: Env): string | null {
  return env.ENVIRONMENT === 'development' ? new URL(request.url).origin : (env.PUBLIC_BASE_URL || null);
}

function queryLimit(request: Request, fallback = 50): number {
  const raw = new URL(request.url).searchParams.get('limit');
  const parsed = raw ? Number(raw) : fallback;
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(100, Math.max(1, parsed));
}

async function admin(request: Request, env: Env): Promise<AdminAuth> {
  return authenticateAdmin(request, env);
}

export async function getAdminOverview(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const [payments, deliveries, provider] = await Promise.all([
    env['bin-pay'].prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'PAID' THEN 1 ELSE 0 END) AS paid,
              SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pending,
              COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount ELSE 0 END), 0) AS paid_amount
       FROM payments`,
    ).first<Record<string, number>>(),
    env['bin-pay'].prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN status = 'DEAD' THEN 1 ELSE 0 END) AS dead
       FROM webhook_deliveries`,
    ).first<Record<string, number>>(),
    env['bin-pay'].prepare(
      `SELECT display_name, creator_user_id, is_active, updated_at FROM provider_accounts
       WHERE provider = 'trakteer' AND account_key = 'primary' LIMIT 1`,
    ).first<{ display_name: string; creator_user_id: string | null; is_active: number; updated_at: string }>(),
  ]);
  const recent = await env['bin-pay'].prepare(
    `SELECT d.id, d.status, d.last_http_status, d.attempt_count, d.created_at, d.updated_at,
            d.payment_id, a.name AS app_name
     FROM webhook_deliveries d JOIN applications a ON a.id = d.app_id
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
    payment_transition_policy: 'PAID hanya melalui event provider terautentikasi dengan referensi dan nominal yang cocok persis.'
  });
}

export async function listApplications(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const rows = await env['bin-pay'].prepare(
    `SELECT a.id, a.slug, a.name, a.description, a.webhook_url, a.status, a.created_at, a.updated_at,
            (SELECT COUNT(*) FROM application_credentials c WHERE c.app_id = a.id AND c.revoked_at IS NULL) AS active_credentials,
            (SELECT COUNT(*) FROM payments p WHERE p.app_id = a.id) AS payment_count
     FROM applications a ORDER BY a.created_at DESC LIMIT ?`,
  ).bind(queryLimit(request)).all<Record<string, unknown>>();
  return jsonResponse({ applications: rows.results ?? [] });
}

export async function listAdminPayments(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const params = new URL(request.url).searchParams;
  const status = params.get('status')?.trim().toUpperCase();
  const allowedStatuses = ['PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'FAILED'];
  if (status && !allowedStatuses.includes(status)) {
    throw new HttpError(400, 'invalid_payment_status', 'Filter status payment tidak valid.');
  }
  const appId = params.get('app_id')?.trim();
  const filters: string[] = [];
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
            o.external_reference, p.reference_code, p.amount, p.currency, p.status,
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
  const webhookUrl = validateWebhookUrl(body.webhook_url);
  const duplicate = await env['bin-pay'].prepare('SELECT id FROM applications WHERE slug = ? LIMIT 1')
    .bind(slug).first<{ id: string }>();
  if (duplicate) throw new HttpError(409, 'slug_conflict', 'Slug aplikasi sudah digunakan.');

  const appId = randomId('app');
  const credentialId = randomId('cred');
  const apiKey = `cgs_live_${randomToken(32)}`;
  const webhookSecret = `cgs_whsec_${randomToken(32)}`;
  const now = new Date().toISOString();
  const webhookSecretCiphertext = await encryptSecret(webhookSecret, env.CREDENTIALS_ENCRYPTION_KEY);
  await env['bin-pay'].batch([
    env['bin-pay'].prepare(
      `INSERT INTO applications (id, slug, name, description, webhook_url, webhook_secret_ciphertext, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
    ).bind(appId, slug, name, description, webhookUrl, webhookSecretCiphertext, now, now),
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
    metadata: { slug, webhook_configured: Boolean(webhookUrl) },
    requestId,
  });
  return jsonResponse({
    application: { id: appId, slug, name, description, webhook_url: webhookUrl, status: 'ACTIVE' },
    credentials: {
      api_key: apiKey,
      webhook_secret: webhookSecret,
      note: 'Secret hanya ditampilkan sekali. Simpan di secret manager backend aplikasi, jangan di browser atau repository.',
    },
  }, 201);
}

export async function updateApplication(request: Request, env: Env, appId: string, requestId: string): Promise<Response> {
  const actor = await admin(request, env);
  const existing = await env['bin-pay'].prepare('SELECT id, name, description, webhook_url, status FROM applications WHERE id = ? LIMIT 1')
    .bind(appId).first<{ id: string; name: string; description: string | null; webhook_url: string | null; status: string }>();
  if (!existing) throw new HttpError(404, 'application_not_found', 'Aplikasi tidak ditemukan.');
  const { value } = await readJson(request);
  const body = asRecord(value);
  const name = body.name === undefined ? existing.name : requiredString(body.name, 'name', 120);
  const description = body.description === undefined ? existing.description : optionalString(body.description, 'description', 255);
  const webhookUrl = body.webhook_url === undefined ? existing.webhook_url : validateWebhookUrl(body.webhook_url);
  const statusValue = body.status === undefined ? existing.status : String(body.status).toUpperCase();
  if (!['ACTIVE', 'SUSPENDED'].includes(statusValue)) throw new HttpError(400, 'invalid_status', 'status harus ACTIVE atau SUSPENDED.');
  const now = new Date().toISOString();
  await env['bin-pay'].prepare(
    'UPDATE applications SET name = ?, description = ?, webhook_url = ?, status = ?, updated_at = ? WHERE id = ?',
  ).bind(name, description, webhookUrl, statusValue, now, appId).run();
  await writeAudit(env, {
    actor,
    action: 'application.updated',
    targetType: 'application',
    targetId: appId,
    metadata: { status: statusValue, webhook_configured: Boolean(webhookUrl) },
    requestId,
  });
  return jsonResponse({ application: { id: appId, name, description, webhook_url: webhookUrl, status: statusValue } });
}

export async function getTrakteerConnector(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const row = await env['bin-pay'].prepare(
    `SELECT id, display_name, creator_user_id, is_active, created_at, updated_at FROM provider_accounts
     WHERE provider = 'trakteer' AND account_key = 'primary' LIMIT 1`,
  ).first<{ id: string; display_name: string; creator_user_id: string | null; is_active: number; created_at: string; updated_at: string }>();
  return jsonResponse({
    connector: row ? {
      ...row,
      configured: Boolean(row.is_active),
      checkout_ready: Boolean(row.is_active && row.creator_user_id),
      hmac_secret_configured: Boolean(row.is_active),
      native_webhook_token_configured: Boolean(env.TRAKTEER_WEBHOOK_TOKEN || row.is_active),
      native_token_source: env.TRAKTEER_WEBHOOK_TOKEN ? 'worker_secret' : row.is_active ? 'encrypted_connector' : 'unconfigured',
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
  const submittedHmacSecret = optionalString(body.webhook_secret, 'webhook_secret', 256);
  const submittedNativeToken = optionalString(body.native_webhook_token, 'native_webhook_token', 256);

  const current = await env['bin-pay'].prepare(
    `SELECT creator_user_id, secret_ciphertext FROM provider_accounts WHERE provider = 'trakteer' AND account_key = 'primary' LIMIT 1`,
  ).first<{ creator_user_id: string | null; secret_ciphertext: string }>();
  const existingSecrets = current
    ? await decryptTrakteerConnectorSecrets(current.secret_ciphertext, env.CREDENTIALS_ENCRYPTION_KEY)
    : null;
  const hmacSecret = submittedHmacSecret ?? existingSecrets?.hmacSecret;
  if (!hmacSecret) {
    throw new HttpError(400, 'weak_provider_secret', 'Webhook HMAC secret wajib diisi saat pertama kali mengonfigurasi connector.');
  }
  if (hmacSecret.length < 31) throw new HttpError(400, 'weak_provider_secret', 'Webhook HMAC secret Trakteer harus memiliki minimal 31 karakter.');
  const nativeWebhookToken = submittedNativeToken ?? existingSecrets?.nativeWebhookToken ?? hmacSecret;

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
    hmac_secret_configured: true,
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
  const rows = await env['bin-pay'].prepare(
    `SELECT d.id, d.app_id, a.name AS app_name, d.payment_id, d.target_url, d.status,
            d.attempt_count, d.max_attempts, d.next_attempt_at, d.last_http_status, d.last_error,
            d.created_at, d.updated_at, d.delivered_at
     FROM webhook_deliveries d JOIN applications a ON a.id = d.app_id
     WHERE (? IS NULL OR d.status = ?)
     ORDER BY d.created_at DESC LIMIT ?`,
  ).bind(status, status, queryLimit(request)).all<Record<string, unknown>>();
  return jsonResponse({ deliveries: rows.results ?? [] });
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
    `SELECT is_active, creator_user_id, updated_at FROM provider_accounts
     WHERE provider = 'trakteer' AND account_key = 'primary' LIMIT 1`,
  ).first<{ is_active: number; creator_user_id: string | null; updated_at: string }>();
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
    trakteer_webhook_token_configured: Boolean(env.TRAKTEER_WEBHOOK_TOKEN || provider?.is_active),
    trakteer_webhook_token_source: env.TRAKTEER_WEBHOOK_TOKEN
      ? 'Worker secret TRAKTEER_WEBHOOK_TOKEN'
      : provider?.is_active ? 'Encrypted connector fallback' : 'Not configured',
    webhook_policy: 'Trakteer ingress authenticates X-Webhook-Token; outgoing application relays use per-app X-CGS-Signature. PAID still requires an accepted normalized HMAC event with exact reference, amount, and currency.',
    updated_at: provider?.updated_at ?? null,
  });
}

export async function listPaymentEvents(request: Request, env: Env): Promise<Response> {
  await admin(request, env);
  const rows = await env['bin-pay'].prepare(
    `SELECT e.id, e.provider_event_id, e.event_type, e.payment_id, e.amount, e.currency,
            e.provider_reference, e.disposition, e.signature_verified, e.auth_verified, e.auth_method,
            e.received_at, e.processed_at
     FROM payment_events e ORDER BY e.received_at DESC LIMIT ?`,
  ).bind(queryLimit(request)).all<Record<string, unknown>>();
  return jsonResponse({ payment_events: rows.results ?? [] });
}
