import { describe, expect, it } from 'vitest';
import { configureTrakteerConnector } from '../../src/worker/admin';
import { decryptTrakteerConnectorSecrets } from '../../src/worker/trakteer-secrets';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-test-key-that-is-longer-than-32-characters';
const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(11)));

function connectorEnv() {
  let storedCiphertext: string | null = null;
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
            if (sql.includes('SELECT id, display_name, status FROM admin_users')) {
              return { id: 'adm_test', display_name: 'CGS Admin', status: 'ACTIVE' } as T;
            }
            if (sql.includes('SELECT creator_user_id, secret_ciphertext FROM provider_accounts')) return null;
            return null;
          },
          async run() {
            if (sql.includes('INSERT INTO provider_accounts')) storedCiphertext = String(bindings[3]);
            return { success: true, meta: { changes: 1 } };
          },
        };
        return statement;
      },
    },
  } as unknown as Env;
  return { env, getStoredCiphertext: () => storedCiphertext };
}

describe('Trakteer connector credentials', () => {
  it('stores opaque credentials byte-for-byte without exposing them in the response', async () => {
    const { env, getStoredCiphertext } = connectorEnv();
    const nativeToken = '  native-token-with-significant-spaces  ';
    const adapterSecret = '  adapter-secret-with-significant-spaces-0123456789  ';
    const response = await configureTrakteerConnector(
      new Request('https://pay.cgs.my.id/api/v1/admin/providers/trakteer', {
        method: 'PUT',
        headers: { 'x-admin-key': adminKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          creator_user_id: 'creator-test-id',
          native_webhook_token: nativeToken,
          adapter_hmac_secret: adapterSecret,
        }),
      }),
      env,
      'req_connector_secrets',
    );
    const payload = await response.json() as Record<string, unknown>;
    const ciphertext = getStoredCiphertext();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({ configured: true, native_webhook_token_configured: true });
    expect(JSON.stringify(payload)).not.toContain(nativeToken);
    expect(JSON.stringify(payload)).not.toContain(adapterSecret);
    expect(ciphertext).toBeTruthy();
    await expect(decryptTrakteerConnectorSecrets(ciphertext as string, encryptionKey)).resolves.toEqual({
      hmacSecret: adapterSecret,
      nativeWebhookToken: nativeToken,
    });
  });
});
