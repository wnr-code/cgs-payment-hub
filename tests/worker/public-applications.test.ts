import { describe, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index';
import { listPublicApplications } from '../../src/worker/public-applications';
import type { Env } from '../../src/worker/types';

const executionContext = {} as unknown as ExecutionContext;

describe('public registered applications', () => {
  it('returns only public display data for active, configured applications', async () => {
    const all = vi.fn(async () => ({
      results: [
        {
          id: 'app_quran',
          name: 'Quran Digital',
          website_url: 'https://quran.cgs.my.id',
          updated_at: '2026-12-09T00:00:00.000Z',
        },
      ],
    }));
    const prepare = vi.fn((_sql: string) => ({ all }));
    const env = { 'bin-pay': { prepare } } as unknown as Env;

    const response = await listPublicApplications(env);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ applications: [{ name: 'Quran Digital' }] });
    expect(prepare).toHaveBeenCalledOnce();
    const query = prepare.mock.calls[0]?.[0] ?? '';
    expect(query).toMatch(/SELECT\s+a\.name\s+FROM/i);
    expect(query).toContain("a.status = 'ACTIVE'");
    expect(query).toContain("a.environment = 'live'");
    expect(query).toContain('a.webhook_url IS NOT NULL');
    expect(query).toContain('length(trim(a.webhook_url)) > 0');
    expect(query).not.toMatch(/SELECT[^]*\b(?:id|slug|description|website_url|prefix|updated_at|webhook_secret|webhook_verification_status|credentials|order_count)\b/i);
  });

  it('does not return identifiers, descriptions, websites, or other app settings in the public response', async () => {
    const env = {
      'bin-pay': {
        prepare: () => ({ all: async () => ({ results: [{
          id: 'app_no_site', name: 'App Tanpa Situs', website_url: null, updated_at: '2026-12-09',
        }] }) }),
      },
    } as unknown as Env;

    const response = await listPublicApplications(env);

    expect(await response.json()).toEqual({ applications: [{ name: 'App Tanpa Situs' }] });
  });

  it('routes public GET requests without admin authentication and rejects writes', async () => {
    const all = vi.fn(async () => ({ results: [] }));
    const env = { 'bin-pay': { prepare: () => ({ all }) } } as unknown as Env;

    const response = await worker.fetch(new Request('https://pay.cgs.my.id/api/v1/public/applications'), env, executionContext);
    const writeResponse = await worker.fetch(new Request('https://pay.cgs.my.id/api/v1/public/applications', { method: 'POST' }), env, executionContext);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ applications: [] });
    expect(writeResponse.status).toBe(405);
    expect(all).toHaveBeenCalledOnce();
  });
});
