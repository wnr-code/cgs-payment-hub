import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../src/worker/types';

const trakteerMocks = vi.hoisted(() => ({
  getSupportedTrakteerMethod: vi.fn(),
  getTrakteerUnitPrice: vi.fn(),
  createTrakteerSession: vi.fn(),
}));

vi.mock('../../src/worker/trakteer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/worker/trakteer')>();
  return {
    ...actual,
    getSupportedTrakteerMethod: trakteerMocks.getSupportedTrakteerMethod,
    getTrakteerUnitPrice: trakteerMocks.getTrakteerUnitPrice,
    createTrakteerSession: trakteerMocks.createTrakteerSession,
  };
});

import { createPayment, createPaymentForApp } from '../../src/worker/payments';

const apiKey = `cgs_live_test_${'a'.repeat(36)}`;
const checkoutSecret = 'checkout-create-test-secret-long-enough-for-hmac';
const method = { id: 'qris', label: 'QRIS', gateway: 'midtrans', group_label: 'QRIS', min_price: 1000, max_price: null };
const gopayMethod = { id: 'gopay', label: 'GoPay', gateway: 'midtrans', min_price: 1000, max_price: null };

function paymentCreationEnv(rateLimitChanges = 1) {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const state: {
    idempotency: { request_hash: string; order_id: string; payment_id: string; created_at: string; expires_at: string } | null;
    order: Record<string, unknown> | null;
    payment: Record<string, unknown> | null;
  } = { idempotency: null, order: null, payment: null };

  const database = {
    prepare(sql: string) {
      let bindings: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) {
          bindings = values;
          return statement;
        },
        async first<T>() {
          queries.push({ sql, bindings });
          if (sql.includes('FROM application_credentials c')) {
            return { credential_id: 'cred_test', app_id: 'app_test', app_name: 'Quran Digital' } as T;
          }
          if (sql.includes('SELECT request_hash, order_id, payment_id FROM idempotency_records')) {
            return state.idempotency && state.idempotency.expires_at > String(bindings[2])
              ? state.idempotency as T
              : null;
          }
          if (sql.includes('SELECT id FROM orders WHERE app_id = ? AND external_reference')) {
            const matches = state.order?.app_id === bindings[0] && state.order?.external_reference === bindings[1];
            return matches ? { id: state.order?.id } as T : null;
          }
          if (sql.includes('FROM provider_accounts p')) {
            const supportApp = bindings[0] === 'app_support_developers';
            return {
              id: 'prov_trakteer_primary',
              creator_user_id: 'creator-test-id',
              prefix: supportApp ? 'SUP' : 'QRN',
              webhook_url: supportApp ? null : 'https://quran.cgs.my.id/api/payment-webhook',
            } as T;
          }
          if (sql.includes('SELECT request_hash, payment_id FROM idempotency_records')) {
            return state.idempotency as T | null;
          }
          if (sql.includes('FROM payments p') && sql.includes('JOIN applications a')) {
            return state.payment as T | null;
          }
          return null;
        },
        async run() {
          queries.push({ sql, bindings });
          if (sql.includes('INSERT INTO idempotency_records')) {
            const insertedRecord = {
              request_hash: String(bindings[2]),
              order_id: String(bindings[3]),
              payment_id: String(bindings[4]),
              created_at: String(bindings[5]),
              expires_at: String(bindings[6]),
            };
            if (!state.idempotency || state.idempotency.expires_at <= insertedRecord.created_at) {
              state.idempotency = insertedRecord;
            }
          } else if (sql.includes('INSERT INTO orders')) {
            state.order = {
              id: bindings[0], app_id: bindings[1], external_reference: bindings[2],
              reference_code: bindings[3], amount: bindings[4], currency: bindings[5], status: 'PENDING',
            };
          } else if (sql.includes('INSERT INTO payments')) {
            state.payment = {
              id: bindings[0], order_id: bindings[1], app_id: bindings[2], reference_code: bindings[3],
              amount: bindings[4], requested_amount: bindings[5], currency: bindings[6], status: 'PENDING',
              checkout_token_hash: bindings[7], provider_account_id: bindings[8], expires_at: bindings[9],
              created_at: bindings[10], updated_at: bindings[11], paid_at: null, provider_reference: null,
              instructions_json: null, order_description: 'Test payment',
              external_reference: bindings[2], return_url: null, app_name: 'Quran Digital',
            };
          } else if (sql.includes('UPDATE payments SET instructions_json')) {
            if (state.payment) state.payment.instructions_json = bindings[0];
          }
          const changes = sql.includes('INSERT INTO public_support_rate_limits') ? rateLimitChanges : 1;
          return { success: true, meta: { changes } };
        },
      };
      return statement;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      for (const statement of statements) await statement.run();
      return [];
    },
  } as unknown as D1Database;

  // The batch statements are captured and applied by this wrapper so the test
  // can assert the exact requested and charged amounts written to D1.
  const env = {
    'bin-pay': database,
    CHECKOUT_TOKEN_SECRET: checkoutSecret,
    ENVIRONMENT: 'development',
  } as unknown as Env;
  return { env, queries, state };
}

function paymentRequest(idempotencyKey: string, amount: number, externalReference?: string): Request {
  return new Request('https://pay.cgs.my.id/api/v1/payments/create', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'idempotency-key': idempotencyKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      amount,
      currency: 'IDR',
      payment_method: 'qris',
      ...(externalReference ? { external_reference: externalReference } : {}),
    }),
  });
}

function publicSupportPaymentRequest(idempotencyKey: string, body: Record<string, unknown>): Request {
  return new Request('https://pay.cgs.my.id/api/v1/public/support/payments', {
    method: 'POST',
    headers: {
      'idempotency-key': idempotencyKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

describe('payment creation and explicit rounding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    trakteerMocks.getSupportedTrakteerMethod.mockResolvedValue(method);
    trakteerMocks.getTrakteerUnitPrice.mockResolvedValue(1000);
    trakteerMocks.createTrakteerSession.mockResolvedValue({
      provider: 'trakteer',
      payment_method: 'qris',
      payment_method_label: 'QRIS',
      units: 1,
      unit_price: 1000,
      requested_amount: 500,
      amount: 1000,
      total_price: 1200,
      checkout_url: null,
      qr_string: '000201synthetic-qr',
    });
  });

  it('replays identical requests and conflicts on changed payloads during the retention window', async () => {
    const { env } = paymentCreationEnv();
    const first = await createPayment(paymentRequest('idem-replay-key-1', 1000), env);
    const retry = await createPayment(paymentRequest('idem-replay-key-1', 1000), env);
    const firstPayload = await first.json() as Record<string, unknown>;
    const retryPayload = await retry.json() as Record<string, unknown>;

    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retryPayload.payment_id).toBe(firstPayload.payment_id);
    await expect(createPayment(paymentRequest('idem-replay-key-1', 2000), env))
      .rejects.toMatchObject({ code: 'idempotency_conflict' });
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledTimes(1);
  });

  it('reclaims an idempotency key after its 48-hour expiry', async () => {
    const { env, state } = paymentCreationEnv();
    const first = await createPayment(paymentRequest('idem-expired-key-1', 1000), env);
    const firstPayload = await first.json() as Record<string, unknown>;
    expect(first.status).toBe(201);

    if (!state.idempotency) throw new Error('Expected the first idempotency record to be stored.');
    const originalHash = state.idempotency.request_hash;
    expect(Date.parse(state.idempotency.expires_at) - Date.parse(state.idempotency.created_at))
      .toBe(48 * 60 * 60 * 1000);
    state.idempotency.expires_at = new Date(Date.now() - 1000).toISOString();
    const replacement = await createPayment(paymentRequest('idem-expired-key-1', 2000), env);
    const replacementPayload = await replacement.json() as Record<string, unknown>;

    expect(replacement.status).toBe(201);
    expect(replacementPayload.payment_id).not.toBe(firstPayload.payment_id);
    expect(state.idempotency?.request_hash).not.toBe(originalHash);
    expect(Date.parse(state.idempotency?.expires_at ?? '')).toBeGreaterThan(Date.now());
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledTimes(2);
  });

  it('keeps external references unique after an idempotency key expires', async () => {
    const { env, state } = paymentCreationEnv();
    const first = await createPayment(paymentRequest('idem-external-key-1', 1000, 'merchant-order-1'), env);
    expect(first.status).toBe(201);
    if (!state.idempotency) throw new Error('Expected the first idempotency record to be stored.');
    state.idempotency.expires_at = new Date(Date.now() - 1000).toISOString();

    await expect(createPayment(paymentRequest('idem-external-key-1', 2000, 'merchant-order-1'), env))
      .rejects.toMatchObject({ code: 'external_reference_conflict' });
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledTimes(1);
  });

  it('rounds Rp500 only to Rp1,000, records both amounts, and returns CGS checkout only', async () => {
    const { env, queries, state } = paymentCreationEnv();
    const response = await createPayment(
      new Request('https://pay.cgs.my.id/api/v1/payments/create', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'idempotency-key': 'order-key-500',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          amount: 500,
          currency: 'IDR',
          payment_method: 'qris',
          rounding: 'up',
          external_reference: 'ORDER-500',
        }),
      }),
      env,
      'request-create-500',
    );
    const payload = await response.json() as Record<string, unknown> & {
      payment_instructions: Record<string, unknown>;
    };

    expect(response.status).toBe(201);
    expect(state.order).toMatchObject({ amount: 1000, currency: 'IDR', status: 'PENDING' });
    expect(state.payment).toMatchObject({
      amount: 1000,
      requested_amount: 500,
      currency: 'IDR',
      status: 'PENDING',
    });
    expect(JSON.parse(String(state.payment?.instructions_json))).toMatchObject({
      requested_amount: 500,
      amount: 1000,
      units: 1,
      unit_price: 1000,
    });
    const paymentInsert = queries.find(({ sql }) => sql.includes('INSERT INTO payments'));
    expect(paymentInsert?.bindings[4]).toBe(1000);
    expect(paymentInsert?.bindings[5]).toBe(500);
    expect(payload).toMatchObject({
      amount: 1000,
      requested_amount: 500,
      currency: 'IDR',
      status: 'PENDING',
      provider_checkout_ready: true,
      payment_instructions: { checkout_url: null, qr_string: '000201synthetic-qr' },
    });
    expect(payload.checkout_url).toMatch(/^https:\/\/pay\.cgs\.my\.id\/checkout\//);
    expect(JSON.stringify(payload)).not.toContain('trakteer.id');
    expect(trakteerMocks.getSupportedTrakteerMethod).toHaveBeenCalledWith('qris', 'request-create-500');
    expect(trakteerMocks.getTrakteerUnitPrice).toHaveBeenCalledWith('creator-test-id', 'request-create-500');
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledWith(expect.objectContaining({
      requestedAmount: 500,
      plan: { units: 1, amount: 1000, requested_amount: 500, unit_price: 1000 },
    }), 'request-create-500');
  });

  it('creates a non-QRIS GoPay checkout through a trusted hosted Midtrans URL', async () => {
    const { env, state } = paymentCreationEnv();
    const gatewayCheckoutUrl = 'https://app.midtrans.com/snap/v4/redirection/snap-gopay-test';
    trakteerMocks.getSupportedTrakteerMethod.mockResolvedValueOnce(gopayMethod);
    trakteerMocks.createTrakteerSession.mockResolvedValueOnce({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'gopay',
      payment_method_label: 'GoPay',
      units: 1,
      unit_price: 1000,
      requested_amount: 1000,
      amount: 1000,
      total_price: 1050,
      estimated_fee: 50,
      checkout_url: gatewayCheckoutUrl,
      qr_string: null,
    });

    const response = await createPayment(
      new Request('https://pay.cgs.my.id/api/v1/payments/create', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'idempotency-key': 'order-key-gopay-1',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          amount: 1000,
          currency: 'IDR',
          payment_method: 'gopay',
        }),
      }),
      env,
      'request-create-gopay',
    );
    const payload = await response.json() as Record<string, unknown> & {
      payment_instructions: Record<string, unknown>;
    };

    expect(response.status).toBe(201);
    expect(state.payment).toMatchObject({ amount: 1000, status: 'PENDING' });
    expect(payload).toMatchObject({
      status: 'PENDING',
      provider_checkout_ready: true,
      payment_instructions: {
        provider: 'trakteer',
        gateway: 'midtrans',
        payment_method: 'gopay',
        checkout_url: gatewayCheckoutUrl,
        qr_string: null,
      },
    });
    expect(payload.checkout_url).toMatch(/^https:\/\/pay\.cgs\.my\.id\/checkout\//);
    expect(trakteerMocks.getSupportedTrakteerMethod).toHaveBeenCalledWith('gopay', 'request-create-gopay');
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledWith(expect.objectContaining({
      paymentMethod: 'gopay',
      phone: null,
    }), 'request-create-gopay');
  });

  it('fails closed when a non-QRIS session has only an untrusted or Trakteer-hosted link', async () => {
    const { env, state } = paymentCreationEnv();
    trakteerMocks.createTrakteerSession.mockResolvedValueOnce({
      provider: 'trakteer',
      gateway: 'xendit',
      payment_method: 'qris',
      payment_method_label: 'QRIS',
      units: 1,
      unit_price: 1000,
      requested_amount: 1000,
      amount: 1000,
      total_price: null,
      estimated_fee: null,
      checkout_url: 'https://trakteer.id/payment-status/private-order',
      qr_string: null,
    });

    await expect(createPayment(paymentRequest('order-key-unsafe-link', 1000), env))
      .rejects.toMatchObject({ code: 'trakteer_checkout_unavailable', status: 502 });
    expect(state.payment?.instructions_json).toBeNull();
  });

  it('rounds Rp1,500 to Rp2,000 at the creator price of Rp1,000 per unit', async () => {
    const { env, state } = paymentCreationEnv();
    trakteerMocks.createTrakteerSession.mockResolvedValueOnce({
      provider: 'trakteer',
      payment_method: 'qris',
      payment_method_label: 'QRIS',
      units: 2,
      unit_price: 1000,
      requested_amount: 1500,
      amount: 2000,
      total_price: 2100,
      checkout_url: null,
      qr_string: '000201synthetic-qr',
    });

    const response = await createPayment(
      new Request('https://pay.cgs.my.id/api/v1/payments/create', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'idempotency-key': 'order-key-1500',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ amount: 1500, currency: 'IDR', payment_method: 'qris', rounding: 'up' }),
      }),
      env,
    );
    const payload = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(201);
    expect(state.order).toMatchObject({ amount: 2000, status: 'PENDING' });
    expect(state.payment).toMatchObject({ amount: 2000, requested_amount: 1500, status: 'PENDING' });
    expect(payload).toMatchObject({ amount: 2000, requested_amount: 1500, status: 'PENDING' });
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledWith(expect.objectContaining({
      requestedAmount: 1500,
      plan: { units: 2, amount: 2000, requested_amount: 1500, unit_price: 1000 },
    }), undefined);
  });

  it('rejects a zero/free amount without persisting an order or payment', async () => {
    const { env, state } = paymentCreationEnv();
    await expect(createPayment(
      new Request('https://pay.cgs.my.id/api/v1/payments/create', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'idempotency-key': 'order-key-free',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ amount: 0, currency: 'IDR', payment_method: 'qris', rounding: 'up' }),
      }),
      env,
    )).rejects.toMatchObject({ code: 'invalid_amount' });
    expect(state.payment).toBeNull();
    expect(state.order).toBeNull();
  });

  it('does not silently round when the caller omits the explicit rounding mode', async () => {
    const { env, state } = paymentCreationEnv();
    await expect(createPayment(
      new Request('https://pay.cgs.my.id/api/v1/payments/create', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'idempotency-key': 'order-key-no-round',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ amount: 500, currency: 'IDR', payment_method: 'qris' }),
      }),
      env,
    )).rejects.toMatchObject({ code: 'amount_requires_rounding' });
    expect(state.payment).toBeNull();
    expect(state.order).toBeNull();
  });

  it('creates a public support payment only for an exact QRIS unit and returns a CGS checkout URL', async () => {
    const { env, state, queries } = paymentCreationEnv();
    trakteerMocks.getTrakteerUnitPrice.mockResolvedValueOnce(5000);
    trakteerMocks.createTrakteerSession.mockResolvedValueOnce({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'midtrans-qris',
      payment_method_label: 'QRIS',
      units: 1,
      unit_price: 5000,
      requested_amount: 5000,
      amount: 5000,
      total_price: 5200,
      checkout_url: null,
      qr_string: '000201support-inline-qr',
    });

    const response = await createPaymentForApp(
      publicSupportPaymentRequest('support-payment-key-0001', { amount: 5000, currency: 'IDR', payment_method: 'midtrans-qris' }),
      env,
      { appId: 'app_support_developers', appName: 'Support Developers', credentialId: '' },
      'req-public-support',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    );
    const payload = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(201);
    expect(state.order).toMatchObject({ app_id: 'app_support_developers', amount: 5000, status: 'PENDING' });
    expect(state.payment).toMatchObject({ app_id: 'app_support_developers', amount: 5000, requested_amount: 5000, status: 'PENDING' });
    expect(payload).toMatchObject({
      amount: 5000,
      requested_amount: 5000,
      provider_checkout_ready: true,
      payment_instructions: { payment_method: 'midtrans-qris', gateway: 'midtrans', checkout_url: null, qr_string: '000201support-inline-qr' },
    });
    expect(JSON.stringify(payload)).not.toContain('app.midtrans.com');
    expect(String(payload.checkout_url)).toMatch(/^https:\/\/pay\.cgs\.my\.id\/checkout\//);
    expect(queries.some(({ sql }) => sql.includes('INSERT INTO public_support_rate_limits'))).toBe(true);
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledWith(expect.objectContaining({
      creatorUserId: 'creator-test-id',
      paymentMethod: 'midtrans-qris',
      plan: { units: 1, amount: 5000, requested_amount: 5000, unit_price: 5000 },
    }), 'req-public-support');
  });

  it('creates a public Support Developers virtual-account checkout through a verified Midtrans URL', async () => {
    const { env, state } = paymentCreationEnv();
    const virtualAccountMethod = {
      id: 'bca_va', label: 'BCA Virtual Account', gateway: 'midtrans', group_label: 'Virtual Account',
      min_price: 1000, max_price: null,
    };
    trakteerMocks.getSupportedTrakteerMethod.mockResolvedValueOnce(virtualAccountMethod);
    trakteerMocks.getTrakteerUnitPrice.mockResolvedValueOnce(5000);
    trakteerMocks.createTrakteerSession.mockResolvedValueOnce({
      provider: 'trakteer', gateway: 'midtrans', payment_method: 'bca_va',
      payment_method_label: 'BCA Virtual Account', payment_method_group: 'Virtual Account',
      units: 1, unit_price: 5000, requested_amount: 5000, amount: 5000,
      total_price: null, checkout_url: 'https://app.midtrans.com/snap/v4/redirection/bca-va-session', qr_string: null,
    });

    const response = await createPaymentForApp(
      publicSupportPaymentRequest('support-bca-va-key-0001', { amount: 5000, currency: 'IDR', payment_method: 'bca_va' }),
      env,
      { appId: 'app_support_developers', appName: 'Support Developers', credentialId: '' },
      'req-support-bca-va',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    );
    const payload = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(201);
    expect(state.payment).toMatchObject({ app_id: 'app_support_developers', amount: 5000, status: 'PENDING' });
    expect(payload).toMatchObject({
      status: 'PENDING',
      provider_checkout_ready: true,
      payment_instructions: {
        payment_method: 'bca_va', payment_method_label: 'BCA Virtual Account', gateway: 'midtrans',
        payment_method_group: 'Virtual Account',
        checkout_url: 'https://app.midtrans.com/snap/v4/redirection/bca-va-session', qr_string: null,
      },
    });
    expect(JSON.stringify(payload)).not.toContain('trakteer.id');
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledWith(expect.objectContaining({
      paymentMethod: 'bca_va', publicSupport: true, method: virtualAccountMethod,
    }), 'req-support-bca-va');
  });

  it('creates a bank-transfer checkout through the observed Midtrans Snap handoff', async () => {
    const { env } = paymentCreationEnv();
    const bankMethod = {
      id: 'bank_transfer', label: 'Bank Transfer', gateway: 'midtrans', group_label: 'Bank Transfer',
      min_price: 1000, max_price: null,
    };
    trakteerMocks.getSupportedTrakteerMethod.mockResolvedValueOnce(bankMethod);
    trakteerMocks.getTrakteerUnitPrice.mockResolvedValueOnce(5000);
    trakteerMocks.createTrakteerSession.mockResolvedValueOnce({
      provider: 'trakteer', gateway: 'midtrans', payment_method: 'bank_transfer',
      payment_method_label: 'Bank Transfer', payment_method_group: 'Bank Transfer',
      units: 1, unit_price: 5000, requested_amount: 5000, amount: 5000,
      total_price: null, checkout_url: 'https://app.midtrans.com/snap/v4/redirection/bank-transfer-session', qr_string: null,
    });

    const response = await createPaymentForApp(
      publicSupportPaymentRequest('support-bank-transfer-0001', { amount: 5000, currency: 'IDR', payment_method: 'bank_transfer' }),
      env,
      { appId: 'app_support_developers', appName: 'Support Developers', credentialId: '' },
      'req-support-bank-transfer',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    );
    const payload = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(201);
    expect(payload).toMatchObject({
      status: 'PENDING',
      provider_checkout_ready: true,
      payment_instructions: {
        payment_method: 'bank_transfer', gateway: 'midtrans',
        checkout_url: 'https://app.midtrans.com/snap/v4/redirection/bank-transfer-session', qr_string: null,
      },
    });
  });

  it('creates LinkAja through Midtrans Snap without requesting an Xendit-only phone field', async () => {
    const { env } = paymentCreationEnv();
    const linkajaMethod = {
      id: 'linkaja', label: 'LinkAja', gateway: 'midtrans', group_label: 'E-wallet', min_price: 1000, max_price: null,
    };
    trakteerMocks.getSupportedTrakteerMethod.mockResolvedValueOnce(linkajaMethod);
    trakteerMocks.getTrakteerUnitPrice.mockResolvedValueOnce(5000);
    trakteerMocks.createTrakteerSession.mockResolvedValueOnce({
      provider: 'trakteer', gateway: 'midtrans', payment_method: 'linkaja', payment_method_label: 'LinkAja',
      payment_method_group: 'E-wallet', units: 1, unit_price: 5000, requested_amount: 5000, amount: 5000,
      total_price: null, checkout_url: 'https://app.midtrans.com/snap/v4/redirection/linkaja-session', qr_string: null,
    });

    const response = await createPaymentForApp(
      publicSupportPaymentRequest('support-linkaja-midtrans-01', {
        amount: 5000, currency: 'IDR', payment_method: 'linkaja',
      }),
      env,
      { appId: 'app_support_developers', appName: 'Support Developers', credentialId: '' },
      'req-support-linkaja-midtrans',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    );
    const payload = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(201);
    expect(payload).toMatchObject({
      status: 'PENDING',
      provider_checkout_ready: true,
      payment_instructions: {
        payment_method: 'linkaja', gateway: 'midtrans',
        checkout_url: 'https://app.midtrans.com/snap/v4/redirection/linkaja-session',
      },
    });
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledWith(expect.objectContaining({
      paymentMethod: 'linkaja', phone: null, publicSupport: true, method: linkajaMethod,
    }), 'req-support-linkaja-midtrans');
  });

  it('requires and forwards the OVO phone field without persisting it as payment data', async () => {
    const { env, state } = paymentCreationEnv();
    const ovoMethod = {
      id: 'ovo', label: 'OVO', gateway: 'xendit', group_label: 'E-wallet', min_price: 1000, max_price: null,
    };
    const supportAuth = { appId: 'app_support_developers', appName: 'Support Developers', credentialId: '' };
    trakteerMocks.getSupportedTrakteerMethod.mockResolvedValueOnce(ovoMethod);
    trakteerMocks.getTrakteerUnitPrice.mockResolvedValueOnce(5000);

    await expect(createPaymentForApp(
      publicSupportPaymentRequest('support-ovo-no-phone-01', { amount: 5000, currency: 'IDR', payment_method: 'ovo' }),
      env,
      supportAuth,
      'req-support-ovo-missing-phone',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    )).rejects.toMatchObject({ code: 'payment_phone_required', status: 400 });

    trakteerMocks.getSupportedTrakteerMethod.mockResolvedValueOnce(ovoMethod);
    trakteerMocks.getTrakteerUnitPrice.mockResolvedValueOnce(5000);
    trakteerMocks.createTrakteerSession.mockResolvedValueOnce({
      provider: 'trakteer', gateway: 'xendit', payment_method: 'ovo', payment_method_label: 'OVO',
      payment_method_group: 'E-wallet', units: 1, unit_price: 5000, requested_amount: 5000, amount: 5000,
      total_price: null, checkout_url: 'https://trakteer.id/payment-status/ovo-order-123', qr_string: null,
    });
    const response = await createPaymentForApp(
      publicSupportPaymentRequest('support-ovo-phone-0001', {
        amount: 5000, currency: 'IDR', payment_method: 'ovo', phone: '081234567890',
      }),
      env,
      supportAuth,
      'req-support-ovo-phone',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    );
    const payload = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(201);
    expect(payload).toMatchObject({ status: 'PENDING', provider_checkout_ready: true });
    expect(trakteerMocks.createTrakteerSession).toHaveBeenCalledWith(expect.objectContaining({
      paymentMethod: 'ovo', phone: '081234567890', publicSupport: true,
    }), 'req-support-ovo-phone');
    expect(JSON.stringify(state)).not.toContain('081234567890');
  });

  it('enforces the public support unit cap on the server', async () => {
    const { env, state } = paymentCreationEnv();
    trakteerMocks.getTrakteerUnitPrice.mockResolvedValueOnce(5000);
    await expect(createPaymentForApp(
      publicSupportPaymentRequest('support-over-unit-cap-1', { amount: 105000, currency: 'IDR', payment_method: 'midtrans-qris' }),
      env,
      { appId: 'app_support_developers', appName: 'Support Developers', credentialId: '' },
      'req-support-over-unit-cap',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    )).rejects.toMatchObject({ code: 'support_amount_above_unit_limit', status: 400 });

    expect(state.order).toBeNull();
    expect(state.payment).toBeNull();
    expect(trakteerMocks.createTrakteerSession).not.toHaveBeenCalled();
  });

  it('rejects public support intents after the per-IP rate limit is exhausted', async () => {
    const { env, state, queries } = paymentCreationEnv(0);
    await expect(createPaymentForApp(
      publicSupportPaymentRequest('support-rate-limited-1', { amount: 1000, currency: 'IDR', payment_method: 'midtrans-qris' }),
      env,
      { appId: 'app_support_developers', appName: 'Support Developers', credentialId: '' },
      'req-support-rate-limited',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    )).rejects.toMatchObject({ code: 'support_rate_limited', status: 429 });

    expect(queries.some(({ sql }) => sql.includes('INSERT INTO public_support_rate_limits'))).toBe(true);
    expect(state.payment).toBeNull();
    expect(state.order).toBeNull();
    expect(trakteerMocks.createTrakteerSession).not.toHaveBeenCalled();
  });

  it('rejects public support payment methods and extra app-controlled fields', async () => {
    const { env, state } = paymentCreationEnv();
    const supportAuth = { appId: 'app_support_developers', appName: 'Support Developers', credentialId: '' };

    await expect(createPaymentForApp(
      publicSupportPaymentRequest('support-invalid-method-1', { amount: 1000, currency: 'IDR', payment_method: 'credit-card' }),
      env,
      supportAuth,
      'req-support-invalid',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    )).rejects.toMatchObject({ code: 'support_payment_method_unavailable' });
    await expect(createPaymentForApp(
      publicSupportPaymentRequest('support-unverified-qris-1', { amount: 1000, currency: 'IDR', payment_method: 'xendit-qris' }),
      env,
      supportAuth,
      'req-support-unverified-qris',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    )).rejects.toMatchObject({ code: 'support_payment_method_unavailable' });
    await expect(createPaymentForApp(
      publicSupportPaymentRequest('support-extra-field-1', { amount: 1000, currency: 'IDR', payment_method: 'midtrans-qris', return_url: 'https://attacker.example' }),
      env,
      supportAuth,
      'req-support-extra',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    )).rejects.toMatchObject({ code: 'support_payment_request_invalid' });
    expect(state.payment).toBeNull();
    expect(state.order).toBeNull();
  });

  it('refuses non-unit amounts and fails closed when no supported QR or redirect is returned', async () => {
    const { env, state } = paymentCreationEnv();
    trakteerMocks.getTrakteerUnitPrice.mockResolvedValue(5000);
    const supportAuth = { appId: 'app_support_developers', appName: 'Support Developers', credentialId: '' };
    await expect(createPaymentForApp(
      publicSupportPaymentRequest('support-fractional-unit-1', { amount: 1500, currency: 'IDR', payment_method: 'midtrans-qris' }),
      env,
      supportAuth,
      'req-support-unit',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    )).rejects.toMatchObject({ code: 'amount_requires_rounding' });
    expect(state.payment).toBeNull();

    trakteerMocks.createTrakteerSession.mockResolvedValueOnce({
      provider: 'trakteer', gateway: 'midtrans', payment_method: 'midtrans-qris', payment_method_label: 'QRIS',
      units: 1, unit_price: 5000, requested_amount: 5000, amount: 5000, total_price: null,
      checkout_url: 'https://app.midtrans.com/snap/v4/redirection/test-token', qr_string: null,
    });
    await expect(createPaymentForApp(
      publicSupportPaymentRequest('support-no-inline-qr-1', { amount: 5000, currency: 'IDR', payment_method: 'midtrans-qris' }),
      env,
      supportAuth,
      'req-support-no-qr',
      { publicSupport: true, expectedCreatorUserId: 'creator-test-id' },
    )).rejects.toMatchObject({ code: 'support_checkout_unavailable', status: 502 });
    expect(state.payment?.instructions_json).toBeNull();
  });
});
