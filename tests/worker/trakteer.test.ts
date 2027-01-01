import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '../../src/worker/errors';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';
import { makeQrisPayload } from '../helpers/qris';

const trakteerApi = vi.hoisted(() => ({
  getPaymentMethods: vi.fn(),
  getCreatorDetails: vi.fn(),
  createPayment: vi.fn(),
  getPaymentTotal: vi.fn(),
}));

vi.mock('../../src/worker/trakteer-client', () => {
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
    constructor(status: number, body: string, rayId?: string) {
      super(status, body);
      this.rayId = rayId;
      this.message = 'blocked';
    }
  }
  return {
    TrakteerHttpError,
    TrakteerBlockedError,
    getTrakteerPaymentMethods: trakteerApi.getPaymentMethods,
    getTrakteerCreatorDetails: trakteerApi.getCreatorDetails,
    createTrakteerPayment: trakteerApi.createPayment,
    getTrakteerPaymentTotal: trakteerApi.getPaymentTotal,
  };
});

import {
  createTrakteerSession,
  getPublicSupportPaymentCategory,
  getTrakteerMethodRequiredFields,
  getSupportedTrakteerMethod,
  guardedTrakteerFetch,
  getTrakteerUnitPrice,
  listTrakteerPaymentMethods,
  planTrakteerUnits,
  sanitizeGatewayCheckoutUrl,
  sanitizePublicSupportCheckoutUrl,
  validateTrakteerCheckoutUrl,
  validateTrakteerMethodAmount,
} from '../../src/worker/trakteer';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CGS Trakteer integration adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    trakteerApi.getPaymentMethods.mockResolvedValue({
      qris: {
        label: 'QRIS', description: 'Scan QR', group_label: 'E-wallet', gateway: 'midtrans',
        min_price: 1000, max_price: null, fee: 400, fee_percent: 0, status: 'available', login_required: false,
      },
      ovo: {
        label: 'OVO', description: 'Bayar dengan OVO', group_label: 'E-wallet', gateway: 'xendit',
        min_price: 1000, max_price: null, fee: 250, fee_percent: 0, status: 'available', login_required: false,
      },
      gopay: {
        label: 'GoPay', description: 'Bayar dengan GoPay', group_label: 'E-wallet', gateway: 'midtrans',
        min_price: 1000, max_price: null, fee: 300, fee_percent: 0, status: 'available', login_required: false,
      },
      synthetic_flip_fixture: {
        label: 'Synthetic Flip fixture', description: '', group_label: 'Test only', gateway: 'flip',
        min_price: 1000, max_price: null, fee: null, fee_percent: null, status: 'available', login_required: false,
      },
      synthetic_ipay88_fixture: {
        label: 'Synthetic iPay88 fixture', description: '', group_label: 'Test only', gateway: 'ipay88',
        min_price: 1000, max_price: null, fee: null, fee_percent: null, status: 'available', login_required: false,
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
    trakteerApi.getCreatorDetails.mockResolvedValue({ active_unit: { data: { id: 'unit-1', price: '5000' } } });
    trakteerApi.createPayment.mockResolvedValue({ url: new URL('https://trakteer.id/payment-status/order-1'), qrString: '000201payload' });
    trakteerApi.getPaymentTotal.mockResolvedValue({ payment_method: 'qris', price: 15_000, total_price: 15_200 });
  });

  it('only returns currently available methods for checkout selection', async () => {
    await expect(listTrakteerPaymentMethods()).resolves.toEqual([
      expect.objectContaining({ id: 'qris', label: 'QRIS', gateway: 'midtrans', fee: 400, status: 'available' }),
      expect.objectContaining({ id: 'ovo', label: 'OVO', gateway: 'xendit', fee: 250, status: 'available' }),
      expect.objectContaining({ id: 'gopay', label: 'GoPay', gateway: 'midtrans', fee: 300, status: 'available' }),
    ]);
    await expect(getSupportedTrakteerMethod('old_method')).rejects.toMatchObject({ code: 'unsupported_payment_method' });
    await expect(getSupportedTrakteerMethod('synthetic_flip_fixture')).rejects.toMatchObject({ code: 'unsupported_payment_method' });
    await expect(getSupportedTrakteerMethod('synthetic_ipay88_fixture')).rejects.toMatchObject({ code: 'unsupported_payment_method' });
  });

  it('includes disabled methods only when requested for status display', async () => {
    const methods = await listTrakteerPaymentMethods(undefined, true);
    expect(methods).toEqual([
      expect.objectContaining({ id: 'qris', status: 'available' }),
      expect.objectContaining({ id: 'ovo', status: 'available' }),
      expect.objectContaining({ id: 'gopay', status: 'available' }),
      expect.objectContaining({ id: 'old_method', label: 'Old method', status: 'disabled' }),
    ]);
    expect(methods.some((method) => method.id === 'login_only')).toBe(false);
    await expect(getSupportedTrakteerMethod('old_method')).rejects.toMatchObject({ code: 'unsupported_payment_method' });
  });

  it('exposes disabled labels only through the explicit availability-status option', async () => {
    const env = { 'bin-pay': {} } as unknown as Env;
    const context = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const selectableResponse = await worker.fetch(new Request('https://pay.cgs.my.id/api/v1/payment-methods'), env, context);
    const selectablePayload = await selectableResponse.json() as { data: Array<{ id: string; status: string }> };
    expect(selectableResponse.status).toBe(200);
    expect(selectablePayload.data.some((method) => method.id === 'old_method')).toBe(false);

    const statusResponse = await worker.fetch(new Request('https://pay.cgs.my.id/api/v1/payment-methods?include_unavailable=true'), env, context);
    const statusPayload = await statusResponse.json() as { data: Array<{ id: string; status: string }> };
    expect(statusResponse.status).toBe(200);
    expect(statusPayload.data).toContainEqual(expect.objectContaining({ id: 'old_method', status: 'disabled' }));
  });

  it('accepts the current Midtrans QRIS method ID returned by Trakteer', async () => {
    trakteerApi.getPaymentMethods.mockResolvedValueOnce({
      'midtrans-qris': {
        label: 'QRIS', description: 'Siapkan app yang mendukung scan QRIS', group_label: 'E-wallet and QRIS',
        gateway: 'midtrans', min_price: 1500, max_price: 10_000_000,
        fee: null, fee_percent: null, status: 'available', login_required: false,
      },
    });

    await expect(getSupportedTrakteerMethod('midtrans-qris')).resolves.toMatchObject({
      label: 'QRIS', gateway: 'midtrans', min_price: 1500, max_price: 10_000_000,
    });
  });

  it('classifies only supported public Support QRIS, e-wallet, bank-transfer, and virtual-account methods', () => {
    const classify = (id: string, label: string, group_label: string, gateway: string | null) =>
      getPublicSupportPaymentCategory({ id, label, group_label, gateway });

    expect(classify('midtrans-qris', 'QRIS', 'E-wallet and QRIS', 'midtrans')).toBe('qris');
    expect(classify('gopay', 'GoPay', 'E-wallet', 'midtrans')).toBe('e_wallet');
    expect(classify('ovo', 'OVO', 'E-wallet', 'xendit')).toBe('e_wallet');
    expect(classify('bca_va', 'BCA Virtual Account', 'Virtual Account', 'midtrans')).toBe('virtual_account');
    expect(classify('bank_transfer', 'Bank Transfer', 'Bank Transfer', 'xendit')).toBe('bank_transfer');
    expect(classify('credit-card', 'Kartu kredit', 'Credit Card', 'midtrans')).toBeNull();
    expect(classify('gopay', 'GoPay', 'E-wallet', 'flip')).toBeNull();
    expect(classify('xendit-qris', 'QRIS', 'QRIS', 'xendit')).toBeNull();
  });

  it('normalizes method IDs before selecting method-specific required fields', () => {
    expect(getTrakteerMethodRequiredFields(' OVO ', 'xendit')).toEqual(['phone']);
    expect(getTrakteerMethodRequiredFields(' LinkAja ', 'xendit')).toEqual(['phone']);
    expect(getTrakteerMethodRequiredFields('LinkAja', 'midtrans')).toEqual([]);
    expect(getTrakteerMethodRequiredFields(' JENIUS ', 'xendit')).toEqual(['cashtag']);
    expect(getTrakteerMethodRequiredFields('BCA_VA', 'midtrans')).toEqual([]);
  });

  it('explains an unreadable Trakteer response and logs only safe diagnostics', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    trakteerApi.getPaymentMethods.mockRejectedValueOnce(
      new Error('Unexpected non-JSON response from https://api.trakteer.id/v2/fe/payment-methods: private response body'),
    );

    try {
      await expect(listTrakteerPaymentMethods('req-method-list-1')).rejects.toMatchObject({
        status: 502,
        code: 'trakteer_invalid_response',
        message: expect.stringContaining('Zevo Pay menerima respons Trakteer yang tidak sesuai format saat mengambil daftar metode pembayaran'),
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
    trakteerApi.getPaymentMethods.mockRejectedValueOnce(
      new Error('Trakteer request timed out after 15000 ms: https://api.trakteer.id/v2/fe/payment-methods'),
    );

    await expect(listTrakteerPaymentMethods()).rejects.toMatchObject({
      status: 504,
      code: 'trakteer_timeout',
      message: expect.stringContaining('Waktu tunggu habis saat Zevo Pay mengambil daftar metode pembayaran'),
    });
  });

  it('makes generic upstream errors clear that failure is on the Zevo-Pay-to-Trakteer path', async () => {
    trakteerApi.getPaymentMethods.mockRejectedValueOnce(new TypeError('fetch failed'));

    await expect(listTrakteerPaymentMethods()).rejects.toMatchObject({
      status: 502,
      code: 'trakteer_unavailable',
      message: expect.stringContaining('Ini terjadi pada jalur Zevo Pay → Trakteer'),
    });
  });

  it('reads the current unit price and rejects non-integer IDR pricing', async () => {
    await expect(getTrakteerUnitPrice('creator-1')).resolves.toBe(5000);
    trakteerApi.getCreatorDetails.mockResolvedValueOnce({ active_unit: { data: { id: 'unit-1', price: '5000.5' } } });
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
      provider: 'trakteer', gateway: 'midtrans', payment_method: 'qris', payment_method_label: 'QRIS',
      units: 3, unit_price: 5000, amount: 15_000, total_price: 15_200, estimated_fee: 200,
      checkout_url: null, qr_string: '000201payload',
    });
    expect(trakteerApi.createPayment).toHaveBeenCalledWith(
      'creator-1', 'qris', 3,
      expect.objectContaining({ display_name: 'Zevo Pay', support_message: '[CGSABC123DEFG]', is_private: true, is_anonym: true }),
      expect.objectContaining({ fetch: expect.any(Function) }),
    );
    expect(trakteerApi.createPayment.mock.calls[0]?.[3]).not.toHaveProperty('guest_email');
  });

  it('forwards explicit per-app donor settings without changing the legacy session defaults', async () => {
    const method = await getSupportedTrakteerMethod('qris');
    const plan = planTrakteerUnits(15_000, 5000, null);

    await createTrakteerSession({
      creatorUserId: 'creator-1',
      paymentMethod: 'qris',
      referenceCode: 'QRN-A39C9B325E',
      phone: null,
      cashtag: null,
      requestedAmount: 15_000,
      plan,
      method,
      displayName: 'Alya Pratama',
      isAnonym: false,
      isPrivate: false,
      isShowingEmail: true,
      supportMessage: 'Terima kasih.\nSupport: QuranKu | QRN-A39C9B325E',
    });

    expect(trakteerApi.createPayment).toHaveBeenCalledWith(
      'creator-1', 'qris', 3,
      expect.objectContaining({
        display_name: 'Alya Pratama',
        is_anonym: false,
        is_private: false,
        is_showing_email: true,
        support_message: 'Terima kasih.\nSupport: QuranKu | QRN-A39C9B325E',
      }),
      expect.objectContaining({ fetch: expect.any(Function) }),
    );
  });

  it('uses the Zevo support email only for public Support provider sessions', async () => {
    const method = await getSupportedTrakteerMethod('qris');
    const plan = planTrakteerUnits(15_000, 5000, null);

    await createTrakteerSession({
      creatorUserId: 'creator-1',
      paymentMethod: 'qris',
      referenceCode: 'CGSSUPPORT1234',
      phone: null,
      cashtag: null,
      requestedAmount: 15_000,
      plan,
      method,
      publicSupport: true,
    });

    expect(trakteerApi.createPayment).toHaveBeenCalledWith(
      'creator-1', 'qris', 3,
      expect.objectContaining({ guest_email: 'cofee@zevo.biz.id', is_showing_email: false }),
      expect.objectContaining({ fetch: expect.any(Function) }),
    );
  });

  it('keeps the payer-facing QR amount separate from Trakteer transaction and fee-preview amounts', async () => {
    const methodDetails = {
      label: 'QRIS', description: 'Siapkan app yang mendukung scan QRIS', group_label: 'E-wallet and QRIS',
      gateway: 'midtrans', min_price: 1500, max_price: 10_000_000,
      fee: null, fee_percent: null, status: 'available' as const, login_required: false,
    };
    trakteerApi.getPaymentMethods.mockResolvedValueOnce({ 'midtrans-qris': methodDetails });
    trakteerApi.createPayment.mockResolvedValueOnce({
      url: new URL('https://trakteer.id/payment-status/order-qris-amount'),
      qrString: makeQrisPayload('5292.00'),
    });
    trakteerApi.getPaymentTotal.mockResolvedValueOnce({
      payment_method: 'midtrans-qris', price: 5040, total_price: 5040,
    });
    const method = await getSupportedTrakteerMethod('midtrans-qris');
    const plan = planTrakteerUnits(5040, 5040, null);

    const result = await createTrakteerSession({
      creatorUserId: 'creator-1',
      paymentMethod: 'midtrans-qris',
      referenceCode: 'CGSQRIS123456',
      phone: null,
      cashtag: null,
      requestedAmount: 5040,
      plan,
      method,
    });

    expect(result).toMatchObject({
      amount: 5040,
      total_price: 5040,
      estimated_fee: 0,
      qr_amount: 5292,
      qr_string: makeQrisPayload('5292.00'),
    });
    expect(trakteerApi.getPaymentTotal).toHaveBeenCalledWith(
      'midtrans-qris', 5040, true, expect.objectContaining({ fetch: expect.any(Function) }),
    );
  });

  it('creates non-QRIS GoPay instructions with a validated hosted Midtrans checkout', async () => {
    const method = await getSupportedTrakteerMethod('gopay');
    const plan = planTrakteerUnits(5000, 5000, null);
    const checkoutUrl = 'https://app.midtrans.com/snap/v4/redirection/snap-gopay-test';
    trakteerApi.createPayment.mockResolvedValueOnce({ url: new URL(checkoutUrl) });
    trakteerApi.getPaymentTotal.mockResolvedValueOnce({ payment_method: 'gopay', price: 5000, total_price: 5300 });

    const result = await createTrakteerSession({
      creatorUserId: 'creator-1',
      paymentMethod: 'gopay',
      referenceCode: 'CGSGPY123456',
      phone: null,
      cashtag: null,
      requestedAmount: 5000,
      plan,
      method,
    });

    expect(result).toMatchObject({
      provider: 'trakteer',
      gateway: 'midtrans',
      payment_method: 'gopay',
      payment_method_label: 'GoPay',
      checkout_url: checkoutUrl,
      qr_string: null,
      estimated_fee: 300,
    });
  });

  it('does not return a hosted destination from a public Support session', async () => {
    const method = await getSupportedTrakteerMethod('ovo');
    const plan = planTrakteerUnits(5000, 5000, null);
    trakteerApi.createPayment.mockResolvedValueOnce({ url: new URL('https://trakteer.id/payment-status/ovo-order-123') });
    trakteerApi.getPaymentTotal.mockResolvedValueOnce({ payment_method: 'ovo', price: 5000, total_price: 5250 });

    const result = await createTrakteerSession({
      creatorUserId: 'creator-1',
      paymentMethod: 'ovo',
      referenceCode: 'CGSOVO123456',
      phone: '081234567890',
      cashtag: null,
      requestedAmount: 5000,
      plan,
      method,
      publicSupport: true,
    });

    expect(result).toMatchObject({
      payment_method: 'ovo',
      payment_method_group: 'E-wallet',
      checkout_url: null,
      qr_string: null,
    });
  });

  it('ignores a fee quote for a different method and logs only a safe mismatch summary', async () => {
    const method = await getSupportedTrakteerMethod('qris');
    const plan = planTrakteerUnits(5000, 5000, null);
    trakteerApi.getPaymentTotal.mockResolvedValueOnce({ payment_method: 'ovo', price: 5000, total_price: 5300 });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const result = await createTrakteerSession({
        creatorUserId: 'creator-1', paymentMethod: 'qris', referenceCode: 'CGSABC123DEFG',
        phone: null, cashtag: null, requestedAmount: 5000, plan, method,
      }, 'req-fee-mismatch');

      expect(result.total_price).toBeNull();
      expect(result.estimated_fee).toBeNull();
      expect(warning).toHaveBeenCalledWith('CGS Trakteer fee preview did not match the checkout request', {
        request_id: 'req-fee-mismatch', operation: 'read_payment_total',
        payment_method_matches: false, amount_matches: true,
      });
    } finally {
      warning.mockRestore();
    }
  });

  it('creates one whole creator-defined minimum unit for a below-unit request', async () => {
    const method = await getSupportedTrakteerMethod('qris');
    const plan = planTrakteerUnits(500, 1000, 'up');
    trakteerApi.getPaymentTotal.mockResolvedValueOnce({ payment_method: 'qris', price: 1000, total_price: 1200 });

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

    expect(trakteerApi.createPayment).toHaveBeenCalledWith(
      'creator-1', 'qris', 1,
      expect.objectContaining({ support_message: '[CGSABC123DEFG]' }),
      expect.objectContaining({ fetch: expect.any(Function) }),
    );
    expect(trakteerApi.getPaymentTotal).toHaveBeenCalledWith(
      'qris', 1000, true, expect.objectContaining({ fetch: expect.any(Function) }),
    );
  });

  it('keeps generic gateway URLs exact and never exposes hosted destinations for public Support', () => {
    expect(sanitizeGatewayCheckoutUrl('https://checkout.xendit.co/sessions/session-1')).toBe('https://checkout.xendit.co/sessions/session-1');
    expect(sanitizeGatewayCheckoutUrl('https://app.midtrans.com/snap/v4/redirection/token')).toBe('https://app.midtrans.com/snap/v4/redirection/token');
    expect(sanitizeGatewayCheckoutUrl('https://trakteer.id/payment-status/order-1')).toBeNull();
    expect(sanitizeGatewayCheckoutUrl('https://xen.to/short-code')).toBeNull();
    expect(sanitizeGatewayCheckoutUrl('https://evil.example/checkout')).toBeNull();
    for (const url of [
      'https://trakteer.id/payment-status/order-1',
      'https://app.midtrans.com/snap/v4/redirection/token',
      'https://app.sandbox.midtrans.com/snap/v4/redirection/sandbox-token',
      'https://evil.example/collect',
    ]) {
      expect(sanitizePublicSupportCheckoutUrl(url)).toBeNull();
    }
    expect(validateTrakteerCheckoutUrl('https://trakteer.id/payment-status/order-1')).toContain('trakteer.id');
    expect(validateTrakteerCheckoutUrl('https://checkout.xendit.co/sessions/session-1')).toContain('checkout.xendit.co');
    expect(validateTrakteerCheckoutUrl('https://xen.to/short-code')).toContain('xen.to');
    expect(validateTrakteerCheckoutUrl('https://app.midtrans.com/snap/v4/redirection/token')).toContain('app.midtrans.com');

    for (const url of [
      'http://trakteer.id/pay',
      'https://evil.example/pay',
      'https://user@trakteer.id/pay',
      'https://evil.xendit.co/pay',
      'https://midtrans.com.attacker.example/pay',
      'https://api.trakteer.id/v2/fe/payment-methods',
      'https://app.midtrans.com:8443/snap/pay',
    ]) {
      expect(() => validateTrakteerCheckoutUrl(url), url).toThrow(HttpError);
    }
  });

  it('rejects an untrusted initial URL without issuing a network request', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    await expect(guardedTrakteerFetch('https://evil.example/internal'))
      .rejects.toThrow(/guarded redirect policy/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('follows same-origin redirects manually and preserves a bounded redirect policy', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(new Response(null, {
      status: 302,
      headers: { location: '/v2/fe/payment-methods?source=redirect' },
    }));
    fetchMock.mockResolvedValueOnce(new Response('{"data":{}}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await guardedTrakteerFetch('https://api.trakteer.id/v2/fe/payment-methods');

    expect(await response.json()).toEqual({ data: {} });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(firstInit.redirect).toBe('manual');
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe('https://api.trakteer.id/v2/fe/payment-methods?source=redirect');
  });

  it('allows only an exact partner checkout redirect for GET and strips request credentials', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(new Response(null, {
      status: 302,
      headers: { location: 'https://checkout.xendit.co/sessions/session-1' },
    }));
    fetchMock.mockResolvedValueOnce(new Response('checkout', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await guardedTrakteerFetch('https://api.trakteer.id/v2/fe/payment-methods', {
      method: 'GET',
      headers: {
        accept: 'application/json',
        authorization: 'Bearer private',
        cookie: 'session=private',
        'x-csrf-token': 'private',
        'x-custom-secret': 'private',
      },
    });

    expect(await response.text()).toBe('checkout');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const forwardedHeaders = new Headers(secondInit.headers);
    expect(forwardedHeaders.get('accept')).toBe('application/json');
    expect(forwardedHeaders.get('authorization')).toBeNull();
    expect(forwardedHeaders.get('cookie')).toBeNull();
    expect(forwardedHeaders.get('x-csrf-token')).toBeNull();
    expect(forwardedHeaders.get('x-custom-secret')).toBeNull();
  });

  it('rejects wildcard-looking, untrusted, and non-default-port redirect targets', async () => {
    for (const location of [
      'https://evil.xendit.co/sessions/1',
      'https://midtrans.com.attacker.example/snap/1',
      'https://app.midtrans.com:8443/snap/1',
      'http://trakteer.id/insecure',
    ]) {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, {
        status: 302,
        headers: { location },
      }));
      vi.stubGlobal('fetch', fetchMock);

      await expect(guardedTrakteerFetch('https://api.trakteer.id/v2/fe/payment-methods'))
        .rejects.toThrow(/guarded redirect policy/);
      expect(fetchMock).toHaveBeenCalledOnce();
      vi.unstubAllGlobals();
    }
  });

  it('converts a cross-origin 302 payment POST to a credential-free partner GET', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(new Response(null, {
      status: 302,
      headers: { location: 'https://app.midtrans.com/snap/v4/redirection/token' },
    }));
    fetchMock.mockResolvedValueOnce(new Response('snap checkout', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await guardedTrakteerFetch('https://trakteer.id/pay/midtrans/gopay', {
      method: 'POST',
      headers: { cookie: 'session=secret', 'x-csrf-token': 'secret', 'content-type': 'application/json' },
      body: JSON.stringify({ payment_method: 'gopay' }),
    });

    expect(await response.text()).toBe('snap checkout');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(secondInit.method).toBe('GET');
    expect(secondInit.body).toBeUndefined();
    const forwardedHeaders = new Headers(secondInit.headers);
    expect(forwardedHeaders.get('cookie')).toBeNull();
    expect(forwardedHeaders.get('x-csrf-token')).toBeNull();
    expect(forwardedHeaders.get('content-type')).toBeNull();
  });

  it('never forwards a cross-origin payment POST to a partner checkout', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, {
      status: 307,
      headers: { location: 'https://app.midtrans.com/snap/v4/redirection/token' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(guardedTrakteerFetch('https://trakteer.id/pay/midtrans/qris', {
      method: 'POST',
      headers: { cookie: 'session=secret', 'x-csrf-token': 'secret' },
      body: JSON.stringify({ payment_method: 'qris' }),
    })).rejects.toThrow(/guarded redirect policy/);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('stops after at most three redirects', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => new Response(null, {
      status: 302,
      headers: { location: '/still-redirecting' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(guardedTrakteerFetch('https://api.trakteer.id/v2/fe/payment-methods'))
      .rejects.toThrow(/guarded redirect policy/);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('reports redirect policy failures with the selected gateway and sanitized diagnostics', async () => {
    const method = await getSupportedTrakteerMethod('qris');
    const plan = planTrakteerUnits(5000, 5000, null);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, {
      status: 302,
      headers: { location: 'https://evil.xendit.co/collect' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    trakteerApi.createPayment.mockImplementationOnce(async (...args) => {
      const options = args[4] as { fetch: typeof fetch };
      return options.fetch('https://api.trakteer.id/v2/fe/payment-methods');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      await expect(createTrakteerSession({
        creatorUserId: 'creator-1', paymentMethod: 'qris', referenceCode: 'CGSABC123DEFG',
        phone: null, cashtag: null, requestedAmount: 5000, plan, method,
      }, 'req-partner-redirect')).rejects.toMatchObject({
        status: 502,
        code: 'trakteer_redirect_rejected',
        message: expect.stringContaining('Zevo Pay → Trakteer → Midtrans'),
      });
      expect(log).toHaveBeenCalledWith('CGS Trakteer upstream request failed', expect.objectContaining({
        request_id: 'req-partner-redirect',
        operation: 'create_payment_session',
        payment_gateway: 'midtrans',
        redirect_failure: 'untrusted_redirect_host',
        redirect_status: 302,
        redirect_host: 'evil.xendit.co',
      }));
      expect(JSON.stringify(log.mock.calls)).not.toContain('/collect');
    } finally {
      log.mockRestore();
    }
  });

  it('surfaces Cloudflare blocks without exposing upstream response bodies', async () => {
    const method = await getSupportedTrakteerMethod('qris');
    trakteerApi.createPayment.mockRejectedValueOnce(new (await import('../../src/worker/trakteer-client')).TrakteerBlockedError(403, 'private body', 'ray123'));
    const plan = planTrakteerUnits(5000, 5000, null);
    await expect(createTrakteerSession({
      creatorUserId: 'creator-1', paymentMethod: 'qris', referenceCode: 'CGSABC123DEFG',
      phone: null, cashtag: null, requestedAmount: 5000, plan, method,
    })).rejects.toMatchObject({ status: 503, code: 'trakteer_blocked' });
  });
});
