import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '../../src/worker/errors';

const sdk = vi.hoisted(() => ({
  getPaymentMethods: vi.fn(),
  getUserDetails: vi.fn(),
  createPayment: vi.fn(),
  getTotalAmount: vi.fn(),
}));

vi.mock('@fomnn/trakteer', () => {
  class TrakteerHttpError extends Error {
    status: number;
    body: string;
    constructor(status: number, body = '') {
      super('Trakteer HTTP error');
      this.status = status;
      this.body = body;
    }
  }
  class TrakteerBlockedError extends TrakteerHttpError {
    rayId?: string;
    constructor(status: number, body: string, url: string, rayId?: string) {
      super(status, body);
      this.rayId = rayId;
      this.message = `blocked: ${url}`;
    }
  }
  return {
    TrakteerHttpError,
    TrakteerBlockedError,
    TrakteerPayment: {
      getPaymentMethods: sdk.getPaymentMethods,
      createPayment: sdk.createPayment,
      getTotalAmount: sdk.getTotalAmount,
    },
    TrakteerUser: { getUserDetails: sdk.getUserDetails },
  };
});

import {
  createTrakteerSession,
  getSupportedTrakteerMethod,
  getTrakteerUnitPrice,
  listTrakteerPaymentMethods,
  planTrakteerUnits,
  validateTrakteerCheckoutUrl,
  validateTrakteerMethodAmount,
} from '../../src/worker/trakteer';

describe('Trakteer SDK adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdk.getPaymentMethods.mockResolvedValue({
      qris: {
        label: 'QRIS', description: 'Scan QR', group_label: 'E-wallet', gateway: 'midtrans',
        min_price: 1000, max_price: null, fee: 400, fee_percent: 0, status: 'available', login_required: false,
      },
      old_method: {
        label: 'Old method', description: '', group_label: '', gateway: 'midtrans',
        min_price: null, max_price: null, fee: 0, status: 'disabled', login_required: false,
      },
      login_only: {
        label: 'Login only', description: '', group_label: '', gateway: 'trakteer',
        min_price: null, max_price: null, fee: 0, status: 'available', login_required: true,
      },
    });
    sdk.getUserDetails.mockResolvedValue({ active_unit: { data: { id: 'unit-1', price: '5000' } } });
    sdk.createPayment.mockResolvedValue({ url: new URL('https://trakteer.id/payment-status/order-1'), qrString: '000201payload' });
    sdk.getTotalAmount.mockResolvedValue({ total_price: 15_200 });
  });

  it('filters out unavailable and login-only methods', async () => {
    await expect(listTrakteerPaymentMethods()).resolves.toEqual([
      expect.objectContaining({ id: 'qris', label: 'QRIS', gateway: 'midtrans', fee: 400 }),
    ]);
    await expect(getSupportedTrakteerMethod('old_method')).rejects.toMatchObject({ code: 'unsupported_payment_method' });
  });

  it('explains an unreadable Trakteer response and logs only safe diagnostics', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    sdk.getPaymentMethods.mockRejectedValueOnce(
      new Error('Unexpected non-JSON response from https://api.trakteer.id/v2/fe/payment-methods: private response body'),
    );

    try {
      await expect(listTrakteerPaymentMethods('req-method-list-1')).rejects.toMatchObject({
        status: 502,
        code: 'trakteer_invalid_response',
        message: expect.stringContaining('CGS menerima respons Trakteer yang tidak sesuai format saat mengambil daftar metode pembayaran'),
      });
      expect(log).toHaveBeenCalledWith('CGS Trakteer upstream request failed', expect.objectContaining({
        request_id: 'req-method-list-1',
        operation: 'list_payment_methods',
        error_name: 'Error',
      }));
      expect(JSON.stringify(log.mock.calls)).not.toContain('private response body');
    } finally {
      log.mockRestore();
    }
  });

  it('identifies Trakteer timeouts separately from malformed responses', async () => {
    sdk.getPaymentMethods.mockRejectedValueOnce(
      new Error('Trakteer request timed out after 15000 ms: https://api.trakteer.id/v2/fe/payment-methods'),
    );

    await expect(listTrakteerPaymentMethods()).rejects.toMatchObject({
      status: 504,
      code: 'trakteer_timeout',
      message: expect.stringContaining('Waktu tunggu habis saat CGS mengambil daftar metode pembayaran'),
    });
  });

  it('makes generic upstream errors clear that failure is on the CGS-to-Trakteer path', async () => {
    sdk.getPaymentMethods.mockRejectedValueOnce(new TypeError('fetch failed'));

    await expect(listTrakteerPaymentMethods()).rejects.toMatchObject({
      status: 502,
      code: 'trakteer_unavailable',
      message: expect.stringContaining('Ini terjadi pada jalur CGS → Trakteer'),
    });
  });

  it('reads the current unit price and rejects non-integer IDR pricing', async () => {
    await expect(getTrakteerUnitPrice('creator-1')).resolves.toBe(5000);
    sdk.getUserDetails.mockResolvedValueOnce({ active_unit: { data: { id: 'unit-1', price: '5000.5' } } });
    await expect(getTrakteerUnitPrice('creator-1')).rejects.toMatchObject({ code: 'trakteer_unit_price_invalid' });
  });

  it('rounds using the creator-defined whole-unit price and enforces method bounds', async () => {
    expect(planTrakteerUnits(10_000, 1000, null)).toEqual({
      units: 10, amount: 10_000, requested_amount: 10_000, unit_price: 1000,
    });
    expect(() => planTrakteerUnits(7500, 1000, null)).toThrow(/Rp 1.000/);
    expect(planTrakteerUnits(7500, 1000, 'up')).toEqual({
      units: 8, amount: 8000, requested_amount: 7500, unit_price: 1000,
    });
    expect(() => planTrakteerUnits(1500, 1000, null)).toThrow(/Rp 1.000/);
    expect(() => planTrakteerUnits(0, 1000, 'up')).toThrow(/antara 1 dan/);
    expect(planTrakteerUnits(1500, 1000, 'up')).toEqual({
      units: 2, amount: 2000, requested_amount: 1500, unit_price: 1000,
    });
    const belowMinimumRequest = planTrakteerUnits(500, 1000, 'up');
    expect(belowMinimumRequest).toEqual({ units: 1, amount: 1000, requested_amount: 500, unit_price: 1000 });

    for (const unitPrice of [2500, 10_000, 20_000, 45_000]) {
      expect(planTrakteerUnits(500, unitPrice, 'up')).toEqual({
        units: 1, amount: unitPrice, requested_amount: 500, unit_price: unitPrice,
      });
    }
    expect(planTrakteerUnits(1500, 2500, 'up')).toEqual({
      units: 1, amount: 2500, requested_amount: 1500, unit_price: 2500,
    });

    const method = await getSupportedTrakteerMethod('qris');
    expect(() => validateTrakteerMethodAmount(method, 500)).toThrow(/Nominal minimal/);
    expect(() => validateTrakteerMethodAmount(method, belowMinimumRequest.amount)).not.toThrow();
  });

  it('creates a private provider session with a reference code and persists only payment instructions', async () => {
    const method = await getSupportedTrakteerMethod('qris');
    const plan = planTrakteerUnits(15_000, 5000, null);
    const result = await createTrakteerSession({
      creatorUserId: 'creator-1',
      paymentMethod: 'qris',
      referenceCode: 'CGSABC123DEFG',
      phone: null,
      cashtag: null,
      requestedAmount: 15_000,
      plan,
      method,
    });

    expect(result).toMatchObject({
      provider: 'trakteer', payment_method: 'qris', payment_method_label: 'QRIS',
      units: 3, unit_price: 5000, amount: 15_000, total_price: 15_200,
      checkout_url: null, qr_string: '000201payload',
    });
    expect(sdk.createPayment).toHaveBeenCalledWith(
      'creator-1', 'qris', 3,
      expect.objectContaining({ support_message: '[CGSABC123DEFG]', is_private: true, is_anonym: true }),
      expect.objectContaining({ fetch: expect.any(Function) }),
    );
  });

  it('creates one whole creator-defined minimum unit for a below-unit request', async () => {
    const method = await getSupportedTrakteerMethod('qris');
    const plan = planTrakteerUnits(500, 1000, 'up');
    sdk.getTotalAmount.mockResolvedValueOnce({ total_price: 1200 });

    await createTrakteerSession({
      creatorUserId: 'creator-1',
      paymentMethod: 'qris',
      referenceCode: 'CGSABC123DEFG',
      phone: null,
      cashtag: null,
      requestedAmount: 500,
      plan,
      method,
    });

    expect(sdk.createPayment).toHaveBeenCalledWith(
      'creator-1', 'qris', 1,
      expect.objectContaining({ support_message: '[CGSABC123DEFG]' }),
      expect.objectContaining({ fetch: expect.any(Function) }),
    );
    expect(sdk.getTotalAmount).toHaveBeenCalledWith(
      'qris', 1000, true, expect.objectContaining({ fetch: expect.any(Function) }),
    );
  });

  it('accepts only HTTPS checkout URLs on provider hosts', () => {
    expect(validateTrakteerCheckoutUrl('https://app.midtrans.com/snap/v4/redirection/token')).toContain('app.midtrans.com');
    expect(() => validateTrakteerCheckoutUrl('http://trakteer.id/pay')).toThrow(HttpError);
    expect(() => validateTrakteerCheckoutUrl('https://evil.example/pay')).toThrow(HttpError);
    expect(() => validateTrakteerCheckoutUrl('https://user@trakteer.id/pay')).toThrow(HttpError);
  });

  it('surfaces Cloudflare blocks without exposing upstream response bodies', async () => {
    const method = await getSupportedTrakteerMethod('qris');
    sdk.createPayment.mockRejectedValueOnce(new (await import('@fomnn/trakteer')).TrakteerBlockedError(403, 'private body', 'https://trakteer.id', 'ray123'));
    const plan = planTrakteerUnits(5000, 5000, null);
    await expect(createTrakteerSession({
      creatorUserId: 'creator-1', paymentMethod: 'qris', referenceCode: 'CGSABC123DEFG',
      phone: null, cashtag: null, requestedAmount: 5000, plan, method,
    })).rejects.toMatchObject({ status: 503, code: 'trakteer_blocked' });
  });
});
