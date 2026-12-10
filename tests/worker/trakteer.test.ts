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

  it('reads the current unit price and rejects non-integer IDR pricing', async () => {
    await expect(getTrakteerUnitPrice('creator-1')).resolves.toBe(5000);
    sdk.getUserDetails.mockResolvedValueOnce({ active_unit: { data: { id: 'unit-1', price: '5000.5' } } });
    await expect(getTrakteerUnitPrice('creator-1')).rejects.toMatchObject({ code: 'trakteer_unit_price_invalid' });
  });

  it('requires an exact unit multiple unless rounding up is explicit and enforces method bounds', async () => {
    expect(planTrakteerUnits(10_000, 5000, null)).toEqual({
      units: 2, amount: 10_000, requested_amount: 10_000, unit_price: 5000,
    });
    expect(() => planTrakteerUnits(7500, 5000, null)).toThrow(/kelipatan harga unit/);
    expect(planTrakteerUnits(7500, 5000, 'up')).toMatchObject({ units: 2, amount: 10_000, requested_amount: 7500 });
    expect(() => planTrakteerUnits(1500, 5000, null)).toThrow(/kelipatan harga unit/);
    expect(planTrakteerUnits(1500, 5000, 'up')).toEqual({
      units: 1, amount: 5000, requested_amount: 1500, unit_price: 5000,
    });
    const method = await getSupportedTrakteerMethod('qris');
    expect(() => validateTrakteerMethodAmount(method, 500)).toThrow(/Nominal minimal/);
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
