import { describe, expect, it } from 'vitest';
import { getAdminOverview, listPaymentEvents } from '../../src/worker/admin';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-test-key-that-is-longer-than-32-characters';

function isolatedAdminEnv() {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const env = {
    ADMIN_API_KEY: adminKey,
    'bin-pay': {
      prepare(sql: string) {
        let bindings: unknown[] = [];
        const statement = {
          bind(...values: unknown[]) { bindings = values; return statement; },
          async run() { queries.push({ sql, bindings }); return { success: true, meta: { changes: 1 } }; },
          async first<T>() {
            queries.push({ sql, bindings });
            if (sql.includes('SELECT id, display_name, status FROM admin_users')) {
              return { id: 'adm_test', display_name: 'CGS Admin', status: 'ACTIVE' } as T;
            }
            if (sql.includes('FROM payments') && sql.includes('paid_amount')) {
              return { total: 3, paid: 2, pending: 1, paid_amount: 30000 } as T;
            }
            if (sql.includes('FROM webhook_deliveries d') && sql.includes('COUNT(*) AS total')) {
              return { total: 2, pending: 1, dead: 0 } as T;
            }
            return null;
          },
          async all<T>() {
            queries.push({ sql, bindings });
            return { results: [] as T[], success: true };
          },
        };
        return statement;
      },
    },
  } as unknown as Env;
  return { env, queries };
}

describe('admin live and sandbox separation', () => {
  it('keeps overview totals and recent webhook rows scoped to live applications', async () => {
    const { env, queries } = isolatedAdminEnv();
    const response = await getAdminOverview(
      new Request('https://pay.cgs.my.id/api/v1/admin/overview', { headers: { 'x-admin-key': adminKey } }),
      env,
    );
    const result = await response.json() as { summary: Record<string, number>; recent_deliveries: unknown[] };

    expect(result.summary).toMatchObject({ payments_total: 3, payments_paid: 2, paid_amount_idr: 30000, deliveries_total: 2 });
    expect(result.recent_deliveries).toEqual([]);
    const paymentAggregate = queries.find(({ sql }) => sql.includes('paid_amount'))?.sql ?? '';
    const deliveryAggregate = queries.find(({ sql }) => sql.includes('COUNT(*) AS total') && sql.includes('webhook_deliveries'))?.sql ?? '';
    const recentDeliveries = queries.find(({ sql }) => sql.includes('SELECT d.id, d.status'))?.sql ?? '';
    expect(paymentAggregate).toContain("a.environment = 'live'");
    expect(deliveryAggregate).toContain("a.environment = 'live'");
    expect(deliveryAggregate).toContain("WHEN d.status = 'PENDING'");
    expect(deliveryAggregate).toContain("WHEN d.status = 'DEAD'");
    expect(deliveryAggregate).not.toMatch(/WHEN\s+status\s*=/);
    expect(recentDeliveries).toContain("a.environment = 'live'");
  });

  it('hides sandbox payment events from the live event monitor', async () => {
    const { env, queries } = isolatedAdminEnv();
    const response = await listPaymentEvents(
      new Request('https://pay.cgs.my.id/api/v1/admin/payment-events', { headers: { 'x-admin-key': adminKey } }),
      env,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ payment_events: [] });
    const eventQuery = queries.find(({ sql }) => sql.includes('FROM payment_events e'))?.sql ?? '';
    expect(eventQuery).toContain("a.environment = 'live'");
  });
});
