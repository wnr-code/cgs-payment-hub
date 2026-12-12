import { beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';

const supportMocks = vi.hoisted(() => ({
  listTrakteerPaymentMethods: vi.fn(),
  getTrakteerUnitPrice: vi.fn(),
  createPaymentForApp: vi.fn(),
}));

vi.mock('../../src/worker/trakteer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/worker/trakteer')>();
  return {
    ...actual,
    listTrakteerPaymentMethods: supportMocks.listTrakteerPaymentMethods,
    getTrakteerUnitPrice: supportMocks.getTrakteerUnitPrice,
  };
});

vi.mock('../../src/worker/payments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/worker/payments')>();
  return { ...actual, createPaymentForApp: supportMocks.createPaymentForApp };
});

function supportEnv(creatorUserId = 'q07y4nvqzmk03wkx', midtransSnapClientKey?: string) {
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
  const env = { 'bin-pay': database, MIDTRANS_SNAP_CLIENT_KEY: midtransSnapClientKey } as unknown as Env;
  return { env };
}

const executionContext = {} as unknown as ExecutionContext;

describe('public Support Developers checkout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    supportMocks.listTrakteerPaymentMethods.mockResolvedValue([
      {
        id: 'midtrans-qris', label: 'QRIS', status: 'available', description: 'Scan QRIS',
        group_label: 'E-wallet and QRIS', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'xendit-qris', label: 'QRIS', status: 'available', description: 'QRIS Xendit',
        group_label: 'QRIS', gateway: 'xendit', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'gopay', label: 'GoPay', status: 'available', description: 'Dompet digital',
        group_label: 'E-wallet', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'shopeepay', label: 'ShopeePay', status: 'available', description: 'Bayar dengan ShopeePay',
        group_label: 'E-wallet', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'linkaja', label: 'LinkAja', status: 'available', description: 'Bayar dengan LinkAja',
        group_label: 'E-wallet', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'ovo', label: 'OVO', status: 'available', description: 'Bayar dengan OVO',
        group_label: 'E-wallet', gateway: 'xendit', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'dana', label: 'DANA', status: 'available', description: 'Bayar dengan DANA',
        group_label: 'E-wallet', gateway: 'xendit', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'bca_va', label: 'BCA Virtual Account', status: 'available', description: 'Virtual account BCA',
        group_label: 'Virtual Account', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'bank_transfer', label: 'Bank Transfer', status: 'available', description: 'Transfer bank',
        group_label: 'Bank Transfer', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'credit-card', label: 'Kartu kredit', status: 'available', description: 'Kartu kredit',
        group_label: 'Credit Card', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'flip-dana', label: 'DANA Flip', status: 'available', description: 'Flip',
        group_label: 'E-wallet', gateway: 'flip', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'maintenance-qris', label: 'QRIS (maintenance)', status: 'disabled', description: 'Maintenance',
        group_label: 'QRIS', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
    ]);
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

  it('returns only available methods with supported checkout families and keeps QRIS as default', async () => {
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
      default_payment_method: 'midtrans-qris',
      payment_methods: [
        {
          id: 'midtrans-qris', label: 'QRIS', status: 'available', gateway: 'midtrans',
          group_label: 'E-wallet and QRIS', min_units: 1, max_units: 20, category: 'qris',
          checkout_mode: 'inline_qr', required_fields: [],
        },
        {
          id: 'bank_transfer', label: 'Bank Transfer', status: 'available', gateway: 'midtrans',
          group_label: 'Bank Transfer', min_units: 1, max_units: 20, category: 'bank_transfer',
          checkout_mode: 'redirect', required_fields: [],
        },
        {
          id: 'bca_va', label: 'BCA Virtual Account', status: 'available', gateway: 'midtrans',
          group_label: 'Virtual Account', min_units: 1, max_units: 20, category: 'virtual_account',
          checkout_mode: 'redirect', required_fields: [],
        },
        {
          id: 'gopay', label: 'GoPay', status: 'available', gateway: 'midtrans',
          group_label: 'E-wallet', min_units: 1, max_units: 20, category: 'e_wallet',
          checkout_mode: 'redirect', required_fields: [],
        },
        {
          id: 'shopeepay', label: 'ShopeePay', status: 'available', gateway: 'midtrans',
          group_label: 'E-wallet', min_units: 1, max_units: 20, category: 'e_wallet',
          checkout_mode: 'redirect', required_fields: [],
        },
        {
          id: 'linkaja', label: 'LinkAja', status: 'available', gateway: 'midtrans',
          group_label: 'E-wallet', min_units: 1, max_units: 20, category: 'e_wallet',
          checkout_mode: 'redirect', required_fields: [],
        },
        {
          id: 'ovo', label: 'OVO', status: 'available', gateway: 'xendit',
          group_label: 'E-wallet', min_units: 1, max_units: 20, category: 'e_wallet',
          checkout_mode: 'redirect', required_fields: ['phone'],
        },
        {
          id: 'dana', label: 'DANA', status: 'available', gateway: 'xendit',
          group_label: 'E-wallet', min_units: 1, max_units: 20, category: 'e_wallet',
          checkout_mode: 'redirect', required_fields: [],
        },
      ],
      payment_method: 'midtrans-qris',
      payment_method_label: 'QRIS',
      min_units: 1,
      max_units: 20,
      checkout_mode: 'inline_qr',
    });
    expect(supportMocks.listTrakteerPaymentMethods).toHaveBeenCalledWith(expect.any(String));
    expect(supportMocks.getTrakteerUnitPrice).toHaveBeenCalledWith('q07y4nvqzmk03wkx', expect.any(String));
  });

  it('advertises Snap popup only for Midtrans methods when a production client key is configured', async () => {
    const { env } = supportEnv('q07y4nvqzmk03wkx', 'Mid-client-public_test_key_123');
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/public/support/info'),
      env,
      executionContext,
    );
    const payload = await response.json() as {
      payment_methods: Array<{ id: string; gateway: string | null; checkout_mode: string }>;
    };
    const byId = new Map(payload.payment_methods.map((method) => [method.id, method]));

    expect(byId.get('midtrans-qris')?.checkout_mode).toBe('inline_qr');
    expect(byId.get('bank_transfer')?.checkout_mode).toBe('snap_popup');
    expect(byId.get('bca_va')?.checkout_mode).toBe('snap_popup');
    expect(byId.get('gopay')?.checkout_mode).toBe('snap_popup');
    expect(byId.get('ovo')?.checkout_mode).toBe('redirect');
  });

  it('prioritizes bank transfer and virtual account before e-wallets when QRIS is unavailable', async () => {
    const { env } = supportEnv();
    supportMocks.listTrakteerPaymentMethods.mockResolvedValueOnce([
      {
        id: 'ovo', label: 'OVO', status: 'available', description: 'Bayar dengan OVO',
        group_label: 'E-wallet', gateway: 'xendit', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'bca_va', label: 'BCA Virtual Account', status: 'available', description: 'Virtual account BCA',
        group_label: 'Virtual Account', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
      {
        id: 'bank_transfer', label: 'Bank Transfer', status: 'available', description: 'Transfer bank',
        group_label: 'Bank Transfer', gateway: 'midtrans', min_price: 1000, max_price: null,
        fee: null, fee_percent: null,
      },
    ]);

    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/public/support/info'),
      env,
      executionContext,
    );
    const payload = await response.json() as {
      default_payment_method: string | null;
      checkout_mode: string | null;
      payment_methods: Array<{ id: string }>;
    };

    expect(response.status).toBe(200);
    expect(payload.default_payment_method).toBe('bank_transfer');
    expect(payload.checkout_mode).toBe('redirect');
    expect(payload.payment_methods.map((method) => method.id)).toEqual(['bank_transfer', 'bca_va', 'ovo']);
  });

  it('reports a QRIS-safe unit range when provider limits exceed the creator unit price', async () => {
    const { env } = supportEnv();
    supportMocks.listTrakteerPaymentMethods.mockResolvedValueOnce([{
      id: 'midtrans-qris', label: 'QRIS', status: 'available', description: 'Scan QRIS',
      group_label: 'QRIS', gateway: 'midtrans', min_price: 6000, max_price: 12000,
      fee: null, fee_percent: null,
    }]);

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

  it('hides a verified method when no whole creator unit fits its upstream price limits', async () => {
    const { env } = supportEnv();
    supportMocks.listTrakteerPaymentMethods.mockResolvedValueOnce([{
      id: 'midtrans-qris', label: 'QRIS', status: 'available', description: 'Scan QRIS',
      group_label: 'QRIS', gateway: 'midtrans', min_price: 6000, max_price: 9000,
      fee: null, fee_percent: null,
    }]);
    supportMocks.getTrakteerUnitPrice.mockResolvedValueOnce(10000);

    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/public/support/info'),
      env,
      executionContext,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      default_payment_method: null,
      payment_methods: [],
      min_units: null,
      max_units: null,
    });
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
