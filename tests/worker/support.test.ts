import { beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';

const supportMocks = vi.hoisted(() => ({
  getSupportedTrakteerMethod: vi.fn(),
  getTrakteerUnitPrice: vi.fn(),
  createPaymentForApp: vi.fn(),
}));

vi.mock('../../src/worker/trakteer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/worker/trakteer')>();
  return {
    ...actual,
    getSupportedTrakteerMethod: supportMocks.getSupportedTrakteerMethod,
    getTrakteerUnitPrice: supportMocks.getTrakteerUnitPrice,
  };
});

vi.mock('../../src/worker/payments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/worker/payments')>();
  return { ...actual, createPaymentForApp: supportMocks.createPaymentForApp };
});

function supportEnv(creatorUserId = 'q07y4nvqzmk03wkx') {
  const database = {
    prepare(sql: string) {
      const statement = {
        bind() { return statement; },
        async first<T>() {
          if (sql.includes('FROM applications')) {
            return { id: 'app_support_developers', name: 'Support Developers', status: 'ACTIVE' } as T;
          }
          if (sql.includes('FROM provider_accounts') && sql.includes("account_key = 'primary'")) {
            return { creator_user_id: creatorUserId } as T;
          }
          return null;
        },
      };
      return statement;
    },
  } as unknown as D1Database;
  const env = { 'bin-pay': database } as unknown as Env;
  return { env };
}

const executionContext = {} as unknown as ExecutionContext;

describe('public Support Developers checkout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    supportMocks.getSupportedTrakteerMethod.mockResolvedValue({ id: 'midtrans-qris', label: 'QRIS', min_price: 1000, max_price: null });
    supportMocks.getTrakteerUnitPrice.mockResolvedValue(5000);
    supportMocks.createPaymentForApp.mockResolvedValue(new Response(JSON.stringify({
      payment_id: 'pay_support_test',
      amount: 5000,
      requested_amount: 5000,
      status: 'PENDING',
      checkout_url: 'https://pay.cgs.my.id/checkout/support-test',
      provider_checkout_ready: true,
      payment_instructions: { payment_method: 'midtrans-qris', qr_string: '000201test' },
    }), { headers: { 'content-type': 'application/json' } }));
  });

  it('returns the active @lanteraku unit and the inline-only QRIS mode', async () => {
    const { env } = supportEnv();
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/public/support/info'),
      env,
      executionContext,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      creator_handle: '@lanteraku',
      unit_price: 5000,
      currency: 'IDR',
      payment_method: 'midtrans-qris',
      payment_method_label: 'QRIS',
      min_units: 1,
      max_units: 20,
      checkout_mode: 'inline_qris',
    });
    expect(supportMocks.getSupportedTrakteerMethod).toHaveBeenCalledWith('midtrans-qris', expect.any(String));
    expect(supportMocks.getTrakteerUnitPrice).toHaveBeenCalledWith('q07y4nvqzmk03wkx', expect.any(String));
  });

  it('reports a QRIS-safe unit range when provider limits exceed the creator unit price', async () => {
    const { env } = supportEnv();
    supportMocks.getSupportedTrakteerMethod.mockResolvedValueOnce({
      id: 'midtrans-qris', label: 'QRIS', min_price: 6000, max_price: 12000,
    });

    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/public/support/info'),
      env,
      executionContext,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      unit_price: 5000,
      min_units: 2,
      max_units: 2,
    });
  });

  it('fails closed when no whole creator unit fits the QRIS method limits', async () => {
    const { env } = supportEnv();
    supportMocks.getSupportedTrakteerMethod.mockResolvedValueOnce({
      id: 'midtrans-qris', label: 'QRIS', min_price: 6000, max_price: 9000,
    });
    supportMocks.getTrakteerUnitPrice.mockResolvedValueOnce(10000);

    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/public/support/info'),
      env,
      executionContext,
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'support_qris_amount_unavailable' } });
  });

  it('creates a public support intent only from the same origin and binds it to the dedicated system app', async () => {
    const { env } = supportEnv();
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/public/support/payments', {
        method: 'POST',
        headers: {
          origin: 'https://pay.cgs.my.id',
          'sec-fetch-site': 'same-origin',
          'idempotency-key': 'support-test-key-0001',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ amount: 5000, currency: 'IDR', payment_method: 'midtrans-qris' }),
      }),
      env,
      executionContext,
    );

    expect(response.status).toBe(200);
    expect(supportMocks.createPaymentForApp).toHaveBeenCalledOnce();
    const call = supportMocks.createPaymentForApp.mock.calls[0];
    expect(call?.[2]).toEqual({
      appId: 'app_support_developers',
      appName: 'Support Developers',
      credentialId: '',
    });
    expect(call?.[4]).toEqual({ publicSupport: true, expectedCreatorUserId: 'q07y4nvqzmk03wkx' });
  });

  it('fails closed if the primary Trakteer connector points at a different creator', async () => {
    const { env } = supportEnv('another-creator');
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/public/support/info'),
      env,
      executionContext,
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'support_creator_not_configured' } });
    expect(supportMocks.getTrakteerUnitPrice).not.toHaveBeenCalled();
    expect(supportMocks.createPaymentForApp).not.toHaveBeenCalled();
  });

  it('rejects cross-origin payment creation before it reaches the create handler', async () => {
    const { env } = supportEnv();
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/public/support/payments', {
        method: 'POST',
        headers: {
          origin: 'https://untrusted.example',
          'idempotency-key': 'support-test-key-0002',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ amount: 5000, currency: 'IDR', payment_method: 'midtrans-qris' }),
      }),
      env,
      executionContext,
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'support_origin_invalid' } });
    expect(supportMocks.createPaymentForApp).not.toHaveBeenCalled();
  });
});
