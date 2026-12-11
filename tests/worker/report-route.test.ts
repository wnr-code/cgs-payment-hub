import { describe, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';

function reportPageEnv() {
  const assetFetch = vi.fn(async (_request: Request) => new Response('<main>Laporkan masalah</main>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  }));
  const env = { ASSETS: { fetch: assetFetch } as unknown as Fetcher } as unknown as Env;
  return { env, assetFetch };
}

const executionContext = {} as unknown as ExecutionContext;

describe('public bug report page', () => {
  it.each(['/report', '/bug-report', '/laporan'])('serves the report form at %s', async (path) => {
    const { env, assetFetch } = reportPageEnv();

    const response = await worker.fetch(new Request(`https://pay.cgs.my.id${path}`), env, executionContext);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(await response.text()).toContain('Laporkan masalah');
    expect(assetFetch).toHaveBeenCalledOnce();
    const assetRequest = assetFetch.mock.calls[0]![0] as Request;
    expect(new URL(assetRequest.url).pathname).toBe('/report.html');
  });

  it('allows only GET on the report page routes', async () => {
    const { env, assetFetch } = reportPageEnv();

    const response = await worker.fetch(new Request('https://pay.cgs.my.id/laporan', { method: 'POST' }), env, executionContext);

    expect(response.status).toBe(405);
    expect(await response.json()).toMatchObject({ error: { code: 'method_not_allowed' } });
    expect(assetFetch).not.toHaveBeenCalled();
  });
});
