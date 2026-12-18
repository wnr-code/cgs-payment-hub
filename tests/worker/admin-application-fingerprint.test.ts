import { describe, expect, it } from 'vitest';
import { listApplications } from '../../src/worker/admin';
import { encryptSecret, hmacHex } from '../../src/worker/crypto';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-test-key-that-is-longer-than-32-characters';
const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(17)));
const webhookSecret = `cgs_whsec_${'a'.repeat(43)}`;
const storedWebhookSecret = ` "${webhookSecret}" `;

async function applicationListEnv() {
  const encryptedSecret = await encryptSecret(storedWebhookSecret, encryptionKey);
  const queries: string[] = [];
  const env = {
    ADMIN_API_KEY: adminKey,
    CREDENTIALS_ENCRYPTION_KEY: encryptionKey,
    'bin-pay': {
      prepare(sql: string) {
        const statement = {
          bind() { return statement; },
          async run() {
            return { success: true, meta: { changes: 0 } };
          },
          async first<T>() {
            queries.push(sql);
            if (sql.includes('SELECT id, display_name, status FROM admin_users')) {
              return { id: 'adm_test', display_name: 'CGS Admin', status: 'ACTIVE' } as T;
            }
            return null;
          },
          async all<T>() {
            queries.push(sql);
            return {
              results: [{
                id: 'app_quran',
                slug: 'quran-cgs',
                name: 'QuranKu',
                webhook_secret_ciphertext: encryptedSecret,
                status: 'ACTIVE',
                payment_count: 2,
              }] as T[],
            };
          },
        };
        return statement;
      },
    },
  } as unknown as Env;
  return { env, queries };
}

describe('admin application webhook-secret fingerprint', () => {
  it('returns a copyable QuranKu comparison fingerprint without exposing the secret or ciphertext', async () => {
    const { env, queries } = await applicationListEnv();
    const response = await listApplications(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications', {
        headers: { 'x-admin-key': adminKey },
      }),
      env,
    );
    const body = await response.json() as { applications: Array<Record<string, unknown>> };

    expect(response.status).toBe(200);
    expect(body.applications).toHaveLength(1);
    expect(body.applications[0]).toMatchObject({
      id: 'app_quran',
      slug: 'quran-cgs',
      webhook_secret_fingerprint: (await hmacHex(webhookSecret, 'quranku-cgs-webhook')).slice(0, 8),
    });
    expect(body.applications[0]).not.toHaveProperty('webhook_secret_ciphertext');
    expect(JSON.stringify(body)).not.toContain(webhookSecret);
    expect(JSON.stringify(body)).not.toContain('v1:');
    expect(queries.some((sql) => sql.includes('webhook_secret_ciphertext'))).toBe(true);
  });

  it('returns null when the encrypted secret cannot be read', async () => {
    const { env } = await applicationListEnv();
    (env as unknown as { CREDENTIALS_ENCRYPTION_KEY: string }).CREDENTIALS_ENCRYPTION_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(18)));
    const response = await listApplications(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications', {
        headers: { 'x-admin-key': adminKey },
      }),
      env,
    );
    const body = await response.json() as { applications: Array<Record<string, unknown>> };
    expect(body.applications[0]?.webhook_secret_fingerprint).toBeNull();
  });
});
