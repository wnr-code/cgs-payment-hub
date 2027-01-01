import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../../src/client/api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('admin API request errors', () => {
  it('adds a safe route, status, and request ID to server-error diagnostics', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { code: 'internal_error', message: 'Permintaan tidak dapat diproses.' },
      request_id: 'cf-ray-test-123',
    }), { status: 500, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    let caught: (Error & { status?: number; requestId?: string; requestPath?: string }) | undefined;
    try {
      await apiRequest('/api/v1/admin/overview?private_filter=do-not-display');
    } catch (error) {
      caught = error as Error & { status?: number; requestId?: string; requestPath?: string };
    }

    expect(caught).toBeDefined();
    expect(caught).toMatchObject({
      status: 500,
      requestId: 'cf-ray-test-123',
      requestPath: '/api/v1/admin/overview',
    });
    expect(caught?.message).toContain('HTTP 500');
    expect(caught?.message).toContain('ID cf-ray-test-123');
    expect(caught?.message).toContain('/api/v1/admin/overview');
    expect(caught?.message).not.toContain('do-not-display');
  });

  it('preserves expected client error messages without exposing diagnostics in normal flows', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { code: 'admin_unauthorized', message: 'Sesi admin tidak valid.' },
      request_id: 'cf-ray-test-401',
    }), { status: 401, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/api/v1/admin/session')).rejects.toMatchObject({
      message: 'Sesi admin tidak valid.',
      status: 401,
      requestId: 'cf-ray-test-401',
    });
  });
});
