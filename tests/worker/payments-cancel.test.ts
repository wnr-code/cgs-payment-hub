import { describe, expect, it } from 'vitest';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';

interface FakePayment {
  id: string;
  order_id: string;
  app_id: string;
  reference_code: string;
  amount: number;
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
  requested_amount: number;
  order_description: string | null;
  external_reference: string | null;
  return_url: string | null;
  app_name: string;
  app_environment: 'live' | 'sandbox';
}

function makePayment(overrides: Partial<FakePayment> = {}): FakePayment {
  return {
    id: 'pay_cancel_test',
    order_id: 'ord_cancel_test',
    app_id: 'app_cancel_test',
    reference_code: 'QRN-CANCEL123',
    amount: 15_000,
    currency: 'IDR',
    status: 'PENDING',
    cancelled_at: null,
    checkout_token_hash: 'checkout-hash',
    expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    paid_at: null,
    provider_reference: null,
    instructions_json: null,
    requested_amount: 15_000,
    order_description: 'Cancel test',
    external_reference: 'ORDER-CANCEL-1',
    return_url: null,
    app_name: 'Cancel test app',
    app_environment: 'live',
    ...overrides,
  };
}

function cancellationEnv(
  payment = makePayment(),
  auth: { appId?: string; environment?: 'live' | 'sandbox' } = {},
) {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const auditRows: Array<Record<string, unknown>> = [];
  const state = {
    payment,
    orderStatus: payment.status === 'CANCELLED' ? 'CANCELLED' : payment.status === 'PAID' ? 'PAID' : 'PENDING',
    auditRows,
  };
  const appId = auth.appId ?? payment.app_id;
  const environment = auth.environment ?? payment.app_environment;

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
          if (sql.includes('FROM application_credentials c')) {
            return {
              credential_id: 'cred_cancel_test',
              app_id: appId,
              app_name: 'Cancel test app',
              app_environment: environment,
              rotation_pending: 0,
              rotation_confirmed_at: null,
            } as T;
          }
          if (sql.includes('FROM payments p') && sql.includes('WHERE p.id = ? AND p.app_id = ?')) {
            const matches = bindings[0] === state.payment.id && bindings[1] === state.payment.app_id;
            return (matches ? state.payment : null) as T | null;
          }
          return null;
        },
        async all<T>() {
          queries.push({ sql, bindings });
          return { results: [] as T[], success: true };
        },
        async run() {
          queries.push({ sql, bindings });
          let changes = 0;
          if (sql.includes('UPDATE application_credentials SET last_used_at')) {
            changes = 1;
          } else if (sql.includes("UPDATE payments SET status = 'CANCELLED'")) {
            if (state.payment.id === bindings[2] && state.payment.app_id === bindings[3] &&
                state.payment.status === 'PENDING' && state.payment.expires_at > String(bindings[4]) &&
                state.payment.app_environment === bindings[5]) {
              state.payment.status = 'CANCELLED';
              state.payment.cancelled_at = String(bindings[0]);
              state.payment.updated_at = String(bindings[1]);
              changes = 1;
            }
          } else if (sql.includes("UPDATE payments SET status = 'EXPIRED'")) {
            if (state.payment.status === 'PENDING' && state.payment.expires_at <= String(bindings[0])) {
              state.payment.status = 'EXPIRED';
              state.payment.updated_at = String(bindings[0]);
              changes = 1;
            }
          } else if (sql.includes("UPDATE orders SET status = 'CANCELLED'")) {
            if (state.payment.status === 'CANCELLED' && state.payment.cancelled_at === String(bindings[4]) &&
                state.orderStatus === 'PENDING') {
              state.orderStatus = 'CANCELLED';
              changes = 1;
            }
          } else if (sql.includes("UPDATE orders SET status = 'EXPIRED'")) {
            if (state.payment.status === 'EXPIRED' && state.orderStatus === 'PENDING') {
              state.orderStatus = 'EXPIRED';
              changes = 1;
            }
          } else if (sql.includes("payment.cancelled_by_application")) {
            const alreadyAudited = auditRows.some((row) => row.target_id === bindings[1]);
            if (!alreadyAudited && state.payment.status === 'CANCELLED' &&
                state.payment.id === bindings[5] && state.payment.app_id === bindings[6] &&
                state.payment.cancelled_at === String(bindings[7])) {
              auditRows.push({
                target_id: bindings[1],
                action: 'payment.cancelled_by_application',
                metadata_json: bindings[2],
              });
              changes = 1;
            }
          }
          return { success: true, meta: { changes } };
        },
      };
      return statement;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  } as unknown as D1Database;
  const env = { 'bin-pay': database } as unknown as Env;
  return { env, queries, state };
}

function request(method = 'POST', paymentId = 'pay_cancel_test') {
  return new Request(`https://pay.cgs.my.id/api/v1/payments/${paymentId}/cancel`, {
    method,
    headers: { Authorization: `Bearer ${'cgs_live_cancel_key_'.padEnd(40, 'x')}` },
  });
}

function executionContext() {
  const pending: Promise<unknown>[] = [];
  return {
    pending,
    context: {
      waitUntil(promise: Promise<unknown>) { pending.push(promise); },
    } as unknown as ExecutionContext,
  };
}

describe('developer API payment cancellation', () => {
  it('cancels a pending payment locally and returns an idempotent result on retry', async () => {
    const { env, queries, state } = cancellationEnv();
    const { context, pending } = executionContext();

    const first = await worker.fetch(request(), env, context);
    await Promise.all(pending);
    const firstBody = await first.json();

    expect(first.status).toBe(200);
    expect(firstBody).toMatchObject({
      payment_id: 'pay_cancel_test',
      order_id: 'ord_cancel_test',
      status: 'CANCELLED',
      already_cancelled: false,
      cancellation_scope: 'local_only',
      provider_session_revoked: false,
      refund_issued: false,
      environment: 'live',
    });
    expect(state.payment.status).toBe('CANCELLED');
    expect(state.payment.cancelled_at).toBeTruthy();
    expect(state.orderStatus).toBe('CANCELLED');
    expect(state.auditRows).toHaveLength(1);
    expect(queries.some(({ sql }) => sql.includes("a.environment = ?"))).toBe(true);

    const retryContext = executionContext();
    const retry = await worker.fetch(request(), env, retryContext.context);
    await Promise.all(retryContext.pending);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({
      status: 'CANCELLED',
      already_cancelled: true,
      provider_session_revoked: false,
      refund_issued: false,
    });
    expect(state.auditRows).toHaveLength(1);
  });

  it('does not keep exposing payment instructions through the authenticated detail API after cancellation', async () => {
    const payment = makePayment({
      status: 'CANCELLED',
      cancelled_at: new Date().toISOString(),
      instructions_json: JSON.stringify({
        provider: 'trakteer',
        payment_method: 'qris',
        payment_method_label: 'QRIS',
        qr_string: '000201synthetic-qr',
        checkout_url: null,
      }),
    });
    const { env } = cancellationEnv(payment);
    const response = await worker.fetch(new Request('https://pay.cgs.my.id/api/v1/payments/pay_cancel_test', {
      headers: { Authorization: `Bearer ${'cgs_live_cancel_key_'.padEnd(40, 'x')}` },
    }), env, executionContext().context);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'CANCELLED',
      cancelled_at: payment.cancelled_at,
      payment_instructions: null,
      provider_checkout_ready: false,
    });
  });

  it('expires a pending payment whose checkout window elapsed instead of cancelling it', async () => {
    const expiredPayment = makePayment({ expires_at: new Date(Date.now() - 60 * 1000).toISOString() });
    const { env, state } = cancellationEnv(expiredPayment);
    const response = await worker.fetch(request(), env, executionContext().context);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: 'payment_not_cancellable' },
      payment_id: expiredPayment.id,
      status: 'EXPIRED',
    });
    expect(state.payment.status).toBe('EXPIRED');
    expect(state.orderStatus).toBe('EXPIRED');
    expect(state.auditRows).toHaveLength(0);
  });

  it.each(['PAID', 'EXPIRED', 'FAILED'])('returns a clear conflict for %s payments', async (status) => {
    const { env, state } = cancellationEnv(makePayment({ status }));
    const response = await worker.fetch(request(), env, executionContext().context);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: 'payment_not_cancellable', message: expect.stringContaining(status) },
      payment_id: 'pay_cancel_test',
      status,
    });
    expect(state.payment.status).toBe(status);
    expect(state.auditRows).toHaveLength(0);
  });

  it('hides payments outside the authenticated app or environment', async () => {
    const differentApp = cancellationEnv(makePayment({ app_id: 'app_other' }), { appId: 'app_cancel_test' });
    const missing = await worker.fetch(request(), differentApp.env, executionContext().context);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: 'payment_not_found' } });

    const differentEnvironment = cancellationEnv(makePayment({ app_environment: 'sandbox' }), {
      appId: 'app_cancel_test',
      environment: 'live',
    });
    const mismatched = await worker.fetch(request(), differentEnvironment.env, executionContext().context);
    expect(mismatched.status).toBe(404);
    expect(await mismatched.json()).toMatchObject({ error: { code: 'payment_not_found' } });
    expect(differentEnvironment.state.payment.status).toBe('PENDING');
  });

  it('routes POST only for the cancel endpoint', async () => {
    const { env } = cancellationEnv();
    const response = await worker.fetch(request('GET'), env, executionContext().context);
    expect(response.status).toBe(405);
    expect(await response.json()).toMatchObject({ error: { code: 'method_not_allowed' } });
  });
});
