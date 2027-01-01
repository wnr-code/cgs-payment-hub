import { describe, expect, it } from 'vitest';
import { replayWebhookDelivery } from '../../src/worker/webhooks';
import type { AdminAuth, Env } from '../../src/worker/types';

const actor: AdminAuth = { id: 'adm_replay_test', displayName: 'CGS Admin' };

function replayEnv(applicationEnvironment: 'live' | 'sandbox', replayChanges = 1) {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const env = {
    'bin-pay': {
      prepare(sql: string) {
        let bindings: unknown[] = [];
        const statement = {
          bind(...values: unknown[]) { bindings = values; return statement; },
          async first<T>() {
            queries.push({ sql, bindings });
            if (sql.includes('FROM webhook_deliveries d JOIN applications a') && sql.includes('d.attempt_count')) {
              return applicationEnvironment === 'live'
                ? { id: 'whd_test', status: 'DEAD', attempt_count: 3 } as T
                : null;
            }
            if (sql.includes('SELECT d.status') && sql.includes('FROM webhook_deliveries d JOIN applications a')) {
              return applicationEnvironment === 'live' && replayChanges === 0 ? { status: 'IN_FLIGHT' } as T : null;
            }
            return null;
          },
          async run() {
            queries.push({ sql, bindings });
            return { success: true, meta: { changes: sql.includes("SET status = 'PENDING'") ? replayChanges : 1 } };
          },
        };
        return statement;
      },
    },
  } as unknown as Env;
  return { env, queries };
}

function replayRequest(): Request {
  return new Request('https://pay.cgs.my.id/api/v1/webhooks/replay', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ delivery_id: 'whd_test' }),
  });
}

describe('admin webhook replay isolation', () => {
  it('cannot replay a sandbox callback through the live admin action', async () => {
    const { env, queries } = replayEnv('sandbox');
    await expect(replayWebhookDelivery(replayRequest(), env, 'req_replay_sandbox', actor))
      .rejects.toMatchObject({ status: 404, code: 'delivery_not_found' });
    expect(queries[0]?.sql).toContain("a.environment = 'live'");
    expect(queries.some(({ sql }) => sql.includes("SET status = 'PENDING'"))).toBe(false);
  });

  it('still replays a live callback and constrains the update to live applications', async () => {
    const { env, queries } = replayEnv('live');
    const response = await replayWebhookDelivery(replayRequest(), env, 'req_replay_live', actor);

    expect(response.status).toBe(202);
    const update = queries.find(({ sql }) => sql.includes("SET status = 'PENDING'"));
    expect(update?.sql).toContain("a.environment = 'live'");
  });

  it('does not report a replay as accepted if the delivery becomes in-flight during the request', async () => {
    const { env } = replayEnv('live', 0);
    await expect(replayWebhookDelivery(replayRequest(), env, 'req_replay_race', actor))
      .rejects.toMatchObject({ status: 409, code: 'delivery_in_flight' });
  });
});
