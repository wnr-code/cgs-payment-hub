import { describe, expect, it } from 'vitest';
import { listAdminPayments } from '../../src/worker/admin';
import { HttpError } from '../../src/worker/errors';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-test-key-that-is-longer-than-32-characters';

function paymentEnv() {
  const payment = {
    id: 'pay_123',
    app_id: 'app_123',
    app_name: 'Quran Digital',
    app_slug: 'quran-digital',
    external_reference: 'ORDER-42',
    reference_code: 'CGS-ABC123',
    amount: 15000,
    currency: 'IDR',
    status: 'PAID',
    provider_reference: 'TRK-42',
    expires_at: '2026-12-09T12:00:00.000Z',
    created_at: '2026-12-09T11:00:00.000Z',
    updated_at: '2026-12-09T11:05:00.000Z',
    paid_at: '2026-12-09T11:05:00.000Z',
  };
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const env = {
    ADMIN_API_KEY: adminKey,
    'bin-pay': {
      prepare(sql: string) {
        let bindings: unknown[] = [];
        return {
          bind(...values: unknown[]) {
            bindings = values;
            return this;
          },
          async run() {
            return { success: true };
          },
          async first<T>() {
            if (sql.includes('SELECT id, display_name, status FROM admin_users')) {
              return { id: 'adm_test', display_name: 'CGS Admin', status: 'ACTIVE' } as T;
            }
            return null;
          },
          async all<T>() {
            queries.push({ sql, bindings });
            return { results: [payment] as T[], success: true };
          },
        };
      },
    },
  } as unknown as Env;
  return { env, queries };
}

describe('admin payment ledger', () => {
  it('returns payment rows and binds status, app, and limit filters', async () => {
    const { env, queries } = paymentEnv();
    const response = await listAdminPayments(
      new Request('https://hub.example/api/v1/admin/payments?status=paid&app_id=app_123&limit=10', {
        headers: { 'x-admin-key': adminKey },
      }),
      env,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ payments: [expect.objectContaining({
      id: 'pay_123',
      app_name: 'Quran Digital',
      reference_code: 'CGS-ABC123',
      amount: 15000,
      status: 'PAID',
    })] });
    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toContain('FROM payments p');
    expect(queries[0]?.sql).toContain("a.environment = 'live'");
    expect(queries[0]?.bindings).toEqual(['PAID', 'app_123', 10]);
  });

  it('rejects unsupported status filters', async () => {
    const { env, queries } = paymentEnv();
    await expect(listAdminPayments(
      new Request('https://hub.example/api/v1/admin/payments?status=unknown', {
        headers: { 'x-admin-key': adminKey },
      }),
      env,
    )).rejects.toMatchObject({ status: 400, code: 'invalid_payment_status' });
    expect(queries).toHaveLength(0);
  });

  it('requires the admin key', async () => {
    const { env, queries } = paymentEnv();
    await expect(listAdminPayments(
      new Request('https://hub.example/api/v1/admin/payments'),
      env,
    )).rejects.toBeInstanceOf(HttpError);
    expect(queries).toHaveLength(0);
  });
});
