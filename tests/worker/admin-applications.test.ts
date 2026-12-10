import { describe, expect, it } from 'vitest';
import { createApplication, updateApplication } from '../../src/worker/admin';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-test-key-that-is-longer-than-32-characters';
const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));

function applicationEnv(options: { duplicatePrefix?: boolean; existingApplication?: boolean; existingPrefix?: string | null } = {}) {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const env = {
    ADMIN_API_KEY: adminKey,
    CREDENTIALS_ENCRYPTION_KEY: encryptionKey,
    'bin-pay': {
      prepare(sql: string) {
        let bindings: unknown[] = [];
        const statement = {
          bind(...values: unknown[]) {
            bindings = values;
            return statement;
          },
          async first<T>() {
            queries.push({ sql, bindings });
            if (sql.includes('SELECT id, display_name, status FROM admin_users')) {
              return { id: 'adm_test', display_name: 'CGS Admin', status: 'ACTIVE' } as T;
            }
            if (sql.includes('SELECT id, prefix, name, description, webhook_url, status FROM applications')) {
              return options.existingApplication ? {
                id: 'app_test',
                prefix: options.existingPrefix ?? 'LEG',
                name: 'Quran Digital',
                description: null,
                webhook_url: 'https://quran.cgs.my.id/api/payment-webhook',
                status: 'ACTIVE',
              } as T : null;
            }
            if (sql.includes('SELECT id FROM applications WHERE prefix = ?')) {
              return options.duplicatePrefix ? { id: 'app_existing' } as T : null;
            }
            return null;
          },
          async run() {
            queries.push({ sql, bindings });
            return { success: true, meta: { changes: 1 } };
          },
        };
        return statement;
      },
      async batch(statements: Array<{ run: () => Promise<unknown> }>) {
        for (const statement of statements) await statement.run();
        return [];
      },
    },
  } as unknown as Env;
  return { env, queries };
}

describe('application registration', () => {
  it('requires and persists a unique uppercase prefix and HTTPS relay URL', async () => {
    const { env, queries } = applicationEnv();
    const response = await createApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications', {
        method: 'POST',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Quran Digital',
          prefix: 'qrn',
          webhook_url: 'https://quran.cgs.my.id/api/payment-webhook',
        }),
      }),
      env,
      'req_create_app',
    );
    const payload = await response.json() as { application: { prefix: string; webhook_url: string }; credentials: { api_key: string; webhook_secret: string } };

    expect(response.status).toBe(201);
    expect(payload.application).toMatchObject({
      prefix: 'QRN',
      webhook_url: 'https://quran.cgs.my.id/api/payment-webhook',
    });
    expect(payload.credentials.api_key).toMatch(/^cgs_live_/);
    expect(payload.credentials.webhook_secret).toMatch(/^cgs_whsec_/);
    expect(queries.some(({ sql }) => sql.includes('INSERT INTO applications') && sql.includes('prefix'))).toBe(true);
  });

  it('rejects missing relay URLs and duplicate app prefixes', async () => {
    const { env } = applicationEnv();
    await expect(createApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications', {
        method: 'POST',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Missing relay', prefix: 'MISS' }),
      }),
      env,
      'req_missing_relay',
    )).rejects.toMatchObject({ code: 'webhook_url_required' });

    const duplicate = applicationEnv({ duplicatePrefix: true });
    await expect(createApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications', {
        method: 'POST',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Duplicate prefix',
          prefix: 'QRN',
          webhook_url: 'https://quran.cgs.my.id/api/payment-webhook',
        }),
      }),
      duplicate.env,
      'req_duplicate_prefix',
    )).rejects.toMatchObject({ code: 'prefix_conflict' });
  });

  it('checks prefix uniqueness case-insensitively when updating an application', async () => {
    const { env, queries } = applicationEnv({ duplicatePrefix: true, existingApplication: true });
    await expect(updateApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'PUT',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({ prefix: 'qrn' }),
      }),
      env,
      'app_test',
      'req_update_duplicate_prefix',
    )).rejects.toMatchObject({ code: 'prefix_conflict' });

    expect(queries.some(({ sql }) => sql.includes('prefix = ? COLLATE NOCASE AND id != ?'))).toBe(true);
  });
});
