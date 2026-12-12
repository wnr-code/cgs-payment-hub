import { HttpError } from './errors';
import { hasMidtransSnapClientKey } from './midtrans-snap';
import { jsonResponse } from './http';
import { createPaymentForApp, PUBLIC_SUPPORT_APPLICATION_ID, PUBLIC_SUPPORT_MAX_UNITS, PUBLIC_SUPPORT_PAYMENT_METHOD_ID } from './payments';
import { getPublicSupportPaymentCategory, getTrakteerMethodRequiredFields, getTrakteerUnitPrice, listTrakteerPaymentMethods } from './trakteer';
import type { AppAuth, Env } from './types';

export const SUPPORT_APPLICATION_ID = PUBLIC_SUPPORT_APPLICATION_ID;
export const SUPPORT_APPLICATION_SLUG = 'support-developers';
export const SUPPORT_CREATOR_USER_ID = 'q07y4nvqzmk03wkx';
const SUPPORT_CREATOR_HANDLE = '@lanteraku';
const MAX_PAYMENT_AMOUNT = 10_000_000;
const SUPPORT_CATEGORY_PRIORITY: Record<SupportPaymentMethod['category'], number> = {
  qris: 0,
  bank_transfer: 1,
  virtual_account: 2,
  e_wallet: 3,
};

interface SupportApplicationRow {
  id: string;
  name: string;
  status: string;
}

interface SupportProviderRow {
  creator_user_id: string | null;
}

interface SupportPaymentMethod {
  id: string;
  label: string;
  status: 'available';
  gateway: string | null;
  group_label: string;
  min_units: number;
  max_units: number;
  category: 'qris' | 'e_wallet' | 'virtual_account' | 'bank_transfer';
  checkout_mode: 'inline_qr' | 'redirect' | 'snap_popup';
  required_fields: ('phone' | 'cashtag')[];
}

interface SupportConfiguration {
  auth: AppAuth;
  creatorUserId: string;
  unitPrice: number;
  paymentMethods: SupportPaymentMethod[];
  defaultPaymentMethod: SupportPaymentMethod | null;
}

function supportUnitRange(
  method: { min_price: number | null; max_price: number | null },
  unitPrice: number,
): { min_units: number; max_units: number } | null {
  const methodMinimum = method.min_price ?? 1;
  const methodMaximum = Math.min(MAX_PAYMENT_AMOUNT, method.max_price ?? MAX_PAYMENT_AMOUNT);
  if (!Number.isSafeInteger(methodMinimum) || methodMinimum < 0 ||
      !Number.isSafeInteger(methodMaximum) || methodMaximum < methodMinimum) return null;

  const minUnits = Math.max(1, Math.ceil(methodMinimum / unitPrice));
  const maxUnits = Math.min(PUBLIC_SUPPORT_MAX_UNITS, Math.floor(methodMaximum / unitPrice));
  return minUnits <= maxUnits ? { min_units: minUnits, max_units: maxUnits } : null;
}

function canUseSupportMethod(method: SupportPaymentMethod): boolean {
  return method.status === 'available' && Number.isSafeInteger(method.min_units) &&
    Number.isSafeInteger(method.max_units) && method.min_units >= 1 && method.max_units >= method.min_units;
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

  const [upstreamMethods, unitPrice] = await Promise.all([
    listTrakteerPaymentMethods(requestId),
    getTrakteerUnitPrice(SUPPORT_CREATOR_USER_ID, requestId),
  ]);
  if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0 || unitPrice > MAX_PAYMENT_AMOUNT) {
    throw new HttpError(503, 'support_unit_price_unavailable', 'Harga unit dukungan Trakteer belum dapat digunakan untuk checkout.');
  }

  const snapPopupAvailable = hasMidtransSnapClientKey(env.MIDTRANS_SNAP_CLIENT_KEY, 'production');
  const paymentMethods = upstreamMethods
    .filter((method) => method.status === 'available')
    .flatMap((method): SupportPaymentMethod[] => {
      const category = getPublicSupportPaymentCategory(method);
      const range = supportUnitRange(method, unitPrice);
      if (!category || !range) return [];
      return [{
        id: method.id.trim().toLowerCase(),
        label: method.label,
        status: 'available',
        gateway: method.gateway,
        group_label: method.group_label,
        min_units: range.min_units,
        max_units: range.max_units,
        category,
        checkout_mode: category === 'qris'
          ? 'inline_qr'
          : method.gateway === 'midtrans' && snapPopupAvailable
            ? 'snap_popup'
            : 'redirect',
        required_fields: getTrakteerMethodRequiredFields(method.id, method.gateway),
      }];
    })
    .sort((left, right) => SUPPORT_CATEGORY_PRIORITY[left.category] - SUPPORT_CATEGORY_PRIORITY[right.category]);
  const defaultPaymentMethod = paymentMethods.find((method) => method.id === PUBLIC_SUPPORT_PAYMENT_METHOD_ID && canUseSupportMethod(method))
    ?? paymentMethods.find((method) => canUseSupportMethod(method) && method.category === 'qris')
    ?? paymentMethods.find((method) => canUseSupportMethod(method) && method.category === 'bank_transfer')
    ?? paymentMethods.find((method) => canUseSupportMethod(method) && method.category === 'virtual_account')
    ?? paymentMethods.find((method) => canUseSupportMethod(method) && method.category === 'e_wallet')
    ?? null;

  return {
    auth: { appId: app.id, appName: app.name, credentialId: '' },
    creatorUserId: SUPPORT_CREATOR_USER_ID,
    unitPrice,
    paymentMethods,
    defaultPaymentMethod,
  };
}

export async function getPublicSupportInfo(env: Env, requestId?: string): Promise<Response> {
  const support = await supportConfiguration(env, requestId);
  return jsonResponse({
    creator_handle: SUPPORT_CREATOR_HANDLE,
    unit_price: support.unitPrice,
    currency: 'IDR',
    default_payment_method: support.defaultPaymentMethod?.id ?? null,
    payment_methods: support.paymentMethods,
    payment_method: support.defaultPaymentMethod?.id ?? null,
    payment_method_label: support.defaultPaymentMethod?.label ?? null,
    min_units: support.defaultPaymentMethod?.min_units ?? null,
    max_units: support.defaultPaymentMethod?.max_units ?? null,
    checkout_mode: support.defaultPaymentMethod?.checkout_mode ?? null,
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
