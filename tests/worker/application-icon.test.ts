import { afterEach, describe, expect, it, vi } from 'vitest';
import { serveApplicationIcon } from '../../src/worker/application-icon';
import type { Env } from '../../src/worker/types';

const appId = 'app_quran';
const updatedAt = '2026-12-09T00:00:00.000Z';

function iconEnv(websiteUrl: string | null = 'https://quran.example.id') {
  const queries: string[] = [];
  const env = {
    'bin-pay': {
      prepare(sql: string) {
        return {
          bind(id: string) {
            expect(id).toBe(appId);
            return this;
          },
          async first() {
            queries.push(sql);
            return { website_url: websiteUrl, updated_at: updatedAt };
          },
        };
      },
    },
  } as unknown as Env;
  return { env, queries };
}

function iconRequest(version = updatedAt) {
  return new Request(`https://pay.cgs.my.id/api/v1/public/applications/${appId}/icon?v=${encodeURIComponent(version)}`);
}

function mockFetch(responder: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return responder(url, init);
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('caches', undefined);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('public application icon proxy', () => {
  it('discovers and serves a same-origin raster favicon with safe response headers', async () => {
    const imageBytes = new Uint8Array([1, 2, 3, 4]);
    const fetchMock = mockFetch((url, init) => {
      expect(init?.redirect).toBe('manual');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      if (url.pathname === '/') {
        return new Response('<html><head><link rel="icon" sizes="64x64" href="/assets/app.png"></head></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      if (url.pathname === '/assets/app.png') {
        return new Response(imageBytes, { headers: { 'content-type': 'image/png' } });
      }
      return new Response(null, { status: 404 });
    });

    const response = await serveApplicationIcon(iconRequest(), iconEnv().env, appId);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(response.headers.get('cache-control')).toContain('s-maxage=86400');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...imageBytes]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('resolves relative manifest icon URLs from the manifest directory', async () => {
    const imageBytes = new Uint8Array([9, 8, 7, 6]);
    const fetchMock = mockFetch((url) => {
      if (url.pathname === '/') {
        return new Response('<html><head><link rel="manifest" href="/assets/site.webmanifest"></head></html>', {
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url.pathname === '/assets/site.webmanifest') {
        return new Response(JSON.stringify({
          icons: [{ src: 'icons/app.png', sizes: '512x512', type: 'image/png' }],
        }), { headers: { 'content-type': 'application/manifest+json' } });
      }
      if (url.pathname === '/assets/icons/app.png') {
        return new Response(imageBytes, { headers: { 'content-type': 'image/png' } });
      }
      return new Response(null, { status: 404 });
    });

    const response = await serveApplicationIcon(iconRequest(), iconEnv().env, appId);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...imageBytes]);
    expect(fetchMock.mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : String(input)).pathname))
      .toEqual(['/', '/assets/site.webmanifest', '/assets/icons/app.png']);
  });

  it('never follows cross-origin icon links or redirects and falls back to not found', async () => {
    const fetchMock = mockFetch((url) => {
      if (url.pathname === '/') {
        return new Response('<link rel="icon" href="https://attacker.example/icon.png">', {
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response(null, { status: 404 });
    });

    const response = await serveApplicationIcon(iconRequest(), iconEnv().env, appId);

    expect(response.status).toBe(404);
    expect(fetchMock.mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : String(input)).origin))
      .toEqual(['https://quran.example.id', 'https://quran.example.id']);
  });

  it('rejects an SVG icon and returns the fallback response', async () => {
    const fetchMock = mockFetch((url) => {
      if (url.pathname === '/') {
        return new Response('<link rel="icon" href="/favicon.svg">', {
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url.pathname === '/favicon.svg') {
        return new Response('<svg><script>alert(1)</script></svg>', { headers: { 'content-type': 'image/svg+xml' } });
      }
      return new Response(null, { status: 404 });
    });

    const response = await serveApplicationIcon(iconRequest(), iconEnv().env, appId);

    expect(response.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not fetch for missing, private, or stale application icon configuration', async () => {
    const noWebsiteFetch = mockFetch(() => new Response('unexpected'));
    const noWebsite = await serveApplicationIcon(iconRequest(), iconEnv(null).env, appId);
    expect(noWebsite.status).toBe(404);
    expect(noWebsiteFetch).not.toHaveBeenCalled();

    const privateFetch = mockFetch(() => new Response('unexpected'));
    const privateSite = await serveApplicationIcon(iconRequest(), iconEnv('https://192.168.1.5').env, appId);
    expect(privateSite.status).toBe(404);
    expect(privateFetch).not.toHaveBeenCalled();

    const staleFetch = mockFetch(() => new Response('unexpected'));
    const staleIcon = await serveApplicationIcon(iconRequest('2026-12-08T00:00:00.000Z'), iconEnv().env, appId);
    expect(staleIcon.status).toBe(404);
    expect(staleFetch).not.toHaveBeenCalled();
  });

  it('blocks cross-origin redirects from the application homepage', async () => {
    const fetchMock = mockFetch((url) => {
      if (url.pathname === '/') {
        return new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/admin' } });
      }
      return new Response(null, { status: 404 });
    });

    const response = await serveApplicationIcon(iconRequest(), iconEnv().env, appId);

    expect(response.status).toBe(404);
    expect(fetchMock.mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : String(input)).origin))
      .toEqual(['https://quran.example.id', 'https://quran.example.id']);
  });
});
