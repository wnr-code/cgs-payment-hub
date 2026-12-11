import { HttpError } from './errors';
import { jsonResponse } from './http';
import { createPaymentForApp, PUBLIC_SUPPORT_APPLICATION_ID, PUBLIC_SUPPORT_PAYMENT_METHOD_ID } from './payments';
import { getSupportedTrakteerMethod, getTrakteerUnitPrice } from './trakteer';
import type { AppAuth, Env } from './types';

export const SUPPORT_APPLICATION_ID = PUBLIC_SUPPORT_APPLICATION_ID;
export const SUPPORT_APPLICATION_SLUG = 'support-developers';
export const SUPPORT_CREATOR_USER_ID = 'q07y4nvqzmk03wkx';
const SUPPORT_CREATOR_HANDLE = '@lanteraku';
const SUPPORT_MAX_UNITS = 20;
const MAX_PAYMENT_AMOUNT = 10_000_000;

interface SupportApplicationRow {
  id: string;
  name: string;
  status: string;
}

interface SupportProviderRow {
  creator_user_id: string | null;
}

interface SupportConfiguration {
  auth: AppAuth;
  creatorUserId: string;
  unitPrice: number;
  minUnits: number;
  maxUnits: number;
  paymentMethodLabel: string;
}

async function supportConfiguration(env: Env, requestId?: string): Promise<SupportConfiguration> {
  const app = await env['bin-pay'].prepare(
    `SELECT id, name, status FROM applications
     WHERE id = ? AND slug = ? LIMIT 1`,
  ).bind(SUPPORT_APPLICATION_ID, SUPPORT_APPLICATION_SLUG).first<SupportApplicationRow>();
  if (!app || app.status !== 'ACTIVE') {
    throw new HttpError(503, 'support_checkout_not_configured', 'Checkout Support Developers belum diaktifkan di D1.');
  }

  const provider = await env['bin-pay'].prepare(
    `SELECT creator_user_id FROM provider_accounts
     WHERE provider = 'trakteer' AND account_key = 'primary' AND is_active = 1 LIMIT 1`,
  ).first<SupportProviderRow>();
  if (provider?.creator_user_id !== SUPPORT_CREATOR_USER_ID) {
    throw new HttpError(503, 'support_creator_not_configured', 'Connector Trakteer utama belum cocok dengan profil @lanteraku.');
  }

  const [method, unitPrice] = await Promise.all([
    getSupportedTrakteerMethod(PUBLIC_SUPPORT_PAYMENT_METHOD_ID, requestId),
    getTrakteerUnitPrice(SUPPORT_CREATOR_USER_ID, requestId),
  ]);
  if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0 || unitPrice > MAX_PAYMENT_AMOUNT) {
    throw new HttpError(503, 'support_unit_price_unavailable', 'Harga unit dukungan Trakteer belum dapat digunakan untuk checkout.');
  }

  const methodMinimum = method.min_price ?? 1;
  const methodMaximum = Math.min(MAX_PAYMENT_AMOUNT, method.max_price ?? MAX_PAYMENT_AMOUNT);
  if (!Number.isSafeInteger(methodMinimum) || methodMinimum < 0 ||
      !Number.isSafeInteger(methodMaximum) || methodMaximum < methodMinimum) {
    throw new HttpError(503, 'support_qris_limits_invalid', 'Batas nominal QRIS Trakteer belum dapat digunakan untuk checkout.');
  }

  const minUnits = Math.max(1, Math.ceil(methodMinimum / unitPrice));
  const maxUnits = Math.min(SUPPORT_MAX_UNITS, Math.floor(methodMaximum / unitPrice));
  if (minUnits > maxUnits) {
    throw new HttpError(503, 'support_qris_amount_unavailable', 'Harga unit kreator tidak cocok dengan batas nominal QRIS Trakteer.');
  }

  return {
    auth: { appId: app.id, appName: app.name, credentialId: '' },
    creatorUserId: SUPPORT_CREATOR_USER_ID,
    unitPrice,
    minUnits,
    maxUnits,
    paymentMethodLabel: method.label,
  };
}

export async function getPublicSupportInfo(env: Env, requestId?: string): Promise<Response> {
  const support = await supportConfiguration(env, requestId);
  return jsonResponse({
    creator_handle: SUPPORT_CREATOR_HANDLE,
    unit_price: support.unitPrice,
    currency: 'IDR',
    payment_method: PUBLIC_SUPPORT_PAYMENT_METHOD_ID,
    payment_method_label: support.paymentMethodLabel,
    min_units: support.minUnits,
    max_units: support.maxUnits,
    checkout_mode: 'inline_qris',
  });
}

function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return false;
  const fetchSite = request.headers.get('sec-fetch-site');
  return !fetchSite || fetchSite === 'same-origin' || fetchSite === 'none';
}

export async function createPublicSupportPayment(request: Request, env: Env, requestId?: string): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    throw new HttpError(403, 'support_origin_invalid', 'Permintaan dukungan harus berasal dari halaman CGS Pay.');
  }
  const support = await supportConfiguration(env, requestId);
  return createPaymentForApp(request, env, support.auth, requestId, {
    publicSupport: true,
    expectedCreatorUserId: support.creatorUserId,
  });
}
