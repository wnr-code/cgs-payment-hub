import { HttpError } from './errors';
import { constantTimeEqual, sha256Hex } from './crypto';
import type { AdminAuth, AppAuth, Env } from './types';

function suppliedKey(request: Request): string | null {
  const adminHeader = request.headers.get('x-admin-key');
  if (adminHeader) return adminHeader.trim() || null;
  const authorization = request.headers.get('authorization');
  if (authorization?.startsWith('Bearer ')) return authorization.slice(7).trim() || null;
  return request.headers.get('x-api-key')?.trim() || null;
}

export async function authenticateApp(request: Request, env: Env): Promise<AppAuth> {
  const apiKey = suppliedKey(request);
  if (!apiKey || apiKey.length < 24 || apiKey.length > 256) {
    throw new HttpError(401, 'unauthorized', 'API key aplikasi tidak valid.');
  }
  const keyHash = await sha256Hex(apiKey);
  const row = await env['bin-pay'].prepare(
    `SELECT c.id AS credential_id, a.id AS app_id, a.name AS app_name
     FROM application_credentials c
     JOIN applications a ON a.id = c.app_id
     WHERE c.secret_hash = ? AND c.revoked_at IS NULL AND a.status = 'ACTIVE'
     LIMIT 1`,
  ).bind(keyHash).first<{ credential_id: string; app_id: string; app_name: string }>();
  if (!row) throw new HttpError(401, 'unauthorized', 'API key aplikasi tidak valid atau telah dicabut.');

  const now = new Date().toISOString();
  await env['bin-pay'].prepare('UPDATE application_credentials SET last_used_at = ? WHERE id = ?')
    .bind(now, row.credential_id).run();
  return { appId: row.app_id, appName: row.app_name, credentialId: row.credential_id };
}

export async function authenticateAdmin(request: Request, env: Env): Promise<AdminAuth> {
  const expected = env.ADMIN_API_KEY;
  const candidate = suppliedKey(request);
  if (!expected || expected.length < 32) {
    throw new HttpError(503, 'admin_auth_not_configured', 'ADMIN_API_KEY belum dikonfigurasi dengan secret minimal 32 karakter.');
  }
  if (!candidate || !constantTimeEqual(candidate, expected)) {
    throw new HttpError(401, 'admin_unauthorized', 'Kunci admin tidak valid.');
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
