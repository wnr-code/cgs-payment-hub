import { describe, expect, it } from 'vitest';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';

describe('scheduled maintenance', () => {
  it('expires pending payments and processes the due outbox batch', async () => {
    const sqlStatements: string[] = [];
    const database = {
      prepare(sql: string) {
        const statement = {
          bind() { return statement; },
          async run() {
            sqlStatements.push(sql);
            return { success: true, meta: { changes: 0 } };
          },
          async all<T>() {
            sqlStatements.push(sql);
            return { results: [] as T[] };
          },
        };
        return statement;
      },
      async batch(statements: Array<{ run: () => Promise<unknown> }>) {
        for (const statement of statements) await statement.run();
        return [];
      },
    } as unknown as D1Database;
    const env = { 'bin-pay': database } as unknown as Env;
    const pending: Promise<unknown>[] = [];
    const context = {
      waitUntil(promise: Promise<unknown>) { pending.push(promise); },
    } as unknown as ExecutionContext;

    await worker.scheduled({} as ScheduledController, env, context);
    await Promise.all(pending);

    expect(sqlStatements.some((sql) => sql.includes("UPDATE payments SET status = 'EXPIRED'"))).toBe(true);
    expect(sqlStatements.some((sql) => sql.includes("UPDATE orders SET status = 'EXPIRED'"))).toBe(true);
    expect(sqlStatements.some((sql) => sql.includes('SELECT id FROM webhook_deliveries'))).toBe(true);
    expect(sqlStatements.some((sql) => sql.includes('DELETE FROM public_report_rate_limits'))).toBe(true);
  });
});
