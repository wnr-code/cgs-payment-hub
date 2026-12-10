import { describe, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';

function previewEnv(): { env: Env; assetFetch: ReturnType<typeof vi.fn> } {
  const assetFetch = vi.fn(async () => new Response('<main>preview dashboard</main>'));
  const env = {
    ENVIRONMENT: 'preview',
    PUBLIC_BASE_URL: 'https://preview.invalid',
    ASSETS: { fetch: assetFetch } as unknown as Fetcher,
  } as unknown as Env;
  return { env, assetFetch };
}

const executionContext = {} as unknown as ExecutionContext;

describe('isolated Worker Preview', () => {
  it('serves the static dashboard without a D1 binding', async () => {
    const { env, assetFetch } = previewEnv();
    const response = await worker.fetch(new Request('https://preview.invalid/'), env, executionContext);

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('preview dashboard');
    expect(assetFetch).toHaveBeenCalledOnce();
  });

  it('fails closed for database-backed API routes when preview D1 is absent', async () => {
    const { env } = previewEnv();
    const response = await worker.fetch(
      new Request('https://preview.invalid/api/v1/admin/overview'),
      env,
      executionContext,
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: 'preview_database_unavailable' },
    });
  });

  it('fails closed for dynamic checkout routes when preview D1 is absent', async () => {
    const { env } = previewEnv();
    const response = await worker.fetch(
      new Request('https://preview.invalid/checkout/test-token'),
      env,
      executionContext,
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: 'preview_database_unavailable' },
    });
  });
});
