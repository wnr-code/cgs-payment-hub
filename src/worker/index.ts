import { authenticateAdmin, getAdminSession, issueAdminSession, revokeAdminSession } from './auth';
import { createApplication, configureTrakteerConnector, deleteApplication, getAdminOverview, getAdminSettings, getTrakteerConnector, issueSandboxCredentials, listAdminPayments, listApplications, listAuditLogs, listPaymentEvents, listWebhookDeliveries, updateApplication, updateSandboxApplication } from './admin';
import { HttpError } from './errors';
import { getAssetLinks } from './assetlinks';
import { serveApplicationIcon } from './application-icon';
import { listPublicApplications } from './public-applications';
import { errorResponse, jsonResponse, requestId as getRequestId, withSecurityHeaders } from './http';
import { cancelPayment, createPayment, getCheckoutInfo, getOrderStatus, getPayment, listAppPayments } from './payments';
import { simulateSandboxPayment } from './sandbox';
import { createPublicSupportPayment, getPublicSupportInfo } from './support';
import { cleanupExpiredPublicReportRateLimits, submitPublicReport } from './reports';
import { cleanupExpiredIdempotencyRecords, cleanupExpiredPublicSupportRateLimits, expirePendingPayments, processPendingDeliveries } from './outbox';
import { handleTrakteerWebhook, replayWebhookDelivery } from './webhooks';
import { listTrakteerPaymentMethods } from './trakteer';
import { verifyApplicationWebhook } from './webhook-verification';
import {
  confirmApplicationApiKeyRotation,
  confirmApplicationWebhookSecretRotation,
  rotateApplicationApiKey,
  rotateApplicationWebhookSecret,
} from './credential-rotation';
import type { Env } from './types';

async function serveAsset(request: Request, env: Env, pathname?: string): Promise<Response> {
  if (!env.ASSETS) throw new HttpError(503, 'assets_not_configured', 'Static asset binding ASSETS belum dikonfigurasi.');
  const assetUrl = new URL(pathname ?? new URL(request.url).pathname, request.url);
  const assetRequest = new Request(assetUrl, request);
  return withSecurityHeaders(await env.ASSETS.fetch(assetRequest), assetUrl.pathname);
}

function decodePathSegment(value: string): string {
  try { return decodeURIComponent(value); } catch { throw new HttpError(400, 'invalid_path', 'Path tidak valid.'); }
}

const REQUEST_MAINTENANCE_COOLDOWN_MS = 60_000;
let lastRequestMaintenanceAt = 0;

function isEligibleForRequestMaintenance(request: Request, response: Response): boolean {
  if (!response.ok) return false;
  if (['authorization', 'x-admin-key', 'x-cgs-admin-session', 'x-webhook-token', 'x-trakteer-signature'].some((name) => request.headers.has(name))) {
    return true;
  }
  const path = new URL(request.url).pathname;
  return path.startsWith('/checkout/') || path.startsWith('/api/v1/checkout/');
}

function scheduleRequestMaintenance(env: Env, executionContext: ExecutionContext): void {
  const now = Date.now();
  if (now - lastRequestMaintenanceAt < REQUEST_MAINTENANCE_COOLDOWN_MS) return;
  lastRequestMaintenanceAt = now;
  executionContext.waitUntil((async () => {
    try {
      await expirePendingPayments(env);
      await processPendingDeliveries(env, 20);
      await cleanupExpiredIdempotencyRecords(env);
      await cleanupExpiredPublicSupportRateLimits(env);
      await cleanupExpiredPublicReportRateLimits(env);
    } catch {
      lastRequestMaintenanceAt = 0;
      console.error('CGS Payment Hub request-driven maintenance failed');
    }
  })());
}

async function route(request: Request, env: Env, executionContext: ExecutionContext, reqId: string): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '') || '/';
  const method = request.method.toUpperCase();

  if (path === '/healthz' || path === '/api/v1/health') {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    try {
      await env['bin-pay'].prepare('SELECT 1 AS ok').first();
      return jsonResponse({ status: 'ok', service: 'cgs-payment-hub', d1_binding: 'bin-pay', request_id: reqId });
    } catch {
      throw new HttpError(503, 'database_unavailable', 'D1 belum siap. Jalankan migrasi terlebih dahulu.');
    }
  }

  if (path === '/.well-known/assetlinks.json') return getAssetLinks(request, env);
  if (path === '/developers' || path === '/support' || path === '/support-developers') {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    return serveAsset(request, env, '/support-developers.html');
  }
  if (path === '/report' || path === '/bug-report' || path === '/laporan') {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    return serveAsset(request, env, '/report.html');
  }
  if (path === '/api/v1/admin/session' && method === 'DELETE') return revokeAdminSession(request);

  if (!env['bin-pay'] && (path.startsWith('/api/') || path.startsWith('/checkout/'))) {
    throw new HttpError(503, 'preview_database_unavailable', 'D1 sengaja tidak diikat ke Worker Preview agar data produksi tetap terisolasi.');
  }

  if (path === '/api/v1/admin/session') {
    if (method === 'GET') return getAdminSession(request, env);
    if (method === 'POST') return issueAdminSession(request, env);
    throw new HttpError(405, 'method_not_allowed', 'Gunakan GET atau POST.');
  }

  if (path === '/api/v1/payment-methods') {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    const includeUnavailable = new URL(request.url).searchParams.get('include_unavailable') === 'true';
    return jsonResponse({ data: await listTrakteerPaymentMethods(reqId, includeUnavailable) });
  }
  if (path === '/api/v1/public/support/info') {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    return getPublicSupportInfo(env, reqId);
  }
  if (path === '/api/v1/public/support/payments') {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return createPublicSupportPayment(request, env, reqId);
  }
  if (path === '/api/v1/public/reports') {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return submitPublicReport(request, env, reqId);
  }

  if (path === '/api/v1/credentials/confirm-rotation') {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return confirmApplicationApiKeyRotation(request, env, reqId);
  }

  if (path === '/api/v1/payments/create' || path === '/api/v1/intents') {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return createPayment(request, env, reqId);
  }
  if (path === '/api/v1/payments') {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    return listAppPayments(request, env);
  }

  const paymentCancelMatch = path.match(/^\/api\/v1\/payments\/([^/]+)\/cancel$/);
  if (paymentCancelMatch) {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return cancelPayment(request, env, decodePathSegment(paymentCancelMatch[1]), reqId);
  }

  const paymentMatch = path.match(/^\/api\/v1\/payments\/([^/]+)$/);
  if (paymentMatch) {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    return getPayment(request, env, decodePathSegment(paymentMatch[1]));
  }
  const orderMatch = path.match(/^\/api\/v1\/orders\/([^/]+)\/status$/);
  if (orderMatch) {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    return getOrderStatus(request, env, decodePathSegment(orderMatch[1]));
  }

  if (path === '/api/v1/public/applications') {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    return listPublicApplications(env);
  }

  const applicationIconMatch = path.match(/^\/api\/v1\/public\/applications\/([^/]+)\/icon$/);
  if (applicationIconMatch) {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    return serveApplicationIcon(request, env, decodePathSegment(applicationIconMatch[1]));
  }

  const sandboxSimulationMatch = path.match(/^\/api\/v1\/sandbox\/checkout\/([^/]+)\/simulate$/);
  if (sandboxSimulationMatch) {
    return simulateSandboxPayment(request, env, decodePathSegment(sandboxSimulationMatch[1]), executionContext);
  }

  const checkoutApiMatch = path.match(/^\/api\/v1\/checkout\/([^/]+)$/);
  if (checkoutApiMatch) {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    const info = await getCheckoutInfo(env, decodePathSegment(checkoutApiMatch[1]));
    return jsonResponse(info);
  }
  const checkoutPageMatch = path.match(/^\/checkout\/([^/]+)$/);
  if (checkoutPageMatch) {
    if (method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Gunakan GET.');
    await getCheckoutInfo(env, decodePathSegment(checkoutPageMatch[1]));
    return serveAsset(request, env, '/checkout.html');
  }

  if (path === '/api/v1/webhooks/trakteer' || path === '/api/v1/trakteer/webhook-ingress') {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return handleTrakteerWebhook(request, env, executionContext, reqId);
  }
  if (path === '/api/v1/webhooks/replay') {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    const actor = await authenticateAdmin(request, env);
    return replayWebhookDelivery(request, env, reqId, actor);
  }

  if (path === '/api/v1/admin/overview' && method === 'GET') return getAdminOverview(request, env);
  if (path === '/api/v1/admin/settings' && method === 'GET') return getAdminSettings(request, env);
  if (path === '/api/v1/admin/applications') {
    if (method === 'GET') return listApplications(request, env);
    if (method === 'POST') return createApplication(request, env, reqId);
    throw new HttpError(405, 'method_not_allowed', 'Gunakan GET atau POST.');
  }
  if (path === '/api/v1/admin/payments' && method === 'GET') return listAdminPayments(request, env);
  const applicationApiKeyRotationMatch = path.match(/^\/api\/v1\/admin\/applications\/([^/]+)\/api-key-rotation$/);
  if (applicationApiKeyRotationMatch) {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return rotateApplicationApiKey(request, env, decodePathSegment(applicationApiKeyRotationMatch[1]), reqId);
  }
  const applicationWebhookSecretRotationConfirmMatch = path.match(/^\/api\/v1\/admin\/applications\/([^/]+)\/webhook-secret-rotation\/confirm$/);
  if (applicationWebhookSecretRotationConfirmMatch) {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return confirmApplicationWebhookSecretRotation(request, env, decodePathSegment(applicationWebhookSecretRotationConfirmMatch[1]), reqId);
  }
  const applicationWebhookSecretRotationMatch = path.match(/^\/api\/v1\/admin\/applications\/([^/]+)\/webhook-secret-rotation$/);
  if (applicationWebhookSecretRotationMatch) {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return rotateApplicationWebhookSecret(request, env, decodePathSegment(applicationWebhookSecretRotationMatch[1]), reqId);
  }
  const applicationVerificationMatch = path.match(/^\/api\/v1\/admin\/applications\/([^/]+)\/webhook-verification$/);
  if (applicationVerificationMatch) {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Gunakan POST.');
    return verifyApplicationWebhook(request, env, decodePathSegment(applicationVerificationMatch[1]), reqId);
  }
  const applicationSandboxMatch = path.match(/^\/api\/v1\/admin\/applications\/([^/]+)\/sandbox$/);
  if (applicationSandboxMatch) {
    const appId = decodePathSegment(applicationSandboxMatch[1]);
    if (method === 'POST') return issueSandboxCredentials(request, env, appId, reqId);
    if (method === 'PUT') return updateSandboxApplication(request, env, appId, reqId);
    throw new HttpError(405, 'method_not_allowed', 'Gunakan POST atau PUT.');
  }
  const applicationMatch = path.match(/^\/api\/v1\/admin\/applications\/([^/]+)$/);
  if (applicationMatch) {
    const appId = decodePathSegment(applicationMatch[1]);
    if (method === 'PUT') return updateApplication(request, env, appId, reqId);
    if (method === 'DELETE') return deleteApplication(request, env, appId, reqId);
    throw new HttpError(405, 'method_not_allowed', 'Gunakan PUT atau DELETE.');
  }
  if (path === '/api/v1/admin/providers/trakteer') {
    if (method === 'GET') return getTrakteerConnector(request, env);
    if (method === 'PUT') return configureTrakteerConnector(request, env, reqId);
    throw new HttpError(405, 'method_not_allowed', 'Gunakan GET atau PUT.');
  }
  if (path === '/api/v1/admin/webhook-deliveries' && method === 'GET') return listWebhookDeliveries(request, env);
  if (path === '/api/v1/admin/audit-logs' && method === 'GET') return listAuditLogs(request, env);
  if (path === '/api/v1/admin/payment-events' && method === 'GET') return listPaymentEvents(request, env);

  if (path === '/' || path === '/index.html') return serveAsset(request, env, '/cgs_payment_hub.html');
  return serveAsset(request, env);
}

const worker = {
  async fetch(request: Request, env: Env, executionContext: ExecutionContext): Promise<Response> {
    const reqId = getRequestId(request);
    try {
      const response = await route(request, env, executionContext, reqId);
      if (isEligibleForRequestMaintenance(request, response)) scheduleRequestMaintenance(env, executionContext);
      return response;
    } catch (error) {
      if (!(error instanceof HttpError)) {
        console.error('CGS Payment Hub request failed', JSON.stringify({
          request_id: reqId,
          method: request.method,
          path: new URL(request.url).pathname,
          error_type: error instanceof Error ? error.name : typeof error,
        }));
      }
      return errorResponse(error, reqId);
    }
  },
  async scheduled(_controller: ScheduledController, env: Env, executionContext: ExecutionContext): Promise<void> {
    executionContext.waitUntil((async () => {
      await expirePendingPayments(env);
      await processPendingDeliveries(env, 20);
      await cleanupExpiredIdempotencyRecords(env);
      await cleanupExpiredPublicSupportRateLimits(env);
      await cleanupExpiredPublicReportRateLimits(env);
    })());
  },
};

export default worker;
