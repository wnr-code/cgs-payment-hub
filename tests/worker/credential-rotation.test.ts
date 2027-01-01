import { describe, expect, it } from 'vitest';
import {
  confirmApplicationApiKeyRotation,
  confirmApplicationWebhookSecretRotation,
  rotateApplicationApiKey,
  rotateApplicationWebhookSecret,
} from '../../src/worker/credential-rotation';
import { decryptSecret, encryptSecret, hmacHex, sha256Hex } from '../../src/worker/crypto';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-credential-rotation-key-that-is-long-enough';
const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(37)));
const appId = 'app_with_history';
const originalApiKey = 'cgs_live_existing_customer_key_not_recoverable';
const originalWebhookSecret = 'existing-cgs-webhook-secret-for-rotation-tests';
const webhookUrl = 'https://customer.example.test/webhooks/cgs';

type Credential = {
  id: string;
  app_id: string;
  key_prefix: string;
  secret_hash: string;
  revoked_at: string | null;
  rotation_pending: number;
  rotation_confirmed_at: string | null;
  last_used_at: string | null;
};

async function rotationEnv(appEnvironment: 'live' | 'sandbox' = 'live') {
  const activeCiphertext = await encryptSecret(originalWebhookSecret, encryptionKey);
  const credentials: Credential[] = [{
    id: 'cred_original',
    app_id: appId,
    key_prefix: originalApiKey.slice(0, 16),
    secret_hash: await sha256Hex(originalApiKey),
    revoked_at: null,
    rotation_pending: 0,
    rotation_confirmed_at: null,
    last_used_at: null,
  }];
  const writes: Array<{ sql: string; bindings: unknown[] }> = [];
  const application = {
    id: appId,
    environment: appEnvironment,
    webhook_url: webhookUrl,
    webhook_secret_ciphertext: activeCiphertext,
    webhook_secret_pending_ciphertext: null as string | null,
    webhook_secret_pending_created_at: null as string | null,
    webhook_secret_pending_last_tested_at: null as string | null,
    webhook_secret_pending_verified_at: null as string | null,
    webhook_secret_pending_last_test_http_status: null as number | null,
    webhook_secret_pending_last_test_latency_ms: null as number | null,
    webhook_secret_pending_last_test_error: null as string | null,
  };

  const database = {
    prepare(sql: string) {
      let bindings: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) {
          bindings = values;
          return statement;
        },
        async first<T>() {
          if (sql.includes('SELECT id, display_name, status FROM admin_users')) {
            return { id: 'adm_rotation_test', display_name: 'CGS Admin', status: 'ACTIVE' } as T;
          }
          if (sql.includes('SELECT id FROM applications WHERE id = ?')) {
            const environmentMatches = !sql.includes("environment = 'live'") || application.environment === 'live';
            return bindings[0] === appId && environmentMatches ? { id: appId } as T : null;
          }
          if (sql.includes('SELECT c.id AS credential_id')) {
            const credential = credentials.find((item) => item.secret_hash === bindings[0] && item.revoked_at === null);
            return credential ? {
              credential_id: credential.id,
              app_id: credential.app_id,
              app_name: 'Legacy Customer App',
              app_environment: application.environment,
              rotation_pending: credential.rotation_pending,
              rotation_confirmed_at: credential.rotation_confirmed_at,
            } as T : null;
          }
          if (sql.includes('SELECT rotation_confirmed_at FROM application_credentials')) {
            const credential = credentials.find((item) => item.id === bindings[0] && item.app_id === bindings[1] && item.revoked_at === null);
            return credential ? { rotation_confirmed_at: credential.rotation_confirmed_at } as T : null;
          }
          if (sql.includes('SELECT id, webhook_secret_pending_ciphertext FROM applications')) {
            return application.id === bindings[0] &&
              (!sql.includes("environment = 'live'") || application.environment === 'live') ? {
                id: application.id,
                webhook_secret_pending_ciphertext: application.webhook_secret_pending_ciphertext,
              } as T : null;
          }
          if (sql.includes('SELECT webhook_secret_pending_ciphertext, webhook_secret_pending_verified_at')) {
            return application.id === bindings[0] &&
              (!sql.includes("environment = 'live'") || application.environment === 'live') ? {
              webhook_secret_pending_ciphertext: application.webhook_secret_pending_ciphertext,
              webhook_secret_pending_verified_at: application.webhook_secret_pending_verified_at,
              webhook_secret_pending_last_tested_at: application.webhook_secret_pending_last_tested_at,
              webhook_url: application.webhook_url,
            } as T : null;
          }
          return null;
        },
        async run() {
          writes.push({ sql, bindings });
          let changes = 1;
          if (sql.includes('UPDATE application_credentials SET last_used_at')) {
            const credential = credentials.find((item) => item.id === bindings[1]);
            if (credential) credential.last_used_at = String(bindings[0]);
          } else if (sql.includes('UPDATE application_credentials') && sql.includes('SET revoked_at = ?')) {
            for (const credential of credentials) {
              if (credential.app_id === bindings[1] && credential.rotation_pending === 1 && credential.revoked_at === null) {
                credential.revoked_at = String(bindings[0]);
                changes += 1;
              }
            }
          } else if (sql.includes('INSERT INTO application_credentials')) {
            credentials.push({
              id: String(bindings[0]),
              app_id: String(bindings[1]),
              key_prefix: String(bindings[2]),
              secret_hash: String(bindings[3]),
              revoked_at: null,
              rotation_pending: sql.includes('VALUES (?, ?, ?, ?, ?, 1)') ? 1 : Number(bindings[5] ?? 0),
              rotation_confirmed_at: null,
              last_used_at: null,
            });
          } else if (sql.includes('SET revoked_at = CASE WHEN id = ?')) {
            const [pendingId, now, rotationPendingId, confirmedId, confirmedAt, targetAppId, stagedId, stagedAppId] = bindings;
            const staged = credentials.find((item) => item.id === stagedId && item.app_id === stagedAppId &&
              item.rotation_pending === 1 && item.revoked_at === null);
            const active = credentials.filter((item) => item.app_id === targetAppId && item.revoked_at === null);
            if (staged && String(targetAppId) === appId && String(stagedAppId) === appId) {
              for (const credential of active) {
                if (credential.id === pendingId && credential.id === rotationPendingId && credential.id === confirmedId) {
                  credential.rotation_pending = 0;
                  credential.rotation_confirmed_at = String(confirmedAt);
                } else {
                  credential.revoked_at = String(now);
                }
              }
              changes = active.length;
            } else {
              changes = 0;
            }
          } else if (sql.includes('UPDATE applications') && sql.includes('SET webhook_secret_pending_ciphertext = ?')) {
            application.webhook_secret_pending_ciphertext = String(bindings[0]);
            application.webhook_secret_pending_created_at = String(bindings[1]);
            application.webhook_secret_pending_last_tested_at = null;
            application.webhook_secret_pending_verified_at = null;
            application.webhook_secret_pending_last_test_http_status = null;
            application.webhook_secret_pending_last_test_latency_ms = null;
            application.webhook_secret_pending_last_test_error = null;
          } else if (sql.includes('UPDATE applications') && sql.includes('SET webhook_secret_ciphertext = webhook_secret_pending_ciphertext')) {
            if (application.id === bindings[1] && application.webhook_url === bindings[2] &&
                application.webhook_secret_pending_ciphertext && application.webhook_secret_pending_verified_at &&
                application.webhook_secret_pending_last_tested_at) {
              application.webhook_secret_ciphertext = application.webhook_secret_pending_ciphertext;
              application.webhook_secret_pending_ciphertext = null;
              application.webhook_secret_pending_created_at = null;
              application.webhook_secret_pending_last_tested_at = null;
              application.webhook_secret_pending_verified_at = null;
              application.webhook_secret_pending_last_test_http_status = null;
              application.webhook_secret_pending_last_test_latency_ms = null;
              application.webhook_secret_pending_last_test_error = null;
            } else {
              changes = 0;
            }
          }
          return { success: true, meta: { changes } };
        },
      };
      return statement;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  } as unknown as D1Database;
  const env = {
    'bin-pay': database,
    ADMIN_API_KEY: adminKey,
    CREDENTIALS_ENCRYPTION_KEY: encryptionKey,
    ENVIRONMENT: 'production',
    PUBLIC_BASE_URL: 'https://pay.cgs.my.id',
    PUBLIC_BASE_URLS: 'https://pay.zevo.biz.id',
  } as unknown as Env;
  return { env, credentials, writes, application };
}

function adminRequest(path: string, origin = 'https://pay.cgs.my.id'): Request {
  return new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'x-admin-key': adminKey },
  });
}

describe('application credential rotations', () => {
  it('returns key confirmation instructions on the configured host that issued the key', async () => {
    const { env } = await rotationEnv();
    const issued = await rotateApplicationApiKey(
      adminRequest(`/api/v1/admin/applications/${appId}/api-key-rotation`, 'https://pay.zevo.biz.id'),
      env,
      appId,
      'req_issue_alias_key',
    );
    const payload = await issued.json() as { installation: { confirmation_endpoint: string } };

    expect(payload.installation.confirmation_endpoint)
      .toBe('POST https://pay.zevo.biz.id/api/v1/credentials/confirm-rotation');
  });

  it('keeps Sandbox credentials on the dedicated test-credential reissue path', async () => {
    const { env, writes } = await rotationEnv('sandbox');
    await expect(rotateApplicationApiKey(
      adminRequest(`/api/v1/admin/applications/${appId}/api-key-rotation`), env, appId, 'req_rotate_sandbox_key',
    )).rejects.toMatchObject({ status: 404, code: 'application_not_found' });
    await expect(rotateApplicationWebhookSecret(
      adminRequest(`/api/v1/admin/applications/${appId}/webhook-secret-rotation`), env, appId, 'req_rotate_sandbox_secret',
    )).rejects.toMatchObject({ status: 404, code: 'application_not_found' });
    await expect(confirmApplicationWebhookSecretRotation(
      adminRequest(`/api/v1/admin/applications/${appId}/webhook-secret-rotation/confirm`), env, appId, 'req_confirm_sandbox_secret',
    )).rejects.toMatchObject({ status: 404, code: 'application_not_found' });
    await expect(confirmApplicationApiKeyRotation(
      new Request('https://pay.cgs.my.id/api/v1/credentials/confirm-rotation', {
        method: 'POST', headers: { authorization: `Bearer ${originalApiKey}` },
      }),
      env,
      'req_confirm_sandbox_key',
    )).rejects.toMatchObject({ status: 409, code: 'sandbox_key_rotation_unsupported' });

    expect(writes.some(({ sql }) => sql.includes('INSERT INTO application_credentials'))).toBe(false);
    expect(writes.some(({ sql }) => sql.includes('SET webhook_secret_pending_ciphertext = ?'))).toBe(false);
  });

  it('keeps the old API key active until the replacement itself confirms, then revokes old keys idempotently', async () => {
    const { env, credentials, writes } = await rotationEnv();
    const issued = await rotateApplicationApiKey(
      adminRequest(`/api/v1/admin/applications/${appId}/api-key-rotation`), env, appId, 'req_issue_key',
    );
    const issuedBody = await issued.json() as { credentials: { api_key: string }; credential_rotation: { status: string } };
    const replacement = issuedBody.credentials.api_key;

    expect(issued.status).toBe(201);
    expect(replacement).toMatch(/^cgs_live_/);
    expect(issuedBody.credential_rotation.status).toBe('PENDING_CONFIRMATION');
    expect(credentials).toHaveLength(2);
    expect(credentials.find((item) => item.id === 'cred_original')?.revoked_at).toBeNull();
    expect(credentials.find((item) => item.rotation_pending === 1)?.secret_hash).toBe(await sha256Hex(replacement));

    const confirmRequest = new Request('https://pay.cgs.my.id/api/v1/credentials/confirm-rotation', {
      method: 'POST',
      headers: { authorization: `Bearer ${replacement}` },
    });
    const confirmed = await confirmApplicationApiKeyRotation(confirmRequest, env, 'req_confirm_key');
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toMatchObject({ credential_rotation: { status: 'CONFIRMED', previous_keys_revoked: true } });
    expect(credentials.find((item) => item.id === 'cred_original')?.revoked_at).not.toBeNull();
    const replacementHash = await sha256Hex(replacement);
    expect(credentials.find((item) => item.secret_hash === replacementHash)?.rotation_confirmed_at).not.toBeNull();

    const repeated = await confirmApplicationApiKeyRotation(confirmRequest, env, 'req_confirm_key_retry');
    expect(await repeated.json()).toMatchObject({ credential_rotation: { status: 'CONFIRMED', already_confirmed: true } });
    expect(writes.some(({ sql }) => /DELETE\s+FROM\s+(applications|orders|payments|webhook_deliveries)/i.test(sql))).toBe(false);
    expect(writes.some(({ sql, bindings }) => sql.includes('INSERT INTO audit_logs') &&
      bindings.some((value) => typeof value === 'string' && value.includes(replacement)))).toBe(false);
  });

  it('stages the new webhook secret, preserves the active secret until a passing test is confirmed, and exposes only a fingerprint afterward', async () => {
    const { env, application, writes } = await rotationEnv();
    const issued = await rotateApplicationWebhookSecret(
      adminRequest(`/api/v1/admin/applications/${appId}/webhook-secret-rotation`), env, appId, 'req_issue_whsecret',
    );
    const issuedBody = await issued.json() as {
      credentials: { webhook_secret: string };
      rotation: { status: string; fingerprint: string };
    };
    const candidate = issuedBody.credentials.webhook_secret;
    const oldCiphertext = application.webhook_secret_ciphertext;

    expect(issued.status).toBe(201);
    expect(candidate).toMatch(/^cgs_whsec_/);
    expect(issuedBody.rotation.status).toBe('STAGED');
    expect(issuedBody.rotation.fingerprint).toBe((await hmacHex(candidate, 'quranku-cgs-webhook')).slice(0, 8));
    expect(await decryptSecret(application.webhook_secret_pending_ciphertext!, encryptionKey)).toBe(candidate);
    expect(application.webhook_secret_ciphertext).toBe(oldCiphertext);

    await expect(confirmApplicationWebhookSecretRotation(
      adminRequest(`/api/v1/admin/applications/${appId}/webhook-secret-rotation/confirm`), env, appId, 'req_confirm_unverified',
    )).rejects.toMatchObject({ code: 'webhook_secret_rotation_not_verified' });
    expect(application.webhook_secret_ciphertext).toBe(oldCiphertext);

    const verifiedAt = new Date().toISOString();
    application.webhook_secret_pending_last_tested_at = verifiedAt;
    application.webhook_secret_pending_verified_at = verifiedAt;
    application.webhook_secret_pending_last_test_http_status = 200;
    const confirmed = await confirmApplicationWebhookSecretRotation(
      adminRequest(`/api/v1/admin/applications/${appId}/webhook-secret-rotation/confirm`), env, appId, 'req_confirm_whsecret',
    );
    const confirmedBody = await confirmed.json() as { webhook_secret_rotation: { status: string; fingerprint: string } };
    expect(confirmed.status).toBe(200);
    expect(confirmedBody.webhook_secret_rotation).toMatchObject({
      status: 'CONFIRMED',
      fingerprint: issuedBody.rotation.fingerprint,
    });
    expect(await decryptSecret(application.webhook_secret_ciphertext, encryptionKey)).toBe(candidate);
    expect(application.webhook_secret_pending_ciphertext).toBeNull();
    expect(writes.some(({ sql }) => /DELETE\s+FROM\s+(applications|orders|payments|webhook_deliveries)/i.test(sql))).toBe(false);
    expect(writes.some(({ sql, bindings }) => sql.includes('INSERT INTO audit_logs') &&
      bindings.some((value) => typeof value === 'string' && value.includes(candidate)))).toBe(false);
  });
});
