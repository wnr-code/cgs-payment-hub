import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  guardedTrakteerFetch,
  getTrakteerUnitPrice,
  listTrakteerPaymentMethods,
  planTrakteerUnits,
  validateTrakteerCheckoutUrl,
  validateTrakteerMethodAmount,
} from '../../src/worker/trakteer';

afterEach(() => {
  vi.unstubAllGlobals();
});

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
      provider: 'trakteer', gateway: 'midtrans', payment_method: 'qris', payment_method_label: 'QRIS',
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

  it('accepts exact Trakteer, Xendit, and Midtrans checkout hosts only', () => {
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
    sdk.createPayment.mockImplementationOnce(async (...args) => {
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
        message: expect.stringContaining('CGS → Trakteer → Midtrans'),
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
    sdk.createPayment.mockRejectedValueOnce(new (await import('@fomnn/trakteer')).TrakteerBlockedError(403, 'private body', 'https://trakteer.id', 'ray123'));
    const plan = planTrakteerUnits(5000, 5000, null);
    await expect(createTrakteerSession({
      creatorUserId: 'creator-1', paymentMethod: 'qris', referenceCode: 'CGSABC123DEFG',
      phone: null, cashtag: null, requestedAmount: 5000, plan, method,
    })).rejects.toMatchObject({ status: 503, code: 'trakteer_blocked' });
  });
});
