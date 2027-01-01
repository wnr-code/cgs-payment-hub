import { describe, expect, it } from 'vitest';
import { listApplications } from '../../src/worker/admin';
import { encryptSecret, hmacHex } from '../../src/worker/crypto';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-test-key-that-is-longer-than-32-characters';
const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(17)));
const webhookSecret = `cgs_whsec_${'a'.repeat(43)}`;
const pendingWebhookSecret = `cgs_whsec_${'b'.repeat(43)}`;
const storedWebhookSecret = ` "${webhookSecret}" `;

async function applicationListEnv() {
  const encryptedSecret = await encryptSecret(storedWebhookSecret, encryptionKey);
  const encryptedPendingSecret = await encryptSecret(pendingWebhookSecret, encryptionKey);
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
                id: 'app_existing',
                slug: 'existing-customer-app',
                name: 'Existing Customer App',
                webhook_secret_ciphertext: encryptedSecret,
                webhook_secret_pending_ciphertext: encryptedPendingSecret,
                webhook_secret_pending_created_at: '2026-12-09T00:00:00.000Z',
                webhook_secret_pending_verified_at: null,
                api_key_rotation_pending: 1,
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

describe('admin application webhook-secret fingerprints', () => {
  it('returns non-secret active and staged fingerprints without exposing either encrypted secret', async () => {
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
      id: 'app_existing',
      slug: 'existing-customer-app',
      webhook_secret_fingerprint: (await hmacHex(webhookSecret, 'quranku-cgs-webhook')).slice(0, 8),
      webhook_secret_pending_fingerprint: (await hmacHex(pendingWebhookSecret, 'quranku-cgs-webhook')).slice(0, 8),
      webhook_secret_rotation_pending: true,
      api_key_rotation_pending: true,
      trakteer_settings_enabled: false,
      trakteer_is_anonym: true,
      trakteer_is_private: true,
      trakteer_is_showing_email: false,
      trakteer_support_message_enabled: false,
      trakteer_support_message_template: '',
      trakteer_random_name_enabled: false,
      trakteer_random_message_enabled: false,
    });
    expect(body.applications[0]).not.toHaveProperty('webhook_secret_ciphertext');
    expect(body.applications[0]).not.toHaveProperty('webhook_secret_pending_ciphertext');
    expect(JSON.stringify(body)).not.toContain(webhookSecret);
    expect(JSON.stringify(body)).not.toContain(pendingWebhookSecret);
    expect(JSON.stringify(body)).not.toContain('v1:');
    expect(queries.some((sql) => sql.includes('webhook_secret_pending_ciphertext'))).toBe(true);
    const applicationsQuery = queries.find((sql) => sql.includes('FROM applications a')) ?? '';
    expect(applicationsQuery).toContain("WHERE a.environment = 'live'");
    expect(body.applications[0]).toMatchObject({
      sandbox_enabled: false,
      sandbox_application_id: null,
      sandbox_payment_count: 0,
      sandbox_delivery_count: 0,
    });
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
