import { describe, expect, it } from 'vitest';
import type { Env } from '../../src/worker/types';
import { encryptSecret, hmacHex } from '../../src/worker/crypto';
import { handleTrakteerWebhook, verifyTrakteerWebhookAuthentication } from '../../src/worker/webhooks';

const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));

describe('Trakteer webhook authentication and settlement policy', () => {
  it('authenticates shared tokens only as receipt credentials and normalized raw-body HMAC as signatures', async () => {
    const secret = 's'.repeat(32);
    const rawBody = '{"id":"evt"}';
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Webhook-Token': secret }), rawBody, secret,
    )).resolves.toBe('shared-token');

    const signature = await hmacHex(secret, rawBody);
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Trakteer-Signature': `sha256=${signature}` }), rawBody, secret,
    )).resolves.toBe('hmac-sha256');
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Webhook-Token': secret, 'X-Trakteer-Signature': signature }), rawBody, secret,
    )).rejects.toMatchObject({ code: 'provider_auth_required' });
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Webhook-Token': 'wrong' }), rawBody, secret,
    )).rejects.toMatchObject({ code: 'invalid_provider_token' });
  });

  it('acknowledges native shared-token events without reading a payment or marking it PAID', async () => {
    const secret = 't'.repeat(32);
    const secretCiphertext = await encryptSecret(secret, encryptionKey);
    const queries: string[] = [];
    const database = {
      prepare(query: string) {
        queries.push(query);
        return {
          async first() {
            return { id: 'prov_trakteer_primary', secret_ciphertext: secretCiphertext, is_active: 1 };
          },
        };
      },
    } as unknown as D1Database;
    const request = new Request('https://pay.cgs.my.id/api/v1/webhooks/trakteer', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Webhook-Token': secret },
      body: JSON.stringify({
        transaction_id: 'trx-9001',
        supporter_message: 'Pembayaran [CGSABC123DEFG]',
        price: 15_000,
        currency: 'IDR',
        status: 'SUCCESS',
      }),
    });

    const response = await handleTrakteerWebhook(
      request,
      { 'bin-pay': database, CREDENTIALS_ENCRYPTION_KEY: encryptionKey } as unknown as Env,
      {} as ExecutionContext,
      'req_test',
    );

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      received: true,
      accepted: false,
      verified: false,
      disposition: 'SIGNATURE_REQUIRED',
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('FROM provider_accounts');
  });
});
