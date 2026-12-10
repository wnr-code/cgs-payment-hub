import { describe, expect, it } from 'vitest';
import type { Env } from '../../src/worker/types';
import { encryptSecret, hmacHex } from '../../src/worker/crypto';
import { decryptTrakteerConnectorSecrets, encryptTrakteerConnectorSecrets, type TrakteerConnectorSecrets } from '../../src/worker/trakteer-secrets';
import { handleTrakteerWebhook, verifyTrakteerWebhookAuthentication, verifyTrakteerWebhookSignature } from '../../src/worker/webhooks';

const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));

function databaseFor(ciphertext: string) {
  const queries: string[] = [];
  const database = {
    prepare(query: string) {
      queries.push(query);
      return {
        async first() {
          return { id: 'prov_trakteer_primary', secret_ciphertext: ciphertext, is_active: 1 };
        },
      };
    },
  } as unknown as D1Database;
  return { database, queries };
}

function nativeTestRequest(token: string) {
  return new Request('https://pay.cgs.my.id/api/v1/webhooks/trakteer', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Webhook-Token': token },
    body: JSON.stringify({
      transaction_id: 'trx-9001',
      supporter_message: 'Pembayaran [CGSABC123DEFG]',
      price: 15_000,
      currency: 'IDR',
      status: 'SUCCESS',
    }),
  });
}

describe('Trakteer webhook authentication and settlement policy', () => {
  it('verifies HMAC with the signing secret and keeps it separate from the native token', async () => {
    const secrets: TrakteerConnectorSecrets = {
      hmacSecret: 's'.repeat(31),
      nativeWebhookToken: 'n'.repeat(31),
    };
    const rawBody = '{"id":"evt"}';
    const signature = await hmacHex(secrets.hmacSecret, rawBody, 31);

    await expect(hmacHex(secrets.hmacSecret, rawBody)).rejects.toThrow('at least 32 characters');
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Trakteer-Signature': `sha256=${signature}` }), rawBody, secrets,
    )).resolves.toBe('hmac-sha256');
    await expect(verifyTrakteerWebhookSignature(
      new Headers({ 'X-Trakteer-Signature': `sha256=${signature}` }), rawBody, secrets.hmacSecret,
    )).resolves.toBeUndefined();
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Trakteer-Signature': '0'.repeat(64) }), rawBody, secrets,
    )).rejects.toMatchObject({ code: 'invalid_provider_signature' });
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Trakteer-Signature': signature, 'X-Webhook-Token': secrets.nativeWebhookToken }), rawBody, secrets,
    )).rejects.toMatchObject({ code: 'provider_auth_required' });
  });

  it('prefers the Worker TRAKTEER_WEBHOOK_TOKEN for native ingress and does not need a D1 lookup', async () => {
    const token = 'n'.repeat(31);
    const database = {
      prepare() {
        throw new Error('Worker-secret ingress should not read D1.');
      },
    } as unknown as D1Database;
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: token } as unknown as Env;

    const response = await handleTrakteerWebhook(
      nativeTestRequest(token), env, {} as ExecutionContext, 'req_worker_secret',
    );

    expect(response.status).toBe(202);
    await expect(handleTrakteerWebhook(
      nativeTestRequest('wrong-token'), env, {} as ExecutionContext, 'req_bad_worker_secret',
    )).rejects.toMatchObject({ code: 'invalid_provider_token' });
  });

  it('accepts only the configured native token for acknowledgment, without settling or writing events', async () => {
    const secrets: TrakteerConnectorSecrets = {
      hmacSecret: 'h'.repeat(31),
      nativeWebhookToken: 'n'.repeat(31),
    };
    const ciphertext = await encryptTrakteerConnectorSecrets(secrets, encryptionKey);
    const { database, queries } = databaseFor(ciphertext);

    await expect(handleTrakteerWebhook(
      nativeTestRequest('wrong-token'),
      { 'bin-pay': database, CREDENTIALS_ENCRYPTION_KEY: encryptionKey } as unknown as Env,
      {} as ExecutionContext,
      'req_wrong_token',
    )).rejects.toMatchObject({ code: 'invalid_provider_token' });

    const response = await handleTrakteerWebhook(
      nativeTestRequest(secrets.nativeWebhookToken),
      { 'bin-pay': database, CREDENTIALS_ENCRYPTION_KEY: encryptionKey } as unknown as Env,
      {} as ExecutionContext,
      'req_valid_token',
    );

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      received: true,
      accepted: false,
      verified: false,
      disposition: 'SIGNATURE_REQUIRED',
    });
    expect(queries).toHaveLength(2);
    expect(queries.every((query) => query.includes('FROM provider_accounts'))).toBe(true);
  });

  it('reads legacy encrypted secrets as both credentials until they are explicitly separated', async () => {
    const legacySecret = 'legacy-shared-secret'.repeat(2);
    const ciphertext = await encryptSecret(legacySecret, encryptionKey);

    await expect(decryptTrakteerConnectorSecrets(ciphertext, encryptionKey)).resolves.toEqual({
      hmacSecret: legacySecret,
      nativeWebhookToken: legacySecret,
    });
  });
});
