import { describe, expect, it } from 'vitest';
import { listWebhookDeliveries } from '../../src/worker/admin';
import type { Env } from '../../src/worker/types';

const adminKey = 'admin-test-key-that-is-longer-than-32-characters';

function deliveryEnv(options: {
  deliveries?: Array<Record<string, unknown>>;
  summary?: Record<string, number> | null;
} = {}) {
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
            queries.push({ sql, bindings });
            return (options.summary ?? null) as T | null;
          },
          async all<T>() {
            queries.push({ sql, bindings });
            return { results: (options.deliveries ?? []) as T[], success: true };
          },
        };
      },
    },
  } as unknown as Env;
  return { env, queries };
}

describe('admin webhook delivery monitor', () => {
  it('returns deliveries, filter totals, and applies status and app filters', async () => {
    const { env, queries } = deliveryEnv({
      deliveries: [{ id: 'del_123', app_id: 'app_123', event_id: 'cgs_evt_123', status: 'DELIVERED' }],
      summary: { total: 9, pending: 1, in_flight: 2, delivered: 5, dead: 1 },
    });
    const response = await listWebhookDeliveries(
      new Request('https://hub.example/api/v1/admin/webhook-deliveries?status=DELIVERED&app_id=app_123&limit=10', {
        headers: { 'x-admin-key': adminKey },
      }),
      env,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      deliveries: [{ id: 'del_123', app_id: 'app_123', event_id: 'cgs_evt_123', status: 'DELIVERED' }],
      summary: { total: 9, pending: 1, in_flight: 2, delivered: 5, dead: 1 },
    });
    expect(queries).toHaveLength(2);
    expect(queries[0]?.sql).toContain("a.environment = 'live'");
    expect(queries[0]?.sql).toContain('d.status = ? AND d.app_id = ?');
    expect(queries[0]?.sql).toContain("CASE WHEN json_valid(d.payload_json) THEN json_extract(d.payload_json, '$.id') ELSE NULL END AS event_id");
    expect(queries[1]?.sql).toContain("a.environment = 'live'");
    expect(queries[0]?.bindings).toEqual(['DELIVERED', 'app_123', 10]);
    expect(queries[1]?.bindings).toEqual(['app_123', 'app_123']);
  });

  it('returns zero totals for an empty delivery table', async () => {
    const { env } = deliveryEnv();
    const response = await listWebhookDeliveries(
      new Request('https://hub.example/api/v1/admin/webhook-deliveries', { headers: { 'x-admin-key': adminKey } }),
      env,
    );
    expect(await response.json()).toEqual({
      deliveries: [],
      summary: { total: 0, pending: 0, in_flight: 0, delivered: 0, dead: 0 },
    });
  });

  it('rejects invalid status and overly long application filters', async () => {
    const { env, queries } = deliveryEnv();
    await expect(listWebhookDeliveries(
      new Request('https://hub.example/api/v1/admin/webhook-deliveries?status=unknown', {
        headers: { 'x-admin-key': adminKey },
      }), env,
    )).rejects.toMatchObject({ status: 400, code: 'invalid_status' });
    await expect(listWebhookDeliveries(
      new Request(`https://hub.example/api/v1/admin/webhook-deliveries?app_id=${'a'.repeat(181)}`, {
        headers: { 'x-admin-key': adminKey },
      }), env,
    )).rejects.toMatchObject({ status: 400, code: 'invalid_app_id' });
    expect(queries).toHaveLength(0);
  });
});
