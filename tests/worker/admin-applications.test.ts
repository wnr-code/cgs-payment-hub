import { describe, expect, it } from 'vitest';
import { createApplication, deleteApplication, updateApplication } from '../../src/worker/admin';
import { hmacHex } from '../../src/worker/crypto';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-test-key-that-is-longer-than-32-characters';
const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));

function applicationEnv(options: {
  duplicatePrefix?: boolean;
  existingApplication?: boolean;
  existingPrefix?: string | null;
  existingStatus?: string;
  existingWebsiteUrl?: string | null;
  existingWebhookUrl?: string | null;
  webhookVerificationStatus?: string;
  history?: { order_count?: number; payment_count?: number; delivery_count?: number };
  deleteChanges?: number;
} = {}) {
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
            if (sql.includes('SELECT id, prefix, name, description, website_url, webhook_url, status')) {
              return options.existingApplication ? {
                id: 'app_test',
                prefix: options.existingPrefix ?? 'LEG',
                name: 'Quran Digital',
                description: null,
                website_url: options.existingWebsiteUrl ?? null,
                webhook_url: options.existingWebhookUrl === undefined ? 'https://quran.cgs.my.id/api/payment-webhook' : options.existingWebhookUrl,
                status: options.existingStatus ?? 'ACTIVE',
                webhook_verification_status: options.webhookVerificationStatus ?? 'UNVERIFIED',
                webhook_last_tested_at: null,
                webhook_verified_at: null,
                webhook_last_test_http_status: null,
                webhook_last_test_latency_ms: null,
                webhook_last_test_error: null,
              } as T : null;
            }
            if (sql.includes('SELECT id, slug, prefix, name, status FROM applications WHERE id = ?')) {
              return options.existingApplication ? {
                id: 'app_test',
                slug: 'quran-digital',
                prefix: options.existingPrefix ?? 'LEG',
                name: 'Quran Digital',
                status: options.existingStatus ?? 'ACTIVE',
              } as T : null;
            }
            if (sql.includes('SELECT (SELECT COUNT(*) FROM orders WHERE app_id = ?)')) {
              return {
                order_count: options.history?.order_count ?? 0,
                payment_count: options.history?.payment_count ?? 0,
                delivery_count: options.history?.delivery_count ?? 0,
              } as T;
            }
            if (sql.includes('SELECT id FROM applications WHERE id = ? LIMIT 1')) {
              return options.existingApplication ? { id: 'app_test' } as T : null;
            }
            if (sql.includes('SELECT id FROM applications WHERE prefix = ?')) {
              return options.duplicatePrefix ? { id: 'app_existing' } as T : null;
            }
            return null;
          },
          async run() {
            queries.push({ sql, bindings });
            const changes = sql.trimStart().startsWith('DELETE FROM applications')
              ? (options.deleteChanges ?? 1)
              : 1;
            return { success: true, meta: { changes } };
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
          website_url: 'https://quran.cgs.my.id/app',
          webhook_url: 'https://quran.cgs.my.id/api/payment-webhook',
        }),
      }),
      env,
      'req_create_app',
    );
    const payload = await response.json() as { application: { prefix: string; website_url: string | null; webhook_url: string; webhook_secret_fingerprint: string }; credentials: { api_key: string; webhook_secret: string } };

    expect(response.status).toBe(201);
    expect(payload.application).toMatchObject({
      prefix: 'QRN',
      website_url: 'https://quran.cgs.my.id',
      webhook_url: 'https://quran.cgs.my.id/api/payment-webhook',
    });
    expect(payload.credentials.api_key).toMatch(/^cgs_live_/);
    expect(payload.credentials.webhook_secret).toMatch(/^cgs_whsec_/);
    expect(payload.application.webhook_secret_fingerprint).toBe((await hmacHex(payload.credentials.webhook_secret, 'quranku-cgs-webhook')).slice(0, 8));
    const applicationInsert = queries.find(({ sql }) => sql.includes('INSERT INTO applications'));
    expect(applicationInsert?.sql).toContain('website_url');
    expect(applicationInsert?.bindings).toContain('https://quran.cgs.my.id');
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

  it('allows the optional website URL to be omitted or cleared', async () => {
    const creation = applicationEnv();
    const created = await createApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications', {
        method: 'POST',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'No Icon Site',
          prefix: 'NIS',
          webhook_url: 'https://app.example.id/webhooks/cgs',
        }),
      }),
      creation.env,
      'req_create_without_site',
    );
    expect((await created.json() as { application: { website_url: string | null } }).application.website_url).toBeNull();

    const existing = applicationEnv({ existingApplication: true, existingWebsiteUrl: 'https://quran.cgs.my.id' });
    const updated = await updateApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'PUT',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({ website_url: '' }),
      }),
      existing.env,
      'app_test',
      'req_clear_site_url',
    );
    const update = existing.queries.find(({ sql }) => sql.includes('UPDATE applications'));
    expect((await updated.json() as { application: { website_url: string | null } }).application.website_url).toBeNull();
    expect(update?.bindings[3]).toBeNull();
  });

  it('stores opt-in Trakteer controls and custom text per application without placing text in the audit log', async () => {
    const { env, queries } = applicationEnv({ existingApplication: true });
    const response = await updateApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'PUT',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          trakteer_settings_enabled: true,
          trakteer_is_anonym: false,
          trakteer_is_private: false,
          trakteer_is_showing_email: true,
          trakteer_support_message_enabled: true,
          trakteer_support_message_template: '  Terima kasih mendukung QuranKu.  ',
          trakteer_random_name_enabled: true,
          trakteer_random_message_enabled: false,
        }),
      }),
      env,
      'app_test',
      'req_update_trakteer_settings',
    );
    const payload = await response.json() as { application: Record<string, unknown> };
    const update = queries.find(({ sql }) => sql.includes('UPDATE applications'));
    const audit = queries.find(({ sql }) => sql.includes('INSERT INTO audit_logs'));

    expect(payload.application).toMatchObject({
      trakteer_settings_enabled: true,
      trakteer_is_anonym: false,
      trakteer_is_private: false,
      trakteer_is_showing_email: true,
      trakteer_support_message_enabled: true,
      trakteer_support_message_template: 'Terima kasih mendukung QuranKu.',
      trakteer_random_name_enabled: true,
      trakteer_random_message_enabled: false,
    });
    expect(update?.bindings.slice(12, 20)).toEqual([
      1, 0, 0, 1, 1, 'Terima kasih mendukung QuranKu.', 1, 0,
    ]);
    expect(JSON.stringify(audit?.bindings)).not.toContain('Terima kasih mendukung QuranKu.');
    expect(JSON.stringify(audit?.bindings)).toContain('trakteer_support_message_template_changed');
  });

  it('validates per-app Trakteer settings before saving them', async () => {
    const invalidBoolean = applicationEnv({ existingApplication: true });
    await expect(updateApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'PUT',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({ trakteer_is_private: 'false' }),
      }),
      invalidBoolean.env,
      'app_test',
      'req_invalid_trakteer_boolean',
    )).rejects.toMatchObject({ code: 'invalid_request' });
    expect(invalidBoolean.queries.some(({ sql }) => sql.includes('UPDATE applications'))).toBe(false);

    const tooLongMessage = applicationEnv({ existingApplication: true });
    await expect(updateApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'PUT',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({ trakteer_support_message_template: 'x'.repeat(501) }),
      }),
      tooLongMessage.env,
      'app_test',
      'req_long_trakteer_message',
    )).rejects.toMatchObject({ code: 'invalid_request' });
    expect(tooLongMessage.queries.some(({ sql }) => sql.includes('UPDATE applications'))).toBe(false);
  });

  it('invalidates endpoint verification when the saved webhook URL changes', async () => {
    const { env, queries } = applicationEnv({
      existingApplication: true,
      webhookVerificationStatus: 'VERIFIED',
    });
    const response = await updateApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'PUT',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({ webhook_url: 'https://quran.cgs.my.id/new-payment-webhook' }),
      }),
      env,
      'app_test',
      'req_change_webhook_url',
    );
    const update = queries.find(({ sql }) => sql.includes('UPDATE applications'));
    const payload = await response.json() as { application: { webhook_verification_status: string; webhook_verified_at: string | null } };

    expect(payload.application).toMatchObject({ webhook_verification_status: 'UNVERIFIED', webhook_verified_at: null });
    expect(update?.bindings[4]).toBe('https://quran.cgs.my.id/new-payment-webhook');
    expect(update?.bindings[6]).toBe('UNVERIFIED');
    expect(update?.bindings[7]).toBeNull();
    expect(update?.bindings[8]).toBeNull();
  });

  it('keeps endpoint verification independent from ACTIVE/SUSPENDED lifecycle', async () => {
    const { env, queries } = applicationEnv({
      existingApplication: true,
      webhookVerificationStatus: 'VERIFIED',
    });
    await updateApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'PUT',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'SUSPENDED' }),
      }),
      env,
      'app_test',
      'req_suspend_verified_app',
    );
    const update = queries.find(({ sql }) => sql.includes('UPDATE applications'));

    expect(update?.bindings[5]).toBe('SUSPENDED');
    expect(update?.bindings[6]).toBe('VERIFIED');
  });

  it('deletes a suspended unused application and audits the action', async () => {
    const { env, queries } = applicationEnv({ existingApplication: true, existingStatus: 'SUSPENDED' });
    const response = await deleteApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'DELETE',
        headers: { 'x-admin-key': adminKey },
      }),
      env,
      'app_test',
      'req_delete_unused_app',
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      deleted: true,
      application: { id: 'app_test', slug: 'quran-digital', name: 'Quran Digital' },
    });
    expect(queries.some(({ sql, bindings }) => sql.includes('DELETE FROM applications') &&
      sql.includes('NOT EXISTS (SELECT 1 FROM orders') && bindings.length === 4)).toBe(true);
    expect(queries.some(({ sql, bindings }) => sql.includes('INSERT INTO audit_logs') &&
      bindings.includes('application.deleted'))).toBe(true);
  });

  it('requires suspension and blocks deletion when order, payment, or relay history exists', async () => {
    const active = applicationEnv({ existingApplication: true });
    await expect(deleteApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'DELETE',
        headers: { 'x-admin-key': adminKey },
      }),
      active.env,
      'app_test',
      'req_delete_active_app',
    )).rejects.toMatchObject({ status: 409, code: 'application_must_be_suspended' });
    expect(active.queries.some(({ sql }) => sql.includes('DELETE FROM applications'))).toBe(false);

    const used = applicationEnv({
      existingApplication: true,
      existingStatus: 'SUSPENDED',
      history: { order_count: 1, payment_count: 1, delivery_count: 1 },
    });
    await expect(deleteApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'DELETE',
        headers: { 'x-admin-key': adminKey },
      }),
      used.env,
      'app_test',
      'req_delete_used_app',
    )).rejects.toMatchObject({ status: 409, code: 'application_has_history' });
    expect(used.queries.some(({ sql }) => sql.includes('DELETE FROM applications'))).toBe(false);
  });

  it('handles an application starting to be used during the delete race', async () => {
    const { env, queries } = applicationEnv({
      existingApplication: true,
      existingStatus: 'SUSPENDED',
      deleteChanges: 0,
    });
    await expect(deleteApplication(
      new Request('https://pay.cgs.my.id/api/v1/admin/applications/app_test', {
        method: 'DELETE',
        headers: { 'x-admin-key': adminKey },
      }),
      env,
      'app_test',
      'req_delete_app_conflict',
    )).rejects.toMatchObject({ status: 409, code: 'application_delete_conflict' });
    expect(queries.some(({ sql }) => sql.includes('INSERT INTO audit_logs') &&
      sql.includes('target_type, target_id'))).toBe(false);
  });
});
