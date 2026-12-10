import { describe, expect, it } from 'vitest';
import { getAdminSession, issueAdminSession, revokeAdminSession } from '../../src/worker/auth';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-session-test-key-that-is-longer-than-32-characters';

function sessionEnv() {
  const env = {
    ADMIN_API_KEY: adminKey,
    'bin-pay': {
      prepare(sql: string) {
        const statement = {
          bind() { return statement; },
          async first<T>() {
            if (sql.includes('SELECT id, display_name, status FROM admin_users')) {
              return { id: 'adm_test', display_name: 'CGS Admin', status: 'ACTIVE' } as T;
            }
            return null;
          },
          async run() { return { success: true, meta: { changes: 1 } }; },
        };
        return statement;
      },
    },
  } as unknown as Env;
  return env;
}

describe('short-lived admin browser sessions', () => {
  it('issues an HttpOnly host-only cookie and restores the session without exposing the admin key', async () => {
    const env = sessionEnv();
    const issued = await issueAdminSession(
      new Request('https://pay.cgs.my.id/api/v1/admin/session', {
        method: 'POST',
        headers: { 'x-admin-key': adminKey },
      }),
      env,
    );
    const cookieHeader = issued.headers.get('set-cookie') || '';
    const cookie = cookieHeader.split(';')[0];
    const payload = await issued.json() as Record<string, unknown>;

    expect(issued.status).toBe(200);
    expect(cookieHeader).toContain('HttpOnly');
    expect(cookieHeader).toContain('Secure');
    expect(cookieHeader).toContain('SameSite=Strict');
    expect(cookieHeader).toContain('Path=/');
    expect(cookieHeader).toContain('Max-Age=28800');
    expect(cookieHeader).not.toContain('Domain=');
    expect(JSON.stringify(payload)).not.toContain(adminKey);
    expect(payload).toMatchObject({ authenticated: true, admin_name: 'CGS Admin' });

    const restored = await getAdminSession(
      new Request('https://pay.cgs.my.id/api/v1/admin/session', {
        headers: {
          cookie,
          origin: 'https://pay.cgs.my.id',
          'sec-fetch-site': 'same-origin',
          'x-cgs-admin-session': '1',
        },
      }),
      env,
    );
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({ authenticated: true, admin_name: 'CGS Admin' });
  });

  it('rejects cookie-only sessions without the same-origin marker and clears the cookie on logout', async () => {
    const env = sessionEnv();
    const issued = await issueAdminSession(
      new Request('https://pay.cgs.my.id/api/v1/admin/session', {
        method: 'POST',
        headers: { 'x-admin-key': adminKey },
      }),
      env,
    );
    const cookie = (issued.headers.get('set-cookie') || '').split(';')[0];

    await expect(getAdminSession(
      new Request('https://pay.cgs.my.id/api/v1/admin/session', { headers: { cookie } }),
      env,
    )).rejects.toMatchObject({ code: 'admin_unauthorized' });
    await expect(getAdminSession(
      new Request('https://pay.cgs.my.id/api/v1/admin/session', {
        headers: {
          cookie,
          origin: 'https://attacker.example',
          'x-cgs-admin-session': '1',
        },
      }),
      env,
    )).rejects.toMatchObject({ code: 'admin_unauthorized' });

    const revoked = revokeAdminSession(new Request('https://pay.cgs.my.id/api/v1/admin/session', {
      method: 'DELETE',
      headers: { origin: 'https://pay.cgs.my.id', 'x-cgs-admin-session': '1' },
    }));
    expect(revoked.status).toBe(200);
    expect(revoked.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(revoked.headers.get('set-cookie')).toContain('Expires=Thu, 01 Jan 1970');
  });
});
