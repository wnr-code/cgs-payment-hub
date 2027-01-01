import { describe, expect, it } from 'vitest';
import type { Env } from '../../src/worker/types';
import { encryptSecret, hmacHex } from '../../src/worker/crypto';
import {
  decryptTrakteerConnectorSecrets,
  encryptTrakteerConnectorSecrets,
  type TrakteerConnectorSecrets,
} from '../../src/worker/trakteer-secrets';
import {
  handleTrakteerWebhook,
  parseTrakteerProviderEvent,
  verifyTrakteerWebhookAuthentication,
  verifyTrakteerWebhookSignature,
} from '../../src/worker/webhooks';

const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const nativeToken = 'native-token-test-value-that-is-long-enough';
const referenceCode = 'QRN-ABC123DEFG';

interface FakePayment {
  id: string;
  provider_account_id: string;
  order_id: string;
  app_id: string;
  reference_code: string;
  amount: number;
  requested_amount: number;
  currency: string;
  status: string;
  cancelled_at: string | null;
  checkout_token_hash: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  provider_reference: string | null;
  instructions_json: string | null;
  order_description: string | null;
  external_reference: string | null;
  app_name: string;
  app_environment: 'live' | 'sandbox';
  app_webhook_url: string | null;
  app_webhook_secret_ciphertext: string;
  paid_event_id: string | null;
  provider_event_id: string | null;
}

function makePayment(overrides: Partial<FakePayment> = {}): FakePayment {
  return {
    id: 'pay_test_123',
    provider_account_id: 'prov_trakteer_primary',
    order_id: 'ord_test_123',
    app_id: 'app_test_123',
    reference_code: referenceCode,
    amount: 15_000,
    requested_amount: 15_000,
    currency: 'IDR',
    status: 'PENDING',
    cancelled_at: null,
    checkout_token_hash: 'hash',
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    paid_at: null,
    provider_reference: null,
    instructions_json: null,
    order_description: 'Test payment',
    external_reference: 'ORDER-TEST-1',
    app_name: 'Quran Digital',
    app_environment: 'live',
    app_webhook_url: 'https://quran.cgs.my.id/api/payment-webhook',
    app_webhook_secret_ciphertext: 'encrypted-app-secret',
    paid_event_id: null,
    provider_event_id: null,
    ...overrides,
  };
}

function nativeTestRequest(token: string, overrides: Record<string, unknown> = {}) {
  return new Request('https://pay.cgs.my.id/api/v1/webhooks/trakteer', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Webhook-Token': token },
    body: JSON.stringify({
      transaction_id: 'trx-9001',
      supporter_message: `Pembayaran [${referenceCode}]`,
      price: 15_000,
      currency: 'IDR',
      status: 'SUCCESS',
      ...overrides,
    }),
  });
}

function databaseFor(ciphertext: string, payment = makePayment()) {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const events = new Map<string, Record<string, unknown>>();
  const deliveries: Array<Record<string, unknown>> = [];
  const auditActions: string[] = [];
  const state = { payment, orderStatus: payment.status === 'CANCELLED' ? 'CANCELLED' : 'PENDING', events, deliveries, auditActions };

  let batchTail = Promise.resolve();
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
          if (sql.includes('FROM provider_accounts')) {
            return { id: 'prov_trakteer_primary', secret_ciphertext: ciphertext, is_active: 1 } as T;
          }
          if (sql.includes('FROM payment_events')) {
            const event = events.get(`${String(bindings[0])}:${String(bindings[1])}`);
            return (event ?? null) as T | null;
          }
          if (sql.includes('SELECT status, paid_event_id FROM payments')) {
            return { status: state.payment.status, paid_event_id: state.payment.paid_event_id } as T;
          }
          if (sql.includes('FROM payments p')) {
            const matchesProvider = bindings[0] === state.payment.provider_account_id;
            const matchesEnvironment = !sql.includes("a.environment = 'live'") || state.payment.app_environment === 'live';
            const hasPaymentId = sql.includes('p.id = ? AND p.reference_code = ?');
            const matchesPaymentId = !hasPaymentId || bindings[1] === state.payment.id;
            const referenceBinding = hasPaymentId ? bindings[2] : bindings[1];
            const matchesReference = referenceBinding === state.payment.reference_code;
            return (matchesProvider && matchesEnvironment && matchesPaymentId && matchesReference ? state.payment : null) as T | null;
          }
          return null;
        },
        async all<T>() {
          queries.push({ sql, bindings });
          return { results: [] as T[], success: true };
        },
        async run() {
          queries.push({ sql, bindings });
          if (sql.includes('INSERT INTO payment_events')) {
            const providerId = String(bindings[1]);
            const providerEventId = String(bindings[2]);
            const eventKey = `${providerId}:${providerEventId}`;
            const accepted = sql.includes("'ACCEPTED'");
            const acceptedGuardPassed = !accepted || (
              state.payment.id === bindings[14] &&
              state.payment.provider_account_id === bindings[15] &&
              state.payment.reference_code === bindings[16] &&
              state.payment.amount === bindings[17] &&
              state.payment.currency === bindings[18] &&
              ((state.payment.status === 'PENDING' && state.payment.expires_at > String(bindings[19])) ||
                (state.payment.status === 'CANCELLED' && Boolean(state.payment.cancelled_at)))
            );
            if (!events.has(eventKey) && acceptedGuardPassed) {
              const disposition = accepted ? 'ACCEPTED' : String(bindings[11]);
              events.set(eventKey, {
                id: bindings[0],
                provider_account_id: providerId,
                provider_event_id: providerEventId,
                body_hash: bindings[5],
                payment_id: bindings[4],
                disposition,
                signature_verified: bindings[6],
                auth_method: bindings[7],
                auth_verified: 1,
                amount: bindings[8],
                currency: bindings[9],
                provider_reference: bindings[10],
                payload_summary_json: accepted ? bindings[11] : bindings[12],
              });
            }
          } else if (sql.includes('UPDATE payments')) {
            const eventRowId = String(bindings[3]);
            const event = [...events.values()].find((candidate) => candidate.id === eventRowId);
            const eligibleState = (state.payment.status === 'PENDING' && state.payment.expires_at > String(bindings[11])) ||
              (state.payment.status === 'CANCELLED' && Boolean(state.payment.cancelled_at));
            if (event && eligibleState &&
                bindings[6] === state.payment.id &&
                bindings[7] === state.payment.provider_account_id &&
                bindings[8] === state.payment.reference_code &&
                bindings[9] === state.payment.amount &&
                bindings[10] === state.payment.currency) {
              state.payment.status = 'PAID';
              state.payment.provider_reference = String(bindings[1]);
              state.payment.provider_event_id = String(bindings[2]);
              state.payment.paid_event_id = eventRowId;
              state.payment.paid_at = String(bindings[4]);
            }
          } else if (sql.includes('UPDATE orders')) {
            if (bindings[2] === state.payment.order_id && state.payment.status === 'PAID' &&
                ['PENDING', 'CANCELLED'].includes(state.orderStatus)) state.orderStatus = 'PAID';
          } else if (sql.includes('INSERT INTO webhook_deliveries')) {
            deliveries.push({
              id: bindings[0], payment_id: bindings[2], payment_event_id: bindings[3], payload_json: bindings[5],
            });
          } else if (sql.includes('INSERT INTO audit_logs')) {
            if (sql.includes("'payment.paid_verified'")) {
              if (state.payment.status === 'PAID' && state.payment.paid_event_id === String(bindings[6])) {
                auditActions.push('payment.paid_verified');
              }
            } else {
              auditActions.push(String(bindings[1] ?? bindings[3]));
            }
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return statement;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      const previousBatch = batchTail;
      let release: () => void = () => undefined;
      batchTail = new Promise<void>((resolve) => { release = resolve; });
      await previousBatch;
      try {
        for (const statement of statements) await statement.run();
        return [];
      } finally {
        release();
      }
    },
  } as unknown as D1Database;

  return { database, queries, state };
}

function executionContext() {
  const pending: Promise<unknown>[] = [];
  const context = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
  } as unknown as ExecutionContext;
  return { context, pending };
}

describe('Trakteer webhook authentication and settlement policy', () => {
  it('verifies optional adapter HMAC separately from the native shared token', async () => {
    const hmacSecret = 's'.repeat(31);
    const secrets: TrakteerConnectorSecrets = {
      hmacSecret,
      nativeWebhookToken: nativeToken,
    };
    const rawBody = '{"id":"evt"}';
    const signature = await hmacHex(hmacSecret, rawBody, 31);

    await expect(hmacHex(hmacSecret, rawBody)).rejects.toThrow('at least 32 characters');
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Trakteer-Signature': `sha256=${signature}` }), rawBody, secrets,
    )).resolves.toBe('hmac-sha256');
    await expect(verifyTrakteerWebhookSignature(
      new Headers({ 'X-Trakteer-Signature': `sha256=${signature}` }), rawBody, hmacSecret,
    )).resolves.toBeUndefined();
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Trakteer-Signature': '0'.repeat(64) }), rawBody, secrets,
    )).rejects.toMatchObject({ code: 'invalid_provider_signature' });
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Trakteer-Signature': signature, 'X-Webhook-Token': nativeToken }), rawBody, secrets,
    )).rejects.toMatchObject({ code: 'provider_auth_required' });
    await expect(verifyTrakteerWebhookAuthentication(
      new Headers({ 'X-Trakteer-Signature': `sha256=${signature}` }), rawBody,
      { hmacSecret: null, nativeWebhookToken: nativeToken },
    )).rejects.toMatchObject({ code: 'provider_hmac_not_configured' });
  });

  it('normalizes the native transaction ID, amount, and reference from Trakteer payload fields', () => {
    expect(parseTrakteerProviderEvent({
      created_at: '2023-07-14T14:50:10+07:00',
      transaction_id: 9001,
      type: 'tip',
      supporter_message: `Donasi [${referenceCode}]`,
      price: '15000',
      net_amount: '14250',
    }, 'shared-token')).toMatchObject({
      providerEventId: '9001',
      eventType: 'tip',
      referenceCode,
      amount: 15_000,
      price: 15_000,
      netAmount: 14_250,
      currency: 'IDR',
      paidAt: '2023-07-14T07:50:10.000Z',
      authMethod: 'shared-token',
      signatureVerified: false,
    });
    expect(parseTrakteerProviderEvent({
      transaction_id: 'trx-without-status',
      support_message: `[${referenceCode}]`,
      amount: 15_000,
      currency: 'IDR',
    }, 'shared-token')).toMatchObject({ providerEventId: 'trx-without-status', referenceCode, amount: 15_000 });
    expect(parseTrakteerProviderEvent({
      transaction_id: 'trx-price-preferred',
      supporter_message: `[${referenceCode}]`,
      price: 15_000,
      amount: 10_000,
      currency: 'IDR',
    }, 'shared-token')).toMatchObject({ amount: 15_000, price: 15_000 });
    expect(parseTrakteerProviderEvent({
      transaction_id: 'trx-zero-net-amount',
      supporter_message: `[${referenceCode}]`,
      price: 15_000,
      net_amount: 0,
    }, 'shared-token')).toMatchObject({ amount: 15_000, netAmount: 0 });
    expect(parseTrakteerProviderEvent({
      transaction_id: 'trx-invalid-net-amount',
      supporter_message: `[${referenceCode}]`,
      price: 15_000,
      net_amount: 'not available',
    }, 'shared-token')).toMatchObject({ amount: 15_000, netAmount: null });
    expect(parseTrakteerProviderEvent({
      transaction_id: 'trx-paid-amount-alias',
      supporter_message: `[${referenceCode}]`,
      paid_amount: '15000',
      currency: 'IDR',
    }, 'shared-token')).toMatchObject({ amount: 15_000, price: null });
    expect(parseTrakteerProviderEvent({
      transaction_id: 'trx-support-amount-alias',
      data: {
        supporter_message: `[${referenceCode}]`,
        support_amount: 15_000,
        currency: 'IDR',
      },
    }, 'shared-token')).toMatchObject({ providerEventId: 'trx-support-amount-alias', amount: 15_000, price: null });
    expect(() => parseTrakteerProviderEvent({
      id: 'adapter-currency-required',
      event: 'payment.verified',
      reference_code: referenceCode,
      amount: 15_000,
      status: 'PAID',
    }, 'hmac-sha256')).toThrow(/currency wajib/);
    expect(() => parseTrakteerProviderEvent({
      transaction_id: 'trx-without-reference',
      payment_id: 'pay_test_123',
      amount: 15_000,
      currency: 'IDR',
    }, 'shared-token')).toThrow(/transaction harus memuat kode referensi/);
    expect(() => parseTrakteerProviderEvent({
      transaction_id: 'trx-invalid-status',
      support_message: `[${referenceCode}]`,
      amount: 15_000,
      currency: 'IDR',
      status: { result: 'SUCCESS' },
    }, 'shared-token')).toThrow(/Event belum menunjukkan pembayaran yang berhasil/);
    expect(() => parseTrakteerProviderEvent({
      transaction_id: 'trx-pending-status',
      support_message: `[${referenceCode}]`,
      amount: 15_000,
      currency: 'IDR',
      status: 'PENDING',
    }, 'shared-token')).toThrow(/Event belum menunjukkan pembayaran yang berhasil/);
  });

  it('extracts the generated identity-footer reference while preserving old bracket callbacks', () => {
    expect(parseTrakteerProviderEvent({
      transaction_id: 'trx-new-identity-footer',
      supporter_message: `Pesan buatan aplikasi dengan catatan [OTHER-123]\nSupport: QuranKu | ${referenceCode}`,
      price: 15_000,
    }, 'shared-token')).toMatchObject({ referenceCode });
    expect(parseTrakteerProviderEvent({
      transaction_id: 'trx-normalized-identity-footer',
      supporter_message: `Pesan buatan aplikasi [OTHER-123] Support: QuranKu | ${referenceCode}`,
      price: 15_000,
    }, 'shared-token')).toMatchObject({ referenceCode });

    expect(parseTrakteerProviderEvent({
      transaction_id: 'trx-legacy-reference-only',
      supporter_message: `[${referenceCode}]`,
      price: 15_000,
    }, 'shared-token')).toMatchObject({ referenceCode });

    expect(() => parseTrakteerProviderEvent({
      transaction_id: 'trx-ambiguous-legacy-reference',
      supporter_message: '[QRN-ONE123] [QRN-TWO123]',
      price: 15_000,
    }, 'shared-token')).toThrow(/transaction harus memuat kode referensi/);
  });

  it('acknowledges Trakteer dashboard test events without treating them as payments', async () => {
    const { database, state } = databaseFor('unused');
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken, {
        transaction_id: 'test-xxxxxxxx-xxxx-xxxxxxx-xxxxxxxxx',
        type: 'tip',
        created_at: '2023-07-14T14:50:10+07:00',
        supporter_message: 'Send Webhook Test',
        currency: undefined,
        status: undefined,
      }),
      env,
      executionContext().context,
      'req_trakteer_dashboard_test',
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      received: true,
      accepted: false,
      verified: false,
      disposition: 'EVENT_IGNORED',
      reason_code: 'trakteer_test_event',
      message: expect.stringContaining('event test tidak dapat menyelesaikan payment'),
      request_id: 'req_trakteer_dashboard_test',
    });
    expect(state.payment.status).toBe('PENDING');
    expect(state.events.size).toBe(0);
  });

  it('settles a token-authenticated non-QRIS GoPay event and queues the per-app relay', async () => {
    const payment = makePayment({
      instructions_json: JSON.stringify({
        provider: 'trakteer', payment_method: 'gopay', gateway: 'midtrans',
      }),
    });
    const { database, state } = databaseFor('unused', payment);
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;
    const { context, pending } = executionContext();

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken, {
        type: 'tip',
        created_at: '2023-07-14T14:50:10+07:00',
        currency: undefined,
        status: undefined,
        net_amount: 14_250,
      }), env, context, 'req_native_paid',
    );
    await Promise.all(pending);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      received: true,
      verified: true,
      auth_method: 'shared-token',
      transaction_id: 'trx-9001',
      payment_id: 'pay_test_123',
      order_id: 'ord_test_123',
      status: 'PAID',
      webhook_queued: true,
    });
    expect(state.payment.status).toBe('PAID');
    expect(state.orderStatus).toBe('PAID');
    expect([...state.events.values()]).toEqual([
      expect.objectContaining({
        payment_id: 'pay_test_123',
        disposition: 'ACCEPTED',
        auth_method: 'shared-token',
        auth_verified: 1,
        signature_verified: 0,
        amount: 15_000,
        currency: 'IDR',
      }),
    ]);
    expect(JSON.parse(String([...state.events.values()][0]?.payload_summary_json))).toMatchObject({
      amount: 15_000,
      price: 15_000,
      net_amount: 14_250,
      matched_amount: 15_000,
      matched_amount_source: 'price',
    });
    expect(state.deliveries).toHaveLength(1);
    expect(JSON.parse(String(state.deliveries[0]?.payload_json)).data).toMatchObject({
      provider: 'trakteer',
      payment_method: 'gopay',
      gateway: 'midtrans',
    });
    expect(state.auditActions).toContain('payment.paid_verified');
  });

  it('reconciles an authenticated provider PAID event after manual cancellation and notifies the app', async () => {
    const payment = makePayment({
      status: 'CANCELLED',
      cancelled_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
    });
    const { database, state, queries } = databaseFor('unused', payment);
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;
    const { context, pending } = executionContext();

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken), env, context, 'req_cancelled_late_paid',
    );
    await Promise.all(pending);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      received: true,
      verified: true,
      payment_id: payment.id,
      order_id: payment.order_id,
      status: 'PAID',
      webhook_queued: true,
    });
    expect(state.payment).toMatchObject({ status: 'PAID', cancelled_at: payment.cancelled_at });
    expect(state.orderStatus).toBe('PAID');
    expect([...state.events.values()]).toEqual([
      expect.objectContaining({ payment_id: payment.id, disposition: 'ACCEPTED', auth_verified: 1, amount: payment.amount }),
    ]);
    expect(state.deliveries).toHaveLength(1);
    expect(JSON.parse(String(state.deliveries[0]?.payload_json))).toMatchObject({
      event: 'payment.paid',
      data: { payment_id: payment.id, status: 'PAID', amount: payment.amount, currency: 'IDR' },
    });
    expect(queries.some(({ sql }) => sql.includes("p.status = 'CANCELLED' AND p.cancelled_at IS NOT NULL"))).toBe(true);
    expect(state.auditActions).toContain('payment.paid_verified');
  });

  it.each([
    { status: 'CANCELLED', cancelled_at: null },
    { status: 'EXPIRED', cancelled_at: null },
  ])('does not reconcile $status without a tracked manual cancellation', async ({ status, cancelled_at }) => {
    const { database, state } = databaseFor('unused', makePayment({
      status,
      cancelled_at,
      expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
    }));
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken), env, executionContext().context, `req_${status.toLowerCase()}_not_reconciled`,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accepted: false, disposition: 'PAYMENT_NOT_PENDING' });
    expect(state.payment.status).toBe(status);
    expect(state.deliveries).toHaveLength(0);
    expect([...state.events.values()]).toEqual([
      expect.objectContaining({ disposition: 'PAYMENT_NOT_PENDING' }),
    ]);
  });

  it.each([
    { changes: { price: 15_500 }, disposition: 'AMOUNT_MISMATCH' },
    { changes: { currency: 'USD' }, disposition: 'CURRENCY_MISMATCH' },
  ])('still rejects a $disposition callback after manual cancellation when values do not match', async ({ changes, disposition }) => {
    const payment = makePayment({
      status: 'CANCELLED',
      cancelled_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
    });
    const { database, state } = databaseFor('unused', payment);
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken, changes), env, executionContext().context, `req_cancelled_${disposition.toLowerCase()}`,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accepted: false, disposition });
    expect(state.payment.status).toBe('CANCELLED');
    expect(state.deliveries).toHaveLength(0);
  });

  it('does not settle from net_amount when documented gross price differs from the CGS billed amount', async () => {
    const payment = makePayment({ amount: 10_000, requested_amount: 10_000, app_webhook_url: null });
    const { database, state } = databaseFor('unused', payment);
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken, { price: 10_500, net_amount: 10_000 }),
      env,
      executionContext().context,
      'req_net_amount_not_billed',
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      received: true,
      accepted: false,
      disposition: 'AMOUNT_MISMATCH',
      payment_id: payment.id,
    });
    expect(state.payment.status).toBe('PENDING');
    const rejectedEvent = [...state.events.values()][0];
    expect(rejectedEvent).toMatchObject({ disposition: 'AMOUNT_MISMATCH', amount: 10_500 });
    expect(JSON.parse(String(rejectedEvent?.payload_summary_json))).toMatchObject({
      amount: 10_500,
      price: 10_500,
      net_amount: 10_000,
      disposition: 'AMOUNT_MISMATCH',
    });
  });

  it('uses the encrypted D1 fallback token when the Worker secret is absent', async () => {
    const secrets: TrakteerConnectorSecrets = { hmacSecret: null, nativeWebhookToken: nativeToken };
    const ciphertext = await encryptTrakteerConnectorSecrets(secrets, encryptionKey);
    const { database, state } = databaseFor(ciphertext, makePayment({ app_webhook_url: null }));
    const env = { 'bin-pay': database, CREDENTIALS_ENCRYPTION_KEY: encryptionKey } as unknown as Env;

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken), env, executionContext().context, 'req_d1_fallback',
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'PAID', auth_method: 'shared-token' });
    expect(state.payment.status).toBe('PAID');
  });

  it('acknowledges mismatched amounts with HTTP 200 but never settles them', async () => {
    const { database, state } = databaseFor('unused');
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken, { price: 15_500, net_amount: 15_499 }), env, executionContext().context, 'req_amount_mismatch',
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      received: true,
      accepted: false,
      disposition: 'AMOUNT_MISMATCH',
      payment_id: 'pay_test_123',
    });
    expect(state.payment.status).toBe('PENDING');
    expect([...state.events.values()]).toEqual([
      expect.objectContaining({ disposition: 'AMOUNT_MISMATCH', auth_method: 'shared-token', auth_verified: 1 }),
    ]);
  });

  it('does not settle a matching reference from a different provider account', async () => {
    const { database, state } = databaseFor('unused', makePayment({ provider_account_id: 'prov_other' }));
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken), env, executionContext().context, 'req_wrong_provider_account',
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accepted: false, disposition: 'PAYMENT_NOT_FOUND' });
    expect(state.payment.status).toBe('PENDING');
  });

  it('never matches a sandbox payment in the live Trakteer receiver', async () => {
    const { database, state, queries } = databaseFor('unused', makePayment({ app_environment: 'sandbox' }));
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;

    const response = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken), env, executionContext().context, 'req_sandbox_not_live',
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accepted: false, disposition: 'PAYMENT_NOT_FOUND' });
    expect(state.payment.status).toBe('PENDING');
    expect(queries.find(({ sql }) => sql.includes('FROM payments p'))?.sql).toContain("a.environment = 'live'");
  });

  it('rejects non-success status, currency mismatches, and expired pending payments', async () => {
    const statusDb = databaseFor('unused');
    const statusEnv = { 'bin-pay': statusDb.database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;
    const statusResponse = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken, { status: 'PENDING' }), statusEnv,
      executionContext().context, 'req_pending_status',
    );
    expect(statusResponse.status).toBe(200);
    expect(await statusResponse.json()).toMatchObject({ accepted: false, disposition: 'EVENT_IGNORED' });
    expect(statusDb.state.payment.status).toBe('PENDING');
    expect(statusDb.state.events.size).toBe(0);

    const currencyDb = databaseFor('unused');
    const currencyEnv = { 'bin-pay': currencyDb.database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;
    const currencyResponse = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken, { currency: 'USD' }), currencyEnv,
      executionContext().context, 'req_currency_mismatch',
    );
    expect(currencyResponse.status).toBe(200);
    expect(await currencyResponse.json()).toMatchObject({ accepted: false, disposition: 'CURRENCY_MISMATCH' });
    expect(currencyDb.state.payment.status).toBe('PENDING');

    const expiredDb = databaseFor('unused', makePayment({
      expires_at: new Date(Date.now() - 1000).toISOString(),
    }));
    const expiredEnv = { 'bin-pay': expiredDb.database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;
    const expiredResponse = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken), expiredEnv, executionContext().context, 'req_expired_payment',
    );
    expect(expiredResponse.status).toBe(200);
    expect(await expiredResponse.json()).toMatchObject({ accepted: false, disposition: 'PAYMENT_NOT_PENDING' });
    expect(expiredDb.state.payment.status).toBe('PENDING');
  });

  it('is idempotent for exact retries and rejects transaction IDs reused with changed bodies', async () => {
    const { database, state } = databaseFor('unused', makePayment({ app_webhook_url: null }));
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;
    const first = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken), env, executionContext().context, 'req_first_delivery',
    );
    const duplicate = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken), env, executionContext().context, 'req_duplicate_delivery',
    );
    const changed = await handleTrakteerWebhook(
      nativeTestRequest(nativeToken, { price: 16_000 }), env, executionContext().context, 'req_changed_delivery',
    );

    expect(first.status).toBe(200);
    expect((await duplicate.json())).toMatchObject({ received: true, duplicate: true, payment_id: 'pay_test_123' });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({ accepted: false, disposition: 'IDEMPOTENCY_CONFLICT' });
    expect(state.payment.status).toBe('PAID');
    expect(state.events.size).toBe(1);
  });

  it('does not mark a concurrent second transaction as accepted when another event pays the same order', async () => {
    const { database, state } = databaseFor('unused', makePayment({ app_webhook_url: null }));
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;
    const responses = await Promise.all([
      handleTrakteerWebhook(
        nativeTestRequest(nativeToken, { transaction_id: 'trx-race-1' }),
        env,
        executionContext().context,
        'req_race_one',
      ),
      handleTrakteerWebhook(
        nativeTestRequest(nativeToken, { transaction_id: 'trx-race-2' }),
        env,
        executionContext().context,
        'req_race_two',
      ),
    ]);
    const payloads = await Promise.all(responses.map((response) => response.json() as Promise<Record<string, unknown>>));

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(payloads.filter((payload) => payload.status === 'PAID')).toHaveLength(1);
    expect(payloads.filter((payload) => payload.disposition === 'PAYMENT_NOT_PENDING')).toHaveLength(1);
    expect(state.payment.status).toBe('PAID');
    expect([...state.events.values()].map((event) => event.disposition).sort()).toEqual(['ACCEPTED', 'PAYMENT_NOT_PENDING']);
    expect(state.auditActions.filter((action) => action === 'payment.paid_verified')).toHaveLength(1);
    expect(state.auditActions).toContain('payment.provider_event.payment_not_pending');
  });

  it('rejects an incorrect Worker token and keeps legacy encrypted connector secrets readable', async () => {
    const { database } = databaseFor('unused');
    const env = { 'bin-pay': database, TRAKTEER_WEBHOOK_TOKEN: nativeToken } as unknown as Env;

    await expect(handleTrakteerWebhook(
      nativeTestRequest('wrong-token'), env, executionContext().context, 'req_bad_worker_token',
    )).rejects.toMatchObject({ code: 'invalid_provider_token' });

    const legacySecret = 'legacy-shared-secret'.repeat(2);
    const ciphertext = await encryptSecret(legacySecret, encryptionKey);
    await expect(decryptTrakteerConnectorSecrets(ciphertext, encryptionKey)).resolves.toEqual({
      hmacSecret: legacySecret,
      nativeWebhookToken: legacySecret,
    });
  });
});
