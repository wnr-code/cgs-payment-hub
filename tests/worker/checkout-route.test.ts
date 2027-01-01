import { describe, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';

const tokenSecret = 'checkout-route-test-secret-long-enough-for-hmac';

function checkoutEnv(withMidtransSnap = false, environment: 'live' | 'sandbox' = 'live') {
  const staticFetch = vi.fn(async (_request: Request) => new Response('<main>CGS checkout shell</main>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  }));
  const database = {
    prepare(sql: string) {
      const statement = {
        bind() { return statement; },
        async first<T>() {
          if (sql.includes('FROM payments p') && sql.includes('checkout_token_hash')) {
            return {
              payment_id: 'pay_checkout_test',
              order_id: 'ord_checkout_test',
              reference_code: 'QRN-TEST1234',
              amount: 2000,
              requested_amount: 1500,
              currency: 'IDR',
              status: 'PENDING',
              expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
              created_at: new Date().toISOString(),
              paid_at: null,
              instructions_json: JSON.stringify(environment === 'sandbox' ? {
                provider: 'sandbox',
                environment: 'sandbox',
                payment_method: 'qris',
                payment_method_label: 'QRIS',
              } : withMidtransSnap ? {
                provider: 'trakteer',
                gateway: 'midtrans',
                payment_method: 'bank_transfer',
                payment_method_label: 'Bank Transfer',
                payment_method_group: 'Bank Transfer',
                units: 2,
                unit_price: 1000,
                requested_amount: 2000,
                amount: 2000,
                total_price: 2100,
                checkout_url: 'https://app.midtrans.com/snap/v4/redirection/snap-route-test',
                qr_string: null,
              } : {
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
              }),
              description: 'Test payment',
              return_url: null,
              application_id: withMidtransSnap ? 'app_support_developers' : 'app_quran',
              application_name: 'Test application',
              application_environment: environment,
            } as T;
          }
          return null;
        },
        async all<T>() { return { results: [] as T[] }; },
        async run() { return { success: true, meta: { changes: 0 } }; },
      };
      return statement;
    },
    async batch() { return []; },
  } as unknown as D1Database;
  const env = {
    'bin-pay': database,
    CHECKOUT_TOKEN_SECRET: tokenSecret,
    ASSETS: { fetch: staticFetch },
  } as unknown as Env;
  return { env, staticFetch };
}

describe('public tokenized checkout routes', () => {
  it('serves the CGS checkout page without login or an external provider redirect', async () => {
    const { env, staticFetch } = checkoutEnv();
    const pending: Promise<unknown>[] = [];
    const context = {
      waitUntil(promise: Promise<unknown>) { pending.push(promise); },
    } as unknown as ExecutionContext;

    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/checkout/public-test-token'),
      env,
      context,
    );
    await Promise.all(pending);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('location')).toBeNull();
    expect(await response.text()).toContain('CGS checkout shell');
    expect(staticFetch).toHaveBeenCalledOnce();
    const assetRequest = staticFetch.mock.calls[0]![0] as Request;
    expect(new URL(assetRequest.url).pathname).toBe('/checkout.html');
  });

  it('marks sandbox checkout data as a test and does not expose live payment instructions', async () => {
    const { env } = checkoutEnv(false, 'sandbox');
    const info = await (await import('../../src/worker/payments')).getCheckoutInfo(env, 'sandbox-test-token');
    expect(info).toMatchObject({
      environment: 'sandbox',
      test_mode: true,
      provider: 'sandbox',
      provider_checkout_ready: true,
      payment_instructions: null,
    });
  });

  it('keeps the CGS-only content policy for a Snap checkout without loading provider scripts', async () => {
    const { env } = checkoutEnv(true);
    const context = { waitUntil: () => undefined } as unknown as ExecutionContext;
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/checkout/public-test-token'),
      env,
      context,
    );

    expect(response.status).toBe(200);
    const contentSecurityPolicy = response.headers.get('content-security-policy') ?? '';
    expect(contentSecurityPolicy).toContain("script-src 'self'");
    expect(contentSecurityPolicy).not.toContain('midtrans.com');
    expect(contentSecurityPolicy).not.toContain('frame-src');
  });

  it('returns current payment state and transparent requested/charged amounts without authentication', async () => {
    const { env } = checkoutEnv();
    const context = { waitUntil: () => undefined } as unknown as ExecutionContext;
    const response = await worker.fetch(
      new Request('https://pay.cgs.my.id/api/v1/checkout/public-test-token'),
      env,
      context,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toMatchObject({
      payment_id: 'pay_checkout_test',
      status: 'PENDING',
      requested_amount: 1500,
      amount: 2000,
      provider_checkout_ready: true,
      payment_instructions: { checkout_url: null, qr_string: '000201synthetic-qr' },
    });
  });
});
