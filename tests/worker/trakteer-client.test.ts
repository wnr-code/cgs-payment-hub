import { describe, expect, it, vi } from 'vitest';
import {
  createTrakteerPayment,
  getTrakteerCreatorDetails,
  getTrakteerPaymentMethods,
  getTrakteerPaymentTotal,
  TrakteerBlockedError,
} from '../../src/worker/trakteer-client';

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function paymentMethod(gateway: 'xendit' | 'midtrans' | 'flip' = 'midtrans') {
  return {
    description: 'Scan with your banking app',
    fee: 400,
    fee_percent: 0,
    gateway,
    group_label: 'QR payment',
    label: 'QRIS',
    login_required: false,
    max_price: null,
    min_price: 1000,
    status: 'available',
  };
}

function creatorSummary() {
  return { data: { active_unit: { data: { id: 'unit-1', price: '1000.0' } } } };
}

function escapedHtmlAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

describe('CGS-maintained Trakteer client', () => {
  it('loads the available payment methods, validates their shape, and coalesces cached requests', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse({
      data: { qris: paymentMethod(), ovo: { ...paymentMethod('xendit'), label: 'OVO' }, malformed: {} },
    }));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const first = await getTrakteerPaymentMethods({ fetch: fetcher });
      const second = await getTrakteerPaymentMethods({ fetch: fetcher });

      expect(first.qris).toMatchObject({ label: 'QRIS', gateway: 'midtrans', min_price: 1000 });
      expect(first.malformed).toBeUndefined();
      expect(second).toEqual(first);
      expect(fetcher).toHaveBeenCalledOnce();
      expect(warning).toHaveBeenCalledWith('Ignoring malformed Trakteer payment method entry', { method_id: 'malformed' });
      const request = fetcher.mock.calls[0]?.[0];
      const init = fetcher.mock.calls[0]?.[1] as RequestInit;
      expect(String(request)).toBe('https://api.trakteer.id/v2/fe/payment-methods');
      expect(init.redirect).toBe('manual');
      expect(new Headers(init.headers).get('user-agent')).toContain('CGS-Payment-Hub');
    } finally {
      warning.mockRestore();
    }
  });

  it('retries one transient safe GET using Retry-After', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('temporarily unavailable', { status: 503, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(jsonResponse({ data: { qris: paymentMethod() } }));

    await expect(getTrakteerPaymentMethods({ fetch: fetcher })).resolves.toMatchObject({
      qris: { label: 'QRIS', gateway: 'midtrans' },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('reads and caches the creator active-unit details', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse(creatorSummary()));

    const first = await getTrakteerCreatorDetails('creator/id', { fetch: fetcher });
    const second = await getTrakteerCreatorDetails('creator/id', { fetch: fetcher });

    expect(first.active_unit.data).toEqual({ id: 'unit-1', price: '1000.0' });
    expect(second).toEqual(first);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(String(fetcher.mock.calls[0]?.[0])).toBe('https://api.trakteer.id/v2/fe/creator/creator%2Fid/summary');
  });

  it('posts the payment total request and returns the validated fee preview', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('fee service busy', { status: 503, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(jsonResponse({ data: { payment_method: 'qris', price: 2000, total_price: 2400 } }));

    await expect(getTrakteerPaymentTotal('qris', 2000, true, { fetch: fetcher })).resolves.toEqual({
      payment_method: 'qris', price: 2000, total_price: 2400,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const init = fetcher.mock.calls[1]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      is_payment_fee_by_supporter: true,
      payment_method: 'qris',
      price: 2000,
    });
  });

  it('rejects fractional rupiah amounts and payment quantities before making requests', async () => {
    const fetcher = vi.fn<typeof fetch>();

    await expect(getTrakteerPaymentTotal('qris', 1000.5, true, { fetch: fetcher }))
      .rejects.toThrow(/positive whole rupiah value/);
    await expect(createTrakteerPayment('creator-1', 'qris', 1.5, {}, { fetch: fetcher }))
      .rejects.toThrow(/positive whole number of units/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('creates a pending Midtrans payment, forwards the private reference, and reads its inline QR', async () => {
    const urls: string[] = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      urls.push(url);
      if (url.endsWith('/payment-methods')) return jsonResponse({ data: { qris: paymentMethod() } });
      if (url.endsWith('/creator/creator-1/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta content="csrf-token-value" name="csrf-token">', {
          headers: { 'content-type': 'text/html', 'set-cookie': 'trakteer_session=session-1; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/midtrans/qris') {
        const request = init as RequestInit;
        expect(new Headers(request.headers).get('cookie')).toBe('trakteer_session=session-1');
        expect(new Headers(request.headers).get('x-csrf-token')).toBe('csrf-token-value');
        expect(JSON.parse(String(request.body))).toMatchObject({
          creator_id: 'creator-1',
          display_name: 'CGS Payment',
          form: 'create-tip',
          guest_email: 'cofee@zevo.biz.id',
          is_anonym: 'on',
          is_private: 'on',
          is_showing_email: 'off',
          payment_method: 'qris',
          quantity: 2,
          support_message: '[CGS-REF-123]',
          unit_id: 'unit-1',
        });
        return new Response(JSON.stringify({ checkout_url: 'https://trakteer.id/payment-status/order-1' }));
      }
      if (url === 'https://trakteer.id/payment-status/order-1') {
        const dataPage = JSON.stringify({ props: { payload: { data: { qrString: '000201-inline-qr' } } } });
        return new Response(`<div data-page="${escapedHtmlAttribute(dataPage)}"></div>`, {
          headers: { 'content-type': 'text/html' },
        });
      }
      throw new Error(`Unexpected test URL: ${url}`);
    });

    const result = await createTrakteerPayment('creator-1', 'qris', 2, {
      display_name: 'CGS Payment',
      guest_email: 'cofee@zevo.biz.id',
      is_anonym: true,
      is_private: true,
      is_showing_email: false,
      support_message: '[CGS-REF-123]',
    }, { fetch: fetcher });

    expect(result.url.toString()).toBe('https://trakteer.id/payment-status/order-1');
    expect(result.qrString).toBe('000201-inline-qr');
    expect(urls).toEqual([
      'https://api.trakteer.id/v2/fe/payment-methods',
      'https://api.trakteer.id/v2/fe/creator/creator-1/summary',
      'https://trakteer.id/BbayuGt',
      'https://trakteer.id/pay/midtrans/qris',
      'https://trakteer.id/payment-status/order-1',
    ]);
  });

  it('serializes per-app false flags as off and forwards the configured message', async () => {
    let sentPayload: Record<string, unknown> | null = null;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) return jsonResponse({ data: { qris: paymentMethod() } });
      if (url.endsWith('/creator/settings-creator/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta content="csrf-settings" name="csrf-token">', {
          headers: { 'content-type': 'text/html', 'set-cookie': 'trakteer_session=settings-session; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/midtrans/qris') {
        sentPayload = JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ checkout_url: 'https://trakteer.id/payment-status/order-settings' }));
      }
      if (url === 'https://trakteer.id/payment-status/order-settings') return new Response('<html></html>');
      throw new Error(`Unexpected test URL: ${url}`);
    });

    await createTrakteerPayment('settings-creator', 'qris', 1, {
      display_name: 'Alya Pratama',
      is_anonym: false,
      is_private: false,
      is_showing_email: true,
      support_message: 'Pesan khusus.\nSupport: QuranKu | QRN-A39C9B325E',
    }, { fetch: fetcher });

    expect(sentPayload).toMatchObject({
      display_name: 'Alya Pratama',
      is_anonym: 'off',
      is_private: 'off',
      is_showing_email: 'on',
      support_message: 'Pesan khusus.\nSupport: QuranKu | QRN-A39C9B325E',
    });
  });

  it('refreshes an expired CSRF token once and uses the Midtrans Snap URL for opaque tokens', async () => {
    let tokenCount = 0;
    let postCount = 0;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) return jsonResponse({ data: { qris: paymentMethod() } });
      if (url.endsWith('/creator/creator-2/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        tokenCount += 1;
        return new Response(`<meta name="csrf-token" content="token-${tokenCount}">`, {
          headers: { 'set-cookie': `session-${tokenCount}=cookie-${tokenCount}; Path=/; HttpOnly` },
        });
      }
      if (url === 'https://trakteer.id/pay/midtrans/qris') {
        postCount += 1;
        if (postCount === 1) return new Response('expired csrf', { status: 419 });
        return new Response('snap-token-123');
      }
      throw new Error(`Unexpected test URL: ${url}`);
    });

    const result = await createTrakteerPayment('creator-2', 'qris', 1, {}, { fetch: fetcher });

    expect(result.url.toString()).toBe('https://app.midtrans.com/snap/v4/redirection/snap-token-123');
    expect(tokenCount).toBe(2);
    expect(postCount).toBe(2);
  });

  it('rejects disabled and login-required methods before reading creator details', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      data: {
        disabled: { ...paymentMethod(), status: 'disabled' },
        login_only: { ...paymentMethod('xendit'), login_required: true },
      },
    }));

    await expect(createTrakteerPayment('creator-disabled', 'disabled', 1, {}, { fetch: fetcher }))
      .rejects.toThrow('Payment method not supported');
    await expect(createTrakteerPayment('creator-login', 'login_only', 1, {}, { fetch: fetcher }))
      .rejects.toThrow('Payment method not supported');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(String(fetcher.mock.calls[0]?.[0])).toBe('https://api.trakteer.id/v2/fe/payment-methods');
  });

  it('fails closed when Trakteer advertises an unimplemented Flip gateway', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) {
        return jsonResponse({ data: { ovo: { ...paymentMethod('flip'), label: 'OVO', group_label: 'E-wallet' } } });
      }
      throw new Error(`Unexpected test URL: ${url}`);
    });

    await expect(createTrakteerPayment('creator-flip', 'ovo', 1, { ovo_phone: '081234567890' }, { fetch: fetcher }))
      .rejects.toThrow('Payment method not supported');
    expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
      'https://api.trakteer.id/v2/fe/payment-methods',
    ]);
  });

  it('creates a non-QRIS GoPay session with a hosted Midtrans Snap checkout URL', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) {
        return jsonResponse({ data: { gopay: { ...paymentMethod('midtrans'), label: 'GoPay', group_label: 'E-wallet' } } });
      }
      if (url.endsWith('/creator/creator-5/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta name="csrf-token" content="csrf-gopay">', {
          headers: { 'set-cookie': 'session=gopay; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/midtrans/gopay') {
        const request = init as RequestInit;
        expect(JSON.parse(String(request.body))).toMatchObject({
          payment_method: 'gopay',
          quantity: 2,
          support_message: '[CGS-GOPAY-123]',
        });
        return new Response('snap-token-gopay-123');
      }
      throw new Error(`Unexpected test URL: ${url}`);
    });

    const result = await createTrakteerPayment('creator-5', 'gopay', 2, {
      display_name: 'CGS Payment',
      is_anonym: true,
      is_private: true,
      support_message: '[CGS-GOPAY-123]',
    }, { fetch: fetcher });

    expect(result).toEqual({ url: new URL('https://app.midtrans.com/snap/v4/redirection/snap-token-gopay-123') });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('creates a Midtrans virtual-account session through the generic Trakteer method route', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) {
        return jsonResponse({ data: { bca_va: {
          ...paymentMethod('midtrans'), label: 'BCA Virtual Account', group_label: 'Virtual Account',
        } } });
      }
      if (url.endsWith('/creator/creator-va/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta name="csrf-token" content="csrf-bca-va">', {
          headers: { 'set-cookie': 'session=bca-va; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/midtrans/bca_va') {
        expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({
          payment_method: 'bca_va', quantity: 2, support_message: '[CGS-VA-123]',
        });
        return new Response('snap-token-bca-va');
      }
      throw new Error(`Unexpected test URL: ${url}`);
    });

    const result = await createTrakteerPayment('creator-va', 'bca_va', 2, {
      display_name: 'CGS Payment', is_anonym: true, is_private: true, support_message: '[CGS-VA-123]',
    }, { fetch: fetcher });

    expect(result.url.toString()).toBe('https://app.midtrans.com/snap/v4/redirection/snap-token-bca-va');
    expect(result.qrString).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('creates a bank-transfer session through the observed Midtrans Snap flow', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) {
        return jsonResponse({ data: { bank_transfer: {
          ...paymentMethod('midtrans'), label: 'Bank Transfer', group_label: 'Bank Transfer',
        } } });
      }
      if (url.endsWith('/creator/creator-bank/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta name="csrf-token" content="csrf-bank-transfer">', {
          headers: { 'set-cookie': 'session=bank-transfer; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/midtrans/bank_transfer') {
        expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({
          payment_method: 'bank_transfer', quantity: 1, support_message: '[CGS-BANK-123]',
        });
        return new Response('snap-token-bank-transfer');
      }
      throw new Error(`Unexpected test URL: ${url}`);
    });

    const result = await createTrakteerPayment('creator-bank', 'bank_transfer', 1, {
      display_name: 'CGS Payment', is_anonym: true, is_private: true, support_message: '[CGS-BANK-123]',
    }, { fetch: fetcher });

    expect(result.url.toString()).toBe('https://app.midtrans.com/snap/v4/redirection/snap-token-bank-transfer');
    expect(result.qrString).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('creates ShopeePay through the verified Midtrans Snap flow', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) {
        return jsonResponse({ data: { shopeepay: {
          ...paymentMethod('midtrans'), label: 'ShopeePay', group_label: 'E-wallet',
        } } });
      }
      if (url.endsWith('/creator/creator-shopee/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta name="csrf-token" content="csrf-shopeepay">', {
          headers: { 'set-cookie': 'session=shopeepay; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/midtrans/shopeepay') {
        expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({
          payment_method: 'shopeepay', quantity: 1, support_message: '[CGS-SPAY-123]',
        });
        return new Response('snap-token-shopeepay');
      }
      throw new Error(`Unexpected test URL: ${url}`);
    });

    const result = await createTrakteerPayment('creator-shopee', 'shopeepay', 1, {
      display_name: 'CGS Payment', is_anonym: true, is_private: true, support_message: '[CGS-SPAY-123]',
    }, { fetch: fetcher });

    expect(result.url.toString()).toBe('https://app.midtrans.com/snap/v4/redirection/snap-token-shopeepay');
    expect(result.qrString).toBeUndefined();
  });

  it('creates LinkAja through the observed Midtrans Snap flow without Xendit-only fields', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) {
        return jsonResponse({ data: { linkaja: {
          ...paymentMethod('midtrans'), label: 'LinkAja', group_label: 'E-wallet',
        } } });
      }
      if (url.endsWith('/creator/creator-linkaja/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta name="csrf-token" content="csrf-linkaja">', {
          headers: { 'set-cookie': 'session=linkaja; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/midtrans/linkaja') {
        const body = JSON.parse(String((init as RequestInit).body));
        expect(body).toMatchObject({ payment_method: 'linkaja', quantity: 1, support_message: '[CGS-LINKAJA-123]' });
        expect(body).not.toHaveProperty('linkaja_phone');
        return new Response('snap-token-linkaja');
      }
      throw new Error(`Unexpected test URL: ${url}`);
    });

    const result = await createTrakteerPayment('creator-linkaja', 'linkaja', 1, {
      display_name: 'CGS Payment', is_anonym: true, is_private: true, support_message: '[CGS-LINKAJA-123]',
    }, { fetch: fetcher });

    expect(result.url.toString()).toBe('https://app.midtrans.com/snap/v4/redirection/snap-token-linkaja');
    expect(result.qrString).toBeUndefined();
  });

  it('creates DANA through Xendit and receives the Trakteer payment-status route', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) {
        return jsonResponse({ data: { dana: {
          ...paymentMethod('xendit'), label: 'DANA', group_label: 'E-wallet',
        } } });
      }
      if (url.endsWith('/creator/creator-dana/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta name="csrf-token" content="csrf-dana">', {
          headers: { 'set-cookie': 'session=dana; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/xendit/dana') return jsonResponse({ order_id: 'dana-order-123' });
      if (url === 'https://trakteer.id/payment-status/dana-order-123') return new Response('<html></html>');
      throw new Error(`Unexpected test URL: ${url}`);
    });

    const result = await createTrakteerPayment('creator-dana', 'dana', 1, {
      display_name: 'CGS Payment', is_anonym: true, is_private: true, support_message: '[CGS-DANA-123]',
    }, { fetch: fetcher });

    expect(result.url.toString()).toBe('https://trakteer.id/payment-status/dana-order-123');
    expect(result.qrString).toBeUndefined();
  });

  it('does not retry a payment-creating POST after an uncertain network error', async () => {
    let paymentPostCount = 0;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) return jsonResponse({ data: { qris: paymentMethod() } });
      if (url.endsWith('/creator/creator-4/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta name="csrf-token" content="csrf-uncertain">', {
          headers: { 'set-cookie': 'session=uncertain; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/midtrans/qris') {
        paymentPostCount += 1;
        throw new TypeError('fetch failed after request was sent');
      }
      throw new Error(`Unexpected test URL: ${url}`);
    });

    await expect(createTrakteerPayment('creator-4', 'qris', 1, {}, { fetch: fetcher }))
      .rejects.toThrow('fetch failed after request was sent');
    expect(paymentPostCount).toBe(1);
  });

  it('creates the Xendit e-wallet request with the validated phone field', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/payment-methods')) return jsonResponse({ data: { ovo: paymentMethod('xendit') } });
      if (url.endsWith('/creator/creator-3/summary')) return jsonResponse(creatorSummary());
      if (url === 'https://trakteer.id/BbayuGt') {
        return new Response('<meta name="csrf-token" content="csrf-ovo">', {
          headers: { 'set-cookie': 'session=ovo-cookie; Path=/; HttpOnly' },
        });
      }
      if (url === 'https://trakteer.id/pay/xendit/ovo') {
        const request = init as RequestInit;
        expect(JSON.parse(String(request.body))).toMatchObject({
          payment_method: 'ovo',
          ovo_phone: '081234567890',
        });
        return jsonResponse({ order_id: 'ovo-order-1' });
      }
      if (url === 'https://trakteer.id/payment-status/ovo-order-1') return new Response('<html></html>');
      throw new Error(`Unexpected test URL: ${url}`);
    });

    const result = await createTrakteerPayment('creator-3', 'ovo', 1, { ovo_phone: '081234567890' }, { fetch: fetcher });

    expect(result.url.toString()).toBe('https://trakteer.id/payment-status/ovo-order-1');
    expect(result.qrString).toBeUndefined();
  });

  it('identifies Cloudflare blocks without treating them as stale-CSRF failures', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(
      'Attention Required! | Cloudflare<br>Ray ID: <strong>rayabc123</strong>',
      { status: 403 },
    ));

    let caught: unknown;
    try {
      await getTrakteerPaymentMethods({ fetch: fetcher });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TrakteerBlockedError);
    expect(caught).toMatchObject({ name: 'TrakteerBlockedError', status: 403, rayId: 'rayabc123' });
  });
});
