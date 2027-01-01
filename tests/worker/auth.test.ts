import { describe, expect, it } from 'vitest';
import { authenticateApp } from '../../src/worker/auth';
import type { Env } from '../../src/worker/types';

function authEnv(environment: string) {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const env = {
    'bin-pay': {
      prepare(sql: string) {
        let bindings: unknown[] = [];
        const statement = {
          bind(...values: unknown[]) { bindings = values; return statement; },
          async first<T>() {
            queries.push({ sql, bindings });
            return {
              credential_id: 'cred_test',
              app_id: environment === 'sandbox' ? 'app_sandbox_test' : 'app_live_test',
              app_name: environment === 'sandbox' ? 'Test app (Sandbox)' : 'Test app',
              app_environment: environment,
              rotation_pending: 0,
              rotation_confirmed_at: null,
            } as T;
          },
          async run() { queries.push({ sql, bindings }); return { success: true, meta: { changes: 1 } }; },
        };
        return statement;
      },
    },
  } as unknown as Env;
  return { env, queries };
}

describe('application credential environment', () => {
  it('rejects unknown application environments instead of treating them as live', async () => {
    const { env } = authEnv('unknown');
    const request = new Request('https://pay.cgs.my.id/api/v1/payments', {
      headers: { authorization: `Bearer ${'cgs_test_key_'.padEnd(40, 'x')}` },
    });
    await expect(authenticateApp(request, env)).rejects.toMatchObject({
      status: 503,
      code: 'application_environment_invalid',
    });
  });

  it.each([
    { databaseEnvironment: 'live' as const, expected: 'live', appId: 'app_live_test' },
    { databaseEnvironment: 'sandbox' as const, expected: 'sandbox', appId: 'app_sandbox_test' },
  ])('uses the environment attached to the authenticated application credential', async ({ databaseEnvironment, expected, appId }) => {
    const { env, queries } = authEnv(databaseEnvironment);
    const request = new Request('https://pay.cgs.my.id/api/v1/payments', {
      headers: { authorization: `Bearer ${'cgs_test_key_'.padEnd(40, 'x')}` },
    });
    const auth = await authenticateApp(request, env);

    expect(auth).toMatchObject({ appId, environment: expected });
    expect(queries[0]?.sql).toContain('a.environment AS app_environment');
    expect(queries[0]?.sql).toContain("a.status = 'ACTIVE'");
  });
});
