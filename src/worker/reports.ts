import { hmacHex } from './crypto';
import { HttpError } from './errors';
import { jsonResponse, readJson } from './http';
import { asRecord, optionalString, requiredString } from './validation';
import type { Env } from './types';

const REPORT_RELAY_URL = 'https://laporan.appwnr.workers.dev/api/v1/report';
const REPORT_RATE_WINDOW_MS = 15 * 60 * 1000;
const REPORT_RATE_LIMIT = 5;
const REPORT_TYPES = new Set([
  'bug',
  'error',
  'crash',
  'feature_request',
  'security',
  'performance',
  'other',
]);
const REPORT_PLATFORMS = new Set(['web', 'android', 'ios', 'windows', 'macos', 'linux', 'other']);

interface ReportSubmission {
  type: string;
  title: string;
  description: string;
  app_version: string | null;
  platform: string | null;
}

function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return false;
  const fetchSite = request.headers.get('sec-fetch-site');
  return !fetchSite || fetchSite === 'same-origin' || fetchSite === 'none';
}

function parseReport(value: unknown): ReportSubmission {
  const body = asRecord(value);
  const allowedFields = new Set(['type', 'title', 'description', 'app_version', 'platform']);
  if (Object.keys(body).some((field) => !allowedFields.has(field))) {
    throw new HttpError(400, 'report_fields_invalid', 'Laporan berisi kolom yang tidak didukung.');
  }

  if (typeof body.type !== 'string' || !REPORT_TYPES.has(body.type)) {
    throw new HttpError(400, 'report_type_invalid', 'Pilih kategori laporan yang tersedia.');
  }
  const title = requiredString(body.title, 'title', 180);
  const description = requiredString(body.description, 'description', 6000);
  const appVersion = optionalString(body.app_version, 'app_version', 80);
  const platform = optionalString(body.platform, 'platform', 24);
  if (platform && !REPORT_PLATFORMS.has(platform)) {
    throw new HttpError(400, 'report_platform_invalid', 'Platform laporan tidak didukung.');
  }
  return { type: body.type, title, description, app_version: appVersion, platform };
}

function relayConfiguration(env: Env): { appId: string; appKey: string } {
  const appId = env.LAPORAN_APP_ID?.trim() || '';
  const appKey = env.LAPORAN_APIKEY?.trim() || '';
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(appId) || !appKey) {
    throw new HttpError(503, 'report_relay_not_configured', 'Layanan laporan belum dikonfigurasi.');
  }
  return { appId, appKey };
}

async function enforceReportRateLimit(request: Request, env: Env, appKey: string): Promise<void> {
  const rawIp = request.headers.get('cf-connecting-ip')?.trim() || 'unknown';
  const rateSecret = env.CHECKOUT_TOKEN_SECRET?.trim() || appKey;
  const ipHash = await hmacHex(rateSecret, `public-report-rate-limit:${rawIp}`, 1);
  const windowStart = new Date(
    Math.floor(Date.now() / REPORT_RATE_WINDOW_MS) * REPORT_RATE_WINDOW_MS,
  ).toISOString();
  let result: D1Result;
  try {
    result = await env['bin-pay'].prepare(
      `INSERT INTO public_report_rate_limits (ip_hash, window_start, hit_count, updated_at)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(ip_hash, window_start) DO UPDATE SET
         hit_count = public_report_rate_limits.hit_count + 1,
         updated_at = excluded.updated_at
       WHERE public_report_rate_limits.hit_count < ?`,
    ).bind(ipHash, windowStart, new Date().toISOString(), REPORT_RATE_LIMIT).run();
  } catch {
    throw new HttpError(503, 'report_rate_limit_unavailable', 'Layanan laporan belum siap. Coba lagi nanti.');
  }
  if ((result.meta?.changes ?? 0) !== 1) {
    throw new HttpError(429, 'report_rate_limited', 'Batas pengiriman laporan tercapai. Coba lagi beberapa menit.');
  }
}

export async function submitPublicReport(request: Request, env: Env, requestId: string): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    throw new HttpError(403, 'report_origin_invalid', 'Laporan harus dikirim melalui halaman Zevo Pay.');
  }

  const idempotencyKey = request.headers.get('idempotency-key')?.trim() || '';
  if (!/^[\x21-\x7e]{8,128}$/.test(idempotencyKey)) {
    throw new HttpError(400, 'idempotency_key_required', 'Idempotency-Key wajib diisi (8–128 karakter ASCII tanpa spasi).');
  }
  const { value } = await readJson(request, 32_768);
  const report = parseReport(value);
  const { appId, appKey } = relayConfiguration(env);

  await enforceReportRateLimit(request, env, appKey);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  let relayResponse: Response;
  try {
    relayResponse = await fetch(REPORT_RELAY_URL, {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        'x-app-id': appId,
        'x-app-key': appKey,
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify({
        type: report.type,
        title: report.title,
        description: report.description,
        ...(report.app_version ? { app_version: report.app_version } : {}),
        ...(report.platform ? { platform: report.platform } : {}),
        metadata: {},
      }),
    });
  } catch {
    console.warn('WNR report relay request failed', { request_id: requestId });
    throw new HttpError(502, 'report_relay_unavailable', 'Laporan belum dapat dikirim. Coba lagi nanti.');
  } finally {
    clearTimeout(timeout);
  }

  if (!relayResponse.ok) {
    console.warn('WNR report relay rejected a submission', {
      request_id: requestId,
      status: relayResponse.status,
    });
    if (relayResponse.status === 429) {
      throw new HttpError(429, 'report_relay_rate_limited', 'Relay laporan sedang membatasi pengiriman. Coba lagi nanti.');
    }
    throw new HttpError(502, 'report_relay_rejected', 'Laporan belum dapat diterima oleh relay. Coba lagi nanti.');
  }

  return jsonResponse({
    submitted: true,
    message: 'Laporan berhasil diteruskan ke WNR Central Report Relay.',
  }, 202);
}

export async function cleanupExpiredPublicReportRateLimits(env: Env): Promise<void> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  await env['bin-pay'].prepare(
    'DELETE FROM public_report_rate_limits WHERE window_start < ?',
  ).bind(cutoff).run();
}
