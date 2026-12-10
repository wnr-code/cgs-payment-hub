import { describe, expect, it } from 'vitest';
import type { Env } from '../../src/worker/types';
import { hmacHex } from '../../src/worker/crypto';
import { handleTrakteerWebhook, verifyTrakteerWebhookSignature } from '../../src/worker/webhooks';

describe('Trakteer webhook authentication and settlement policy', () => {
  it('requires a valid raw-body HMAC signature for normalized settlement events', async () => {
    const secret = 's'.repeat(32);
    const rawBody = '{"id":"evt"}';
    const signature = await hmacHex(secret, rawBody);

    await expect(verifyTrakteerWebhookSignature(
      new Headers({ 'X-Trakteer-Signature': `sha256=${signature}` }), rawBody, secret,
    )).resolves.toBeUndefined();
    await expect(verifyTrakteerWebhookSignature(
      new Headers({ 'X-Trakteer-Signature': '0'.repeat(64) }), rawBody, secret,
    )).rejects.toMatchObject({ code: 'invalid_provider_signature' });
    await expect(verifyTrakteerWebhookSignature(
      new Headers({ 'X-Webhook-Token': secret }), rawBody, secret,
    )).rejects.toMatchObject({ code: 'provider_signature_required' });
    await expect(verifyTrakteerWebhookSignature(
      new Headers({ 'X-Webhook-Token': secret, 'X-Trakteer-Signature': signature }), rawBody, secret,
    )).rejects.toMatchObject({ code: 'provider_signature_required' });
  });

  it('acknowledges native shared-token tests with 202 regardless of token value and never reads D1', async () => {
    const database = {
      prepare() {
        throw new Error('Native shared-token acknowledgment must not access D1.');
      },
    } as unknown as D1Database;
    const request = new Request('https://pay.cgs.my.id/api/v1/webhooks/trakteer', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Webhook-Token': 'the-native-token' },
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
      { 'bin-pay': database } as unknown as Env,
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
  });
});
