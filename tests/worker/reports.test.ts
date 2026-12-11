import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index';
import type { Env } from '../../src/worker/types';

const APP_KEY_FIXTURE = 'synthetic-report-relay-app-key-never-a-real-secret';
const APP_ID_FIXTURE = 'cgs-payment-hub';
const RELAY_URL = 'https://laporan.appwnr.workers.dev/api/v1/report';
const executionContext = { waitUntil: vi.fn() } as unknown as ExecutionContext;

function reportEnv(
  rateLimitChanges = 1,
  appKey: string | null = APP_KEY_FIXTURE,
  appId: string | null = APP_ID_FIXTURE,
) {
  const queries: Array<{ sql: string; bindings: unknown[] }> = [];
  const database = {
    prepare(sql: string) {
      let bindings: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) { bindings = values; return statement; },
        async run() {
          queries.push({ sql, bindings });
          return { success: true, meta: { changes: rateLimitChanges } };
        },
      };
      return statement;
    },
  } as unknown as D1Database;
  const env = {
    'bin-pay': database,
    LAPORAN_APIKEY: appKey || undefined,
    LAPORAN_APP_ID: appId || undefined,
    CHECKOUT_TOKEN_SECRET: 'report-rate-limit-test-secret-long-enough-for-hmac',
  } as unknown as Env;
  return { env, queries };
}

function reportRequest(body: Record<string, unknown>, headers: Record<string, string> = {}): Request {
  return new Request('https://pay.cgs.my.id/api/v1/public/reports', {
    method: 'POST',
    headers: {
      origin: 'https://pay.cgs.my.id',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
      'idempotency-key': 'cgs-report-test-key-0001',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const validReport = {
  type: 'bug',
  title: 'Tombol checkout tidak merespons',
  description: 'Setelah memilih metode, tombol checkout tidak membuka halaman berikutnya.',
  app_version: '0.1.0',
  platform: 'web',
};

describe('public bug report relay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('proxies validated reports server-side and never exposes the relay key to the browser', async () => {
    const { env, queries } = reportEnv();
    const relayFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(
      JSON.stringify({ submitted: true, issue_url: 'https://github.com/wnr-code/cgs-payment-hub/issues/123' }),
      { status: 201, headers: { 'content-type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', relayFetch);

    const response = await worker.fetch(reportRequest(validReport), env, executionContext);
    const responseText = await response.text();

    expect(response.status).toBe(202);
    expect(responseText).toContain('WNR Central Report Relay');
    expect(responseText).not.toContain(APP_KEY_FIXTURE);
    expect(relayFetch).toHaveBeenCalledOnce();
    const [input, init] = relayFetch.mock.calls[0]!;
    expect(String(input)).toBe(RELAY_URL);
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
    const headers = new Headers(init?.headers);
    expect(headers.get('x-app-id')).toBe(APP_ID_FIXTURE);
    expect(headers.get('x-app-key')).toBe(APP_KEY_FIXTURE);
    expect(headers.get('idempotency-key')).toBe('cgs-report-test-key-0001');
    const upstreamBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(upstreamBody).toEqual({ ...validReport, metadata: {} });
    expect(queries.some(({ sql }) => sql.includes('INSERT INTO public_report_rate_limits'))).toBe(true);
  });

  it('rejects cross-origin submissions before calling the relay', async () => {
    const { env } = reportEnv();
    const relayFetch = vi.fn();
    vi.stubGlobal('fetch', relayFetch);

    const response = await worker.fetch(reportRequest(validReport, { origin: 'https://untrusted.example' }), env, executionContext);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'report_origin_invalid' } });
    expect(relayFetch).not.toHaveBeenCalled();
  });

  it('rejects unsupported categories and attempts to choose a repository', async () => {
    const { env } = reportEnv();
    const relayFetch = vi.fn();
    vi.stubGlobal('fetch', relayFetch);

    const badCategory = await worker.fetch(reportRequest({ ...validReport, type: 'unknown' }), env, executionContext);
    const appOverride = await worker.fetch(reportRequest({ ...validReport, repository: 'someone/else' }), env, executionContext);

    expect(badCategory.status).toBe(400);
    expect(await badCategory.json()).toMatchObject({ error: { code: 'report_type_invalid' } });
    expect(appOverride.status).toBe(400);
    expect(await appOverride.json()).toMatchObject({ error: { code: 'report_fields_invalid' } });
    expect(relayFetch).not.toHaveBeenCalled();
  });

  it('fails closed when the Worker secret is missing', async () => {
    const { env, queries } = reportEnv(1, null);
    const relayFetch = vi.fn();
    vi.stubGlobal('fetch', relayFetch);

    const response = await worker.fetch(reportRequest(validReport), env, executionContext);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'report_relay_not_configured' } });
    expect(queries).toHaveLength(0);
    expect(relayFetch).not.toHaveBeenCalled();
  });

  it('fails closed when the registered relay app ID is not configured', async () => {
    const { env, queries } = reportEnv(1, APP_KEY_FIXTURE, null);
    const relayFetch = vi.fn();
    vi.stubGlobal('fetch', relayFetch);

    const response = await worker.fetch(reportRequest(validReport), env, executionContext);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'report_relay_not_configured' } });
    expect(queries).toHaveLength(0);
    expect(relayFetch).not.toHaveBeenCalled();
  });

  it('stops before the upstream when the per-IP rate limit is exhausted', async () => {
    const { env, queries } = reportEnv(0);
    const relayFetch = vi.fn();
    vi.stubGlobal('fetch', relayFetch);

    const response = await worker.fetch(reportRequest(validReport), env, executionContext);

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: { code: 'report_rate_limited' } });
    expect(queries).toHaveLength(1);
    expect(relayFetch).not.toHaveBeenCalled();
  });

  it('does not return upstream error bodies or secrets to the browser', async () => {
    const { env } = reportEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`upstream failure: ${APP_KEY_FIXTURE}`, { status: 500 })));

    const response = await worker.fetch(reportRequest(validReport), env, executionContext);
    const responseText = await response.text();

    expect(response.status).toBe(502);
    expect(responseText).toContain('report_relay_rejected');
    expect(responseText).not.toContain(APP_KEY_FIXTURE);
    expect(responseText).not.toContain('upstream failure');
  });
});
