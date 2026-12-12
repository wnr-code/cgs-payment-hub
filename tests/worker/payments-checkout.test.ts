import { describe, expect, it } from 'vitest';
import { getCheckoutInfo, PUBLIC_SUPPORT_APPLICATION_ID } from '../../src/worker/payments';
import { makeQrisPayload } from '../helpers/qris';
import type { Env } from '../../src/worker/types';

const checkoutTokenSecret = 'checkout-token-secret-that-is-at-least-32-chars';

function checkoutEnv(
  instructions: Record<string, unknown>,
  websiteUrl: string | null = null,
  options: { status?: string; expiresAt?: string; statusAfterExpiry?: string; paidAtAfterExpiry?: string; amount?: number; requestedAmount?: number; applicationId?: string } = {},
) {
  let currentStatus = options.status ?? 'PENDING';
  let currentPaidAt: string | null = null;
  const database = {
    prepare(sql: string) {
      return {
        bind() {
          return this;
        },
        async first() {
          if (sql.includes('SELECT status, paid_at FROM payments WHERE id = ? LIMIT 1')) {
            return { status: currentStatus, paid_at: currentPaidAt };
          }
          return {
            payment_id: 'pay_123',
            order_id: 'ord_123',
            reference_code: 'QRN-ABC123DEFG',
            amount: options.amount ?? 2000,
            requested_amount: options.requestedAmount ?? 1500,
            currency: 'IDR',
            status: options.status ?? 'PENDING',
            expires_at: options.expiresAt ?? '2027-01-01T00:00:00.000Z',
            created_at: '2026-12-09T00:00:00.000Z',
            paid_at: currentPaidAt,
            instructions_json: JSON.stringify(instructions),
            description: 'Test checkout',
            return_url: 'https://quran.cgs.my.id/payment-return',
            application_id: options.applicationId ?? 'app_quran',
            application_website_url: websiteUrl,
            application_updated_at: '2026-12-09T00:00:00.000Z',
            application_name: 'Quran Digital',
          };
        },
      };
    },
    async batch() {
      currentStatus = options.statusAfterExpiry ?? 'EXPIRED';
      if (currentStatus === 'PAID') currentPaidAt = options.paidAtAfterExpiry ?? new Date().toISOString();
      return [];
    },
  };
  const env = {
    CHECKOUT_TOKEN_SECRET: checkoutTokenSecret,
    'bin-pay': database,
  } as unknown as Env;
  return env;
}

describe('public checkout response', () => {
  it('never returns an old provider checkout URL and exposes the return URL for the paid flow', async () => {
    const result = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      payment_method: 'qris',
      payment_method_label: 'QRIS',
      units: 2,
      unit_price: 1000,
      requested_amount: 1500,
      amount: 2000,
      total_price: 2100,
      checkout_url: 'https://trakteer.id/payment-status/should-not-leak',
      qr_string: '000201payload',
    }), 'checkout-token');

    expect(result).toMatchObject({
      amount: 2000,
      requested_amount: 1500,
      return_url: 'https://quran.cgs.my.id/payment-return',
      provider_checkout_ready: true,
      payment_instructions: {
        checkout_url: null,
        qr_string: '000201payload',
        estimated_fee: 100,
      },
    });
    expect(JSON.stringify(result)).not.toContain('should-not-leak');
  });

  it('exposes the amount encoded in the QR separately from a lower Trakteer fee preview', async () => {
    const result = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      payment_method: 'midtrans-qris',
      payment_method_label: 'QRIS',
      amount: 5040,
      requested_amount: 5040,
      total_price: 5040,
      checkout_url: null,
      qr_string: makeQrisPayload('5292.00'),
    }, null, { amount: 5040, requestedAmount: 5040 }), 'checkout-token');

    expect(result).toMatchObject({
      amount: 5040,
      payment_instructions: {
        amount: 5040,
        total_price: 5040,
        estimated_fee: 0,
        qr_amount: 5292,
      },
    });
  });

  it('fails closed when the default QRIS method has no inline QR session', async () => {
    const gatewayUrl = 'https://app.midtrans.com/snap/v4/redirection/support-not-inline';
    const result = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'midtrans-qris',
      payment_method_label: 'QRIS',
      amount: 5000,
      requested_amount: 5000,
      checkout_url: gatewayUrl,
      qr_string: null,
    }, null, { applicationId: PUBLIC_SUPPORT_APPLICATION_ID }), 'support-checkout-token');

    expect(result).toMatchObject({
      application_id: PUBLIC_SUPPORT_APPLICATION_ID,
      provider_checkout_ready: false,
      payment_instructions: null,
    });
    expect(JSON.stringify(result)).not.toContain('app.midtrans.com');
  });

  it('exposes only exact Midtrans Snap redirection URLs for public Support and keeps them pending', async () => {
    const gatewayUrl = 'https://app.midtrans.com/snap/v4/redirection/bca-va-session';
    const valid = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'bca_va',
      payment_method_label: 'BCA Virtual Account',
      payment_method_group: 'Virtual Account',
      amount: 5000,
      requested_amount: 5000,
      checkout_url: gatewayUrl,
      qr_string: null,
    }, null, { applicationId: PUBLIC_SUPPORT_APPLICATION_ID }), 'support-bca-va-token');
    const unsafePath = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'bca_va',
      payment_method_label: 'BCA Virtual Account',
      payment_method_group: 'Virtual Account',
      amount: 5000,
      requested_amount: 5000,
      checkout_url: 'https://app.midtrans.com/payment-status/order-123',
      qr_string: null,
    }, null, { applicationId: PUBLIC_SUPPORT_APPLICATION_ID }), 'support-bca-va-unsafe-path-token');
    const blocked = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'bca_va',
      payment_method_label: 'BCA Virtual Account',
      payment_method_group: 'Virtual Account',
      amount: 5000,
      requested_amount: 5000,
      checkout_url: 'https://evil.example/collect',
      qr_string: null,
    }, null, { applicationId: PUBLIC_SUPPORT_APPLICATION_ID }), 'support-bca-va-blocked-token');

    expect(valid).toMatchObject({
      application_id: PUBLIC_SUPPORT_APPLICATION_ID,
      status: 'PENDING',
      provider_checkout_ready: true,
      payment_instructions: {
        payment_method: 'bca_va',
        checkout_url: gatewayUrl,
        qr_string: null,
      },
    });
    for (const invalid of [unsafePath, blocked]) {
      expect(invalid).toMatchObject({
        status: 'PENDING',
        provider_checkout_ready: false,
        payment_instructions: null,
      });
    }
    expect(JSON.stringify(unsafePath)).not.toContain('payment-status');
    expect(JSON.stringify(blocked)).not.toContain('evil.example');
  });

  it('returns the validated Snap URL to tokenized Support checkout without requiring a Worker client key', async () => {
    const gatewayUrl = 'https://app.midtrans.com/snap/v4/redirection/snap-bank-session#/bank-transfer/other-va';
    const support = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'bank_transfer',
      payment_method_label: 'Bank Transfer',
      payment_method_group: 'Bank Transfer',
      amount: 5000,
      requested_amount: 5000,
      checkout_url: gatewayUrl,
      qr_string: null,
    }, null, { applicationId: PUBLIC_SUPPORT_APPLICATION_ID }), 'support-bank-checkout-token');

    expect(support).toMatchObject({
      application_id: PUBLIC_SUPPORT_APPLICATION_ID,
      status: 'PENDING',
      provider_checkout_ready: true,
      payment_instructions: { checkout_url: gatewayUrl, qr_string: null },
    });
    expect(support).not.toHaveProperty('midtrans_snap');
  });

  it('returns only exact allowlisted gateway URLs for a pending non-QRIS checkout', async () => {
    const gatewayUrl = 'https://app.midtrans.com/snap/v4/redirection/snap-gopay-test';
    const allowed = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'gopay',
      payment_method_label: 'GoPay',
      amount: 2000,
      requested_amount: 2000,
      total_price: 2050,
      checkout_url: gatewayUrl,
      qr_string: null,
    }), 'checkout-token');
    const blocked = await getCheckoutInfo(checkoutEnv({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'gopay',
      payment_method_label: 'GoPay',
      amount: 2000,
      requested_amount: 2000,
      total_price: 2050,
      checkout_url: 'https://evil.example/collect',
      qr_string: null,
    }), 'checkout-token');

    expect(allowed).toMatchObject({
      provider_checkout_ready: true,
      payment_instructions: { payment_method: 'gopay', checkout_url: gatewayUrl, qr_string: null },
    });
    expect(blocked).toMatchObject({
      provider_checkout_ready: false,
      payment_instructions: { checkout_url: null, qr_string: null },
    });
  });

  it('returns the committed PAID state when settlement wins a race with checkout expiry', async () => {
    const result = await getCheckoutInfo(checkoutEnv(
      { provider: 'trakteer', qr_string: '000201payload' },
      null,
      {
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        statusAfterExpiry: 'PAID',
        paidAtAfterExpiry: '2026-12-09T04:40:00.000Z',
      },
    ), 'checkout-token');

    expect(result).toMatchObject({
      status: 'PAID',
      paid_at: '2026-12-09T04:40:00.000Z',
    });
  });

  it('returns a versioned same-origin icon URL only when the app configured a website', async () => {
    const instructions = { provider: 'trakteer' };
    const configured = await getCheckoutInfo(checkoutEnv(instructions, 'https://quran.cgs.my.id'), 'checkout-token');
    const optionalFallback = await getCheckoutInfo(checkoutEnv(instructions), 'checkout-token');

    expect(configured.application_icon_url).toBe('/api/v1/public/applications/app_quran/icon?v=2026-12-09T00%3A00%3A00.000Z');
    expect(optionalFallback.application_icon_url).toBeNull();
  });

  it('uses the Bridge CGS Pay logo on Support Developers checkout without a configured website icon', async () => {
    const result = await getCheckoutInfo(checkoutEnv({ provider: 'trakteer' }, null, {
      applicationId: PUBLIC_SUPPORT_APPLICATION_ID,
    }), 'checkout-token');

    expect(result.application_icon_url).toBe('/bridge-cgspay-logo.png');
  });
});
