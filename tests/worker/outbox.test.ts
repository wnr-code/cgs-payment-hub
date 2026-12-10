import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptSecret, hmacHex } from '../../src/worker/crypto';
import { cleanupExpiredIdempotencyRecords, processPendingDeliveries } from '../../src/worker/outbox';
import type { Env } from '../../src/worker/types';

const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(13)));
const webhookSecret = 'synthetic-per-app-webhook-secret-for-tests';
const payloadJson = JSON.stringify({
  id: 'cgs_event_test_001',
  event: 'payment.paid',
  data: { payment_id: 'pay_test_001', amount: 5000, currency: 'IDR', status: 'PAID' },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function outboxEnv(initialAttemptCount = 0) {
  const state: {
    status: string;
    attemptCount: number;
    lastHttpStatus: number | null;
    nextAttemptAt: string | null;
    deliveredAt: string | null;
    lastError: string | null;
    auditActions: string[];
  } = {
    status: 'PENDING',
    attemptCount: initialAttemptCount,
    lastHttpStatus: null,
    nextAttemptAt: null,
    deliveredAt: null,
    lastError: null,
    auditActions: [],
  };

  const database = {
    prepare(sql: string) {
      let bindings: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) {
          bindings = values;
          return statement;
        },
        async all<T>() {
          if (sql.includes('SELECT id FROM webhook_deliveries')) {
            const due = state.status === 'PENDING' || state.status === 'IN_FLIGHT';
            return { results: due ? [{ id: 'whd_test_001' } as T] : [] };
          }
          return { results: [] as T[] };
        },
        async first<T>() {
          if (sql.includes('SELECT d.id, d.app_id, d.target_url')) {
            return {
              id: 'whd_test_001',
              app_id: 'app_test_001',
              target_url: 'https://app.example.test/hooks/payment',
              payload_json: payloadJson,
              attempt_count: state.attemptCount,
              max_attempts: 10,
              lease_token: bindings[1],
              webhook_secret_ciphertext: await encryptSecret(webhookSecret, encryptionKey),
            } as T;
          }
          return null;
        },
        async run() {
          if (sql.includes("SET status = 'IN_FLIGHT'")) {
            state.status = 'IN_FLIGHT';
            state.attemptCount += 1;
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("SET status = 'DELIVERED'")) {
            state.status = 'DELIVERED';
            state.lastHttpStatus = Number(bindings[0]);
            state.deliveredAt = String(bindings[2]);
            state.lastError = null;
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes('SET status = ?, last_http_status = ?')) {
            state.status = String(bindings[0]);
            state.lastHttpStatus = bindings[1] === null ? null : Number(bindings[1]);
            state.lastError = String(bindings[3]);
            state.nextAttemptAt = String(bindings[4]);
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("'webhook.delivery_succeeded'")) state.auditActions.push('webhook.delivery_succeeded');
          if (sql.includes("'webhook.delivery_failed'")) state.auditActions.push('webhook.delivery_failed');
          return { success: true, meta: { changes: 1 } };
        },
      };
      return statement;
    },
  } as unknown as D1Database;

  const env = { 'bin-pay': database, CREDENTIALS_ENCRYPTION_KEY: encryptionKey } as unknown as Env;
  return { env, state };
}

describe('outgoing per-app webhook outbox', () => {
  it('signs the exact stored payload per application and marks a 2xx response delivered', async () => {
    const { env, state } = outboxEnv();
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await processPendingDeliveries(env);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = new Headers(init.headers);
    const timestamp = headers.get('x-cgs-timestamp');
    expect(url).toBe('https://app.example.test/hooks/payment');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(init.body).toBe(payloadJson);
    expect(headers.get('x-cgs-event-id')).toBe('cgs_event_test_001');
    expect(timestamp).toMatch(/^\d+$/);
    expect(headers.get('x-cgs-signature')).toBe(`sha256=${await hmacHex(webhookSecret, `${timestamp}.${payloadJson}`)}`);
    expect(state).toMatchObject({ status: 'DELIVERED', attemptCount: 1, lastHttpStatus: 204 });
    expect(state.auditActions).toContain('webhook.delivery_succeeded');
  });

  it('backs off and leaves non-2xx responses queued for retry', async () => {
    const { env, state } = outboxEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));

    await processPendingDeliveries(env);

    expect(state.status).toBe('PENDING');
    expect(state.attemptCount).toBe(1);
    expect(state.lastHttpStatus).toBe(503);
    expect(state.lastError).toBe('Webhook returned HTTP 503.');
    expect(Date.parse(state.nextAttemptAt || '')).toBeGreaterThan(Date.now());
    expect(state.auditActions).toContain('webhook.delivery_failed');
  });

  it('moves a delivery to DEAD after its tenth failed attempt', async () => {
    const { env, state } = outboxEnv(9);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));

    await processPendingDeliveries(env);

    expect(state.status).toBe('DEAD');
    expect(state.attemptCount).toBe(10);
    expect(state.lastHttpStatus).toBe(503);
    expect(state.auditActions).toContain('webhook.delivery_failed');
  });

  it('issues a bounded cleanup query for records whose 48-hour retention has expired', async () => {
    const statements: Array<{ sql: string; bindings: unknown[] }> = [];
    const database = {
      prepare(sql: string) {
        let bindings: unknown[] = [];
        const statement = {
          bind(...values: unknown[]) {
            bindings = values;
            return statement;
          },
          async run() {
            statements.push({ sql, bindings });
            return { success: true, meta: { changes: 1 } };
          },
        };
        return statement;
      },
    } as unknown as D1Database;
    const env = { 'bin-pay': database } as unknown as Env;
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    try {
      await cleanupExpiredIdempotencyRecords(env);
    } finally {
      vi.useRealTimers();
    }

    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).toContain('DELETE FROM idempotency_records');
    expect(statements[0]?.sql).toContain('WHERE expires_at <= ?');
    expect(statements[0]?.sql).toContain('LIMIT ?');
    expect(statements[0]?.bindings).toEqual(['2026-12-10T00:00:00.000Z', 500]);
  });
});
