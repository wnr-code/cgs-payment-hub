import { describe, expect, it } from 'vitest';
import { getCheckoutInfo } from '../../src/worker/payments';
import type { Env } from '../../src/worker/types';

const checkoutTokenSecret = 'checkout-token-secret-that-is-at-least-32-chars';

function checkoutEnv(instructions: Record<string, unknown>) {
  const env = {
    CHECKOUT_TOKEN_SECRET: checkoutTokenSecret,
    'bin-pay': {
      prepare() {
        return {
          bind() {
            return this;
          },
          async first() {
            return {
              payment_id: 'pay_123',
              order_id: 'ord_123',
              reference_code: 'QRN-ABC123DEFG',
              amount: 5000,
              requested_amount: 1500,
              currency: 'IDR',
              status: 'PENDING',
              expires_at: '2027-01-01T00:00:00.000Z',
              created_at: '2026-12-09T00:00:00.000Z',
              paid_at: null,
              instructions_json: JSON.stringify(instructions),
              description: 'Test checkout',
              return_url: 'https://quran.cgs.my.id/payment-return',
              application_name: 'Quran Digital',
            };
          },
        };
      },
    },
  } as unknown as Env;
  return env;
}

describe('public checkout response', () => {
  it('never returns an old provider checkout URL and exposes the return URL for the paid flow', async () => {
    const result = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      payment_method: 'qris',
      payment_method_label: 'QRIS',
      units: 1,
      unit_price: 5000,
      requested_amount: 1500,
      amount: 5000,
      total_price: 5200,
      checkout_url: 'https://trakteer.id/payment-status/should-not-leak',
      qr_string: '000201payload',
    }), 'checkout-token');

    expect(result).toMatchObject({
      amount: 5000,
      requested_amount: 1500,
      return_url: 'https://quran.cgs.my.id/payment-return',
      provider_checkout_ready: true,
      payment_instructions: {
        checkout_url: null,
        qr_string: '000201payload',
      },
    });
    expect(JSON.stringify(result)).not.toContain('should-not-leak');
  });
});
