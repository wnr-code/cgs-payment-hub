import { HttpError } from './errors';
import { constantTimeEqual, constantTimeHexEqual, hmacHex, randomToken, sha256Hex } from './crypto';
import { jsonResponse } from './http';
import type { AdminAuth, AppAuth, Env } from './types';

const ADMIN_SESSION_COOKIE = '__Host-cgs-admin';
const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;
const ADMIN_SESSION_CSRF_HEADER = 'x-cgs-admin-session';

type AdminSession = { expiresAt: string };

function sessionCookieValue(request: Request): string | null {
  const prefix = `${ADMIN_SESSION_COOKIE}=`;
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const cookie = part.trim();
    if (cookie.startsWith(prefix)) return cookie.slice(prefix.length) || null;
  }
  return null;
}

function sameOriginSessionRequest(request: Request): boolean {
  if (request.headers.get(ADMIN_SESSION_CSRF_HEADER) !== '1') return false;
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return false;
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;
  return true;
}

async function readAdminSession(request: Request, env: Env): Promise<AdminSession | null> {
  const expected = env.ADMIN_API_KEY;
  const value = sessionCookieValue(request);
  if (!expected || expected.length < 32 || !value || !sameOriginSessionRequest(request)) return null;
  const match = /^(\d{10})\.([A-Za-z0-9_-]{32})\.([a-f0-9]{64})$/i.exec(value);
  if (!match) return null;
  const expiresAtSeconds = Number(match[1]);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expiresAtSeconds) || expiresAtSeconds <= nowSeconds ||
      expiresAtSeconds > nowSeconds + ADMIN_SESSION_TTL_SECONDS) return null;
  const payload = `${match[1]}.${match[2]}`;
  let expectedSignature: string;
  try {
    expectedSignature = await hmacHex(expected, `cgs-admin-session:v1:${payload}`);
  } catch {
    return null;
  }
  if (!constantTimeHexEqual(match[3], expectedSignature)) return null;
  return { expiresAt: new Date(expiresAtSeconds * 1000).toISOString() };
}

function adminSessionCookie(value: string, maxAgeSeconds: number): string {
  return `${ADMIN_SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Strict`;
}

function suppliedKey(request: Request): string | null {
  const adminHeader = request.headers.get('x-admin-key');
  if (adminHeader) return adminHeader.trim() || null;
  const authorization = request.headers.get('authorization');
  if (authorization?.startsWith('Bearer ')) return authorization.slice(7).trim() || null;
  return request.headers.get('x-api-key')?.trim() || null;
}

async function authenticateApplicationCredential(request: Request, env: Env, activeOnly: boolean): Promise<AppAuth> {
  const apiKey = suppliedKey(request);
  if (!apiKey || apiKey.length < 24 || apiKey.length > 256) {
    throw new HttpError(401, 'unauthorized', 'API key aplikasi tidak valid.');
  }
  const keyHash = await sha256Hex(apiKey);
  const statusFilter = activeOnly ? " AND a.status = 'ACTIVE'" : '';
  const row = await env['bin-pay'].prepare(
    `SELECT c.id AS credential_id, c.rotation_pending, c.rotation_confirmed_at,
            a.id AS app_id, a.name AS app_name, a.environment AS app_environment
     FROM application_credentials c
     JOIN applications a ON a.id = c.app_id
     WHERE c.secret_hash = ? AND c.revoked_at IS NULL${statusFilter}
     LIMIT 1`,
  ).bind(keyHash).first<{
    credential_id: string;
    app_id: string;
    app_name: string;
    app_environment: 'live' | 'sandbox';
    rotation_pending: number;
    rotation_confirmed_at: string | null;
  }>();
  if (!row) throw new HttpError(401, 'unauthorized', 'API key aplikasi tidak valid atau telah dicabut.');
  if (row.app_environment !== 'live' && row.app_environment !== 'sandbox') {
    throw new HttpError(503, 'application_environment_invalid', 'Environment aplikasi tidak valid; operasi pembayaran ditolak.');
  }

  const now = new Date().toISOString();
  await env['bin-pay'].prepare('UPDATE application_credentials SET last_used_at = ? WHERE id = ?')
    .bind(now, row.credential_id).run();
  return {
    appId: row.app_id,
    appName: row.app_name,
    credentialId: row.credential_id,
    environment: row.app_environment,
    rotationPending: row.rotation_pending === 1,
    rotationConfirmedAt: row.rotation_confirmed_at,
  };
}

export async function authenticateApp(request: Request, env: Env): Promise<AppAuth> {
  return authenticateApplicationCredential(request, env, true);
}

export async function authenticateAppForRotationConfirmation(request: Request, env: Env): Promise<AppAuth> {
  // Even a suspended app may finish replacing its key; ordinary app APIs remain suspended.
  return authenticateApplicationCredential(request, env, false);
}

export async function authenticateAdmin(request: Request, env: Env): Promise<AdminAuth> {
  const expected = env.ADMIN_API_KEY;
  const candidate = suppliedKey(request);
  if (!expected || expected.length < 32) {
    throw new HttpError(503, 'admin_auth_not_configured', 'ADMIN_API_KEY belum dikonfigurasi dengan secret minimal 32 karakter.');
  }
  const validKey = Boolean(candidate && constantTimeEqual(candidate, expected));
  const validSession = candidate ? null : await readAdminSession(request, env);
  if (!validKey && !validSession) {
    throw new HttpError(401, 'admin_unauthorized', 'Kunci admin atau sesi admin tidak valid.');
  }

  const keyHash = await sha256Hex(expected);
  const adminId = `adm_${keyHash.slice(0, 24)}`;
  const now = new Date().toISOString();
  await env['bin-pay'].prepare(
    `INSERT OR IGNORE INTO admin_users (id, display_name, api_key_hash, status, created_at, last_seen_at)
     VALUES (?, 'CGS Admin', ?, 'ACTIVE', ?, ?)`,
  ).bind(adminId, keyHash, now, now).run();

  const row = await env['bin-pay'].prepare(
    'SELECT id, display_name, status FROM admin_users WHERE api_key_hash = ? LIMIT 1',
  ).bind(keyHash).first<{ id: string; display_name: string; status: string }>();
  if (!row || row.status !== 'ACTIVE') throw new HttpError(403, 'admin_disabled', 'Akses admin telah dinonaktifkan.');
  await env['bin-pay'].prepare('UPDATE admin_users SET last_seen_at = ? WHERE id = ?').bind(now, row.id).run();
  return { id: row.id, displayName: row.display_name };
}

export async function issueAdminSession(request: Request, env: Env): Promise<Response> {
  const actor = await authenticateAdmin(request, env);
  const expiresAtSeconds = Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SECONDS;
  const expiresAt = new Date(expiresAtSeconds * 1000).toISOString();
  const payload = `${expiresAtSeconds}.${randomToken(24)}`;
  const signature = await hmacHex(env.ADMIN_API_KEY || '', `cgs-admin-session:v1:${payload}`);
  return jsonResponse({ authenticated: true, admin_name: actor.displayName, expires_at: expiresAt }, 200, {
    'set-cookie': adminSessionCookie(`${payload}.${signature}`, ADMIN_SESSION_TTL_SECONDS),
  });
}

export async function getAdminSession(request: Request, env: Env): Promise<Response> {
  const actor = await authenticateAdmin(request, env);
  const session = await readAdminSession(request, env);
  return jsonResponse({
    authenticated: true,
    admin_name: actor.displayName,
    expires_at: session?.expiresAt ?? null,
  });
}

export function revokeAdminSession(request: Request): Response {
  if (!sameOriginSessionRequest(request)) {
    throw new HttpError(403, 'admin_session_origin_invalid', 'Permintaan sesi admin harus berasal dari aplikasi yang sama.');
  }
  return jsonResponse({ authenticated: false }, 200, {
    'set-cookie': adminSessionCookie('', 0) + '; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  });
}
