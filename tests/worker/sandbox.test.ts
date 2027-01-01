import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPaymentForApp, listAppPayments } from '../../src/worker/payments';
import { simulateSandboxPayment } from '../../src/worker/sandbox';
import type { AppAuth, Env } from '../../src/worker/types';

const outboxMocks = vi.hoisted(() => ({ processPendingDeliveries: vi.fn() }));
vi.mock('../../src/worker/outbox', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/worker/outbox')>(),
  processPendingDeliveries: outboxMocks.processPendingDeliveries,
}));

const checkoutSecret = 'sandbox-payment-test-secret-long-enough-for-hmac';
const sandboxAuth: AppAuth = {
  appId: 'app_sandbox_test',
  appName: 'Quran Digital (Sandbox)',
  credentialId: 'cred_sandbox_test',
  environment: 'sandbox',
  rotationPending: false,
  rotationConfirmedAt: null,
};

function sandboxCreateEnv() {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const state: {
    idempotency: Record<string, unknown> | null;
    payment: Record<string, unknown> | null;
    order: Record<string, unknown> | null;
  } = { idempotency: null, payment: null, order: null };
  const database = {
    prepare(sql: string) {
      let bindings: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) { bindings = values; return statement; },
        async first<T>() {
          queries.push({ sql, bindings });
          if (sql.includes("WHERE id = ? AND environment = 'sandbox' AND status = 'ACTIVE'")) {
            return { id: sandboxAuth.appId, prefix: 'T9A01', name: sandboxAuth.appName } as T;
          }
          if (sql.includes('SELECT request_hash, payment_id FROM idempotency_records')) {
            return state.idempotency as T | null;
          }
          if (sql.includes('SELECT id FROM orders WHERE app_id = ? AND external_reference')) return null;
          if (sql.includes('FROM payments p') && sql.includes('JOIN applications a')) return state.payment as T | null;
          return null;
        },
        async run() {
          queries.push({ sql, bindings });
          if (sql.includes('INSERT INTO idempotency_records')) {
            state.idempotency = {
              request_hash: bindings[2],
              order_id: bindings[3],
              payment_id: bindings[4],
              created_at: bindings[5],
              expires_at: bindings[6],
            };
          } else if (sql.includes('INSERT INTO orders')) {
            state.order = {
              id: bindings[0], app_id: bindings[1], external_reference: bindings[2],
              reference_code: bindings[3], amount: bindings[4], currency: bindings[5],
              status: 'PENDING', description: bindings[6], return_url: bindings[8],
            };
          } else if (sql.includes('INSERT INTO payments')) {
            state.payment = {
              id: bindings[0], order_id: bindings[1], app_id: bindings[2], reference_code: bindings[3],
              amount: bindings[4], requested_amount: bindings[5], currency: bindings[6], status: 'PENDING',
              checkout_token_hash: bindings[7], provider_account_id: bindings[8], instructions_json: bindings[9],
              expires_at: bindings[10], created_at: bindings[11], updated_at: bindings[12], paid_at: null,
              provider_reference: null, order_description: state.order?.description ?? null,
              external_reference: state.order?.external_reference ?? null,
              return_url: state.order?.return_url ?? null, app_name: sandboxAuth.appName, app_environment: 'sandbox',
            };
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return statement;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      for (const statement of statements) await statement.run();
      return [];
    },
  } as unknown as D1Database;
  return {
    env: { 'bin-pay': database, CHECKOUT_TOKEN_SECRET: checkoutSecret } as unknown as Env,
    queries,
    state,
  };
}

function sandboxCreateRequest(idempotencyKey = 'sandbox-try-001'): Request {
  return new Request('https://pay.cgs.my.id/api/v1/payments/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
    body: JSON.stringify({
      amount: 15000,
      currency: 'IDR',
      payment_method: 'qris',
      external_reference: 'TEST-ORDER-001',
      description: 'Pesanan uji',
    }),
  });
}

interface SimulationState {
  paymentStatus: string;
  orderStatus: string;
  eventSummary: string | null;
  eventRowId: string | null;
  paidEventId: string | null;
  webhookPayload: string | null;
  webhookQueued: boolean;
}

function simulationEnv(options: { status?: string; expiresAt?: string; webhookUrl?: string | null; environment?: string } = {}) {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const state: SimulationState = {
    paymentStatus: options.status ?? 'PENDING',
    orderStatus: options.status ?? 'PENDING',
    eventSummary: null,
    eventRowId: null,
    paidEventId: null,
    webhookPayload: null,
    webhookQueued: false,
  };
  const paymentRow = {
    payment_id: 'pay_sandbox_test',
    order_id: 'ord_sandbox_test',
    app_id: options.environment === 'live' ? 'app_live_test' : sandboxAuth.appId,
    reference_code: 'T9A01-TEST123456',
    amount: 15000,
    currency: 'IDR',
    status: state.paymentStatus,
    expires_at: options.expiresAt ?? new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    external_reference: 'TEST-ORDER-001',
    description: 'Pesanan uji',
    app_name: 'Quran Digital (Sandbox)',
    webhook_url: options.webhookUrl === undefined ? 'https://staging.example.com/webhooks/cgs' : options.webhookUrl,
    instructions_json: JSON.stringify({ payment_method: 'qris' }),
    webhook_queued: state.webhookQueued ? 1 : 0,
  };
  const database = {
    prepare(sql: string) {
      let bindings: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) { bindings = values; return statement; },
        async first<T>() {
          queries.push({ sql, bindings });
          if (sql.includes('WHERE p.checkout_token_hash = ?')) {
            if (options.environment === 'live') return null;
            return { ...paymentRow, status: state.paymentStatus, webhook_queued: state.webhookQueued ? 1 : 0 } as T;
          }
          if (sql.includes('SELECT p.status,') && sql.includes('webhook_queued')) {
            return {
              status: state.paymentStatus,
              paid_event_id: state.paidEventId,
              webhook_queued: state.webhookQueued ? 1 : 0,
            } as T;
          }
          if (sql.includes('SELECT status FROM payments')) return { status: state.paymentStatus } as T;
          return null;
        },
        async run() {
          queries.push({ sql, bindings });
          if (sql.includes('INSERT INTO payment_events') && state.paymentStatus === 'PENDING') {
            state.eventRowId = String(bindings[0]);
            state.eventSummary = String(bindings[8]);
          }
          if (sql.includes('UPDATE payments') && sql.includes("SET status = 'PAID'")) {
            if (state.paymentStatus === 'PENDING' && state.eventRowId === String(bindings[2])) {
              state.paymentStatus = 'PAID';
              state.paidEventId = String(bindings[2]);
            }
          } else if (sql.includes('UPDATE payments SET status = ?')) {
            const nextStatus = String(bindings[0]);
            const expiryAllowsUpdate = nextStatus === 'EXPIRED' || paymentRow.expires_at > String(bindings[5]);
            if (state.paymentStatus === 'PENDING' && expiryAllowsUpdate) state.paymentStatus = nextStatus;
          }
          if (sql.includes('UPDATE orders SET status = ?')) {
            if (state.orderStatus === 'PENDING' && state.paymentStatus === String(bindings[5])) {
              state.orderStatus = String(bindings[0]);
            }
          }
          if (sql.includes('UPDATE orders SET status = \'PAID\'')) {
            if (state.orderStatus === 'PENDING' && state.paymentStatus === 'PAID') state.orderStatus = 'PAID';
          }
          if (sql.includes('INSERT INTO webhook_deliveries')) {
            const callbackEventId = String(bindings[8]);
            if (sql.includes('p.paid_event_id = ?') && state.paymentStatus === 'PAID' &&
                state.paidEventId === callbackEventId && state.eventRowId === String(bindings[1]) && paymentRow.webhook_url) {
              state.webhookPayload = String(bindings[2]);
              state.webhookQueued = true;
            }
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return statement;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      for (const statement of statements) await statement.run();
      return [];
    },
  } as unknown as D1Database;
  return { env: { 'bin-pay': database } as unknown as Env, queries, state };
}

function simulateRequest(outcome: string): Request {
  return new Request('https://pay.cgs.my.id/api/v1/sandbox/checkout/test-token/simulate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ outcome }),
  });
}

function executionContext() {
  const pending: Promise<unknown>[] = [];
  return {
    pending,
    context: { waitUntil(promise: Promise<unknown>) { pending.push(promise); } } as unknown as ExecutionContext,
  };
}

describe('per-application sandbox payment isolation', () => {
  beforeEach(() => {
    outboxMocks.processPendingDeliveries.mockReset().mockResolvedValue({ processed: 1 });
  });

  it('fails closed if a sandbox credential is ever presented to the public-support payment path', async () => {
    const { env, queries } = sandboxCreateEnv();
    const request = new Request('https://pay.cgs.my.id/api/v1/public/support/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'support-sandbox-001' },
      body: JSON.stringify({ amount: 15000, currency: 'IDR', payment_method: 'qris' }),
    });

    await expect(createPaymentForApp(request, env, sandboxAuth, undefined, { publicSupport: true }))
      .rejects.toMatchObject({ status: 403, code: 'sandbox_public_support_not_allowed' });
    expect(queries).toEqual([]);
  });

  it('creates a payment and checkout using only the sandbox simulator', async () => {
    const { env, queries, state } = sandboxCreateEnv();
    const response = await createPaymentForApp(sandboxCreateRequest(), env, sandboxAuth);
    const payload = await response.json() as Record<string, unknown>;

    expect(response.status).toBe(201);
    expect(payload).toMatchObject({ environment: 'sandbox', test_mode: true, status: 'PENDING' });
    expect(payload.checkout_url).toContain('/checkout/');
    expect(state.payment).toMatchObject({ app_id: sandboxAuth.appId, provider_account_id: 'prv_cgs_sandbox' });
    expect(JSON.parse(String(state.payment?.instructions_json))).toMatchObject({ provider: 'sandbox', environment: 'sandbox' });
    expect(queries.some(({ sql }) => sql.includes('provider_accounts') || sql.includes('Trakteer'))).toBe(false);
    expect(queries.some(({ sql, bindings }) => sql.includes('INSERT INTO payments') && bindings.includes('prv_cgs_sandbox'))).toBe(true);
  });

  it('marks sandbox payment list rows as test data and scopes the query to the authenticated environment', async () => {
    const queries: Array<{ sql: string; bindings: unknown[] }> = [];
    const database = {
      prepare(sql: string) {
        let bindings: unknown[] = [];
        const statement = {
          bind(...values: unknown[]) { bindings = values; return statement; },
          async first<T>() {
            queries.push({ sql, bindings });
            return {
              credential_id: 'cred_sandbox_test', app_id: sandboxAuth.appId,
              app_name: sandboxAuth.appName, app_environment: 'sandbox',
              rotation_pending: 0, rotation_confirmed_at: null,
            } as T;
          },
          async run() { queries.push({ sql, bindings }); return { success: true, meta: { changes: 1 } }; },
          async all<T>() {
            queries.push({ sql, bindings });
            return { results: [{ payment_id: 'pay_sandbox_test', status: 'PENDING' }] as T[] };
          },
        };
        return statement;
      },
    } as unknown as D1Database;
    const response = await listAppPayments(
      new Request('https://pay.cgs.my.id/api/v1/payments', {
        headers: { authorization: `Bearer ${'cgs_test_key_'.padEnd(40, 'x')}` },
      }),
      { 'bin-pay': database } as unknown as Env,
    );
    const result = await response.json() as { payments: Array<Record<string, unknown>> };

    expect(result.payments[0]).toMatchObject({ payment_id: 'pay_sandbox_test', environment: 'sandbox', test_mode: true });
    const listQuery = queries.find(({ sql }) => sql.includes('FROM payments p'));
    expect(listQuery?.sql).toContain('a.environment = ?');
    expect(listQuery?.bindings).toEqual(['sandbox', sandboxAuth.appId, null, null, 25]);
  });

  it('simulates PAID with a sandbox-only event and an environment-marked test callback', async () => {
    const { env, queries, state } = simulationEnv();
    const { context, pending } = executionContext();
    const response = await simulateSandboxPayment(simulateRequest('PAID'), env, 'test-token', context);
    const payload = await response.json() as Record<string, unknown>;
    await Promise.all(pending);

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({ status: 'PAID', environment: 'sandbox', webhook_queued: true });
    expect(state).toMatchObject({ paymentStatus: 'PAID', orderStatus: 'PAID', webhookQueued: true });
    expect(JSON.parse(String(state.eventSummary))).toMatchObject({ environment: 'sandbox', outcome: 'PAID' });
    expect(JSON.parse(String(state.webhookPayload))).toMatchObject({
      event: 'payment.paid',
      data: { status: 'PAID', provider: 'sandbox', environment: 'sandbox', test_mode: true },
    });
    expect(queries[0]?.sql).toContain("a.environment = 'sandbox'");
    expect(queries[0]?.bindings).toContain('prv_cgs_sandbox');
    const callbackInsert = queries.find(({ sql }) => sql.includes('INSERT INTO webhook_deliveries'));
    expect(callbackInsert?.sql).toContain("a.environment = 'sandbox'");
    expect(callbackInsert?.sql).toContain('p.paid_event_id = ?');
    expect(callbackInsert?.sql).toContain("e.event_type = 'sandbox.payment.simulated'");
    expect(callbackInsert?.bindings.at(-1)).toBe(state.paidEventId);
    expect(state.paidEventId).not.toBeNull();
    expect(outboxMocks.processPendingDeliveries).toHaveBeenCalledOnce();
  });

  it('returns the committed paid result on a repeated simulation without creating another callback', async () => {
    const { env, queries, state } = simulationEnv();
    const context = executionContext().context;
    const first = await simulateSandboxPayment(simulateRequest('PAID'), env, 'test-token', context);
    const second = await simulateSandboxPayment(simulateRequest('PAID'), env, 'test-token', context);

    expect(await first.json()).toMatchObject({ status: 'PAID', environment: 'sandbox', webhook_queued: true });
    expect(await second.json()).toMatchObject({ status: 'PAID', environment: 'sandbox', already_simulated: true, webhook_queued: true });
    expect(queries.filter(({ sql }) => sql.includes('INSERT INTO webhook_deliveries'))).toHaveLength(1);
    expect(state.paymentStatus).toBe('PAID');
  });

  it.each(['FAILED', 'EXPIRED'] as const)('simulates %s without a paid event or outgoing webhook', async (outcome) => {
    const { env, state, queries } = simulationEnv({ webhookUrl: 'https://staging.example.com/webhooks/cgs' });
    const response = await simulateSandboxPayment(simulateRequest(outcome), env, 'test-token', executionContext().context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: outcome, environment: 'sandbox' });
    expect(state).toMatchObject({ paymentStatus: outcome, orderStatus: outcome, webhookQueued: false, eventSummary: null, webhookPayload: null });
    expect(queries.some(({ sql }) => sql.includes('INSERT INTO payment_events') || sql.includes('INSERT INTO webhook_deliveries'))).toBe(false);
  });

  it('does not allow the simulator to find a live payment token', async () => {
    const { env, queries } = simulationEnv({ environment: 'live' });
    await expect(simulateSandboxPayment(simulateRequest('PAID'), env, 'live-token', executionContext().context))
      .rejects.toMatchObject({ status: 404, code: 'sandbox_checkout_not_found' });
    expect(queries[0]?.sql).toContain("a.environment = 'sandbox'");
    expect(queries[0]?.bindings).toContain('prv_cgs_sandbox');
    expect(outboxMocks.processPendingDeliveries).not.toHaveBeenCalled();
  });

  it('expires a pending test checkout instead of marking an old token as paid', async () => {
    const { env, state } = simulationEnv({ expiresAt: '2020-01-01T00:00:00.000Z' });
    const response = await simulateSandboxPayment(simulateRequest('PAID'), env, 'test-token', executionContext().context);
    expect(await response.json()).toMatchObject({ status: 'EXPIRED', environment: 'sandbox' });
    expect(state.paymentStatus).toBe('EXPIRED');
    expect(state.eventSummary).toBeNull();
    expect(state.webhookPayload).toBeNull();
  });
});
