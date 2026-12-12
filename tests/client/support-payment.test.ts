import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSupportPaymentIntent } from '../../src/client/support-payment';

function jsonResponse(value: unknown, status: number): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Support Developers payment intent recovery', () => {
  afterEach(() => vi.useRealTimers());

  it('retries an in-flight 202 with the same idempotency key and recovers the checkout', async () => {
    vi.useFakeTimers();
    const responses = [
      jsonResponse({ status: 'PENDING', provider_checkout_ready: false }, 202),
      jsonResponse({
        amount: 5000,
        requested_amount: 5000,
        checkout_url: 'https://pay.cgs.my.id/checkout/cgs-checkout-token',
        status: 'PENDING',
        provider_checkout_ready: true,
        payment_instructions: { payment_method: 'midtrans-qris', qr_string: '000201test', checkout_url: null },
      }, 201),
    ];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => responses.shift()!);

    const resultPromise = createSupportPaymentIntent(5000, 'midtrans-qris', 'support-idem-key-123', {}, fetcher as typeof fetch);
    await vi.runAllTimersAsync();
    const result = await resultPromise;

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.response.status).toBe(201);
    expect(result.payload.provider_checkout_ready).toBe(true);
    const firstInit = fetcher.mock.calls[0]?.[1];
    const secondInit = fetcher.mock.calls[1]?.[1];
    expect(firstInit?.headers).toEqual(secondInit?.headers);
    expect(firstInit?.headers).toMatchObject({ 'idempotency-key': 'support-idem-key-123' });
    expect(JSON.parse(String(firstInit?.body))).toEqual({
      amount: 5000,
      currency: 'IDR',
      payment_method: 'midtrans-qris',
    });
  });

  it('bounds retries and returns a still-pending intent instead of making a new key', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ status: 'PENDING', provider_checkout_ready: false }, 202));

    const resultPromise = createSupportPaymentIntent(5000, 'midtrans-qris', 'support-idem-key-456', {}, fetcher as typeof fetch);
    await vi.runAllTimersAsync();
    const result = await resultPromise;

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(result.response.status).toBe(202);
    expect(result.payload.status).toBe('PENDING');
  });

  it('sends only the payment fields requested by an upstream method', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ status: 'PENDING', provider_checkout_ready: true }, 201));

    await createSupportPaymentIntent(
      5000,
      'ovo',
      'support-idem-key-ovo',
      { phone: '081234567890' },
      fetcher as typeof fetch,
    );

    const init = fetcher.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({
      amount: 5000,
      currency: 'IDR',
      payment_method: 'ovo',
      phone: '081234567890',
    });
  });
});
