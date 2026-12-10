import {
  TrakteerBlockedError,
  TrakteerHttpError,
  TrakteerPayment,
  TrakteerUser,
  type CreatePaymentConfig,
  type FetchLike,
  type PaymentMethod,
} from '@fomnn/trakteer';
import { HttpError } from './errors';

const PAYMENT_METHODS = new Set(['xendit', 'midtrans']);
const TRUSTED_HOSTS = new Set(['trakteer.id', 'api.trakteer.id', 'app.midtrans.com']);
const MAX_PAYMENT_AMOUNT = 10_000_000;

function allowedHost(hostname: string): boolean {
  return TRUSTED_HOSTS.has(hostname) || hostname.endsWith('.trakteer.id');
}

function requestUrl(input: RequestInfo | URL): URL {
  try {
    const raw = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    return new URL(raw);
  } catch {
    throw new Error('The Trakteer SDK attempted to request an invalid URL.');
  }
}

// The SDK reads the checkout page to extract QRIS data. Restrict every SDK fetch
// so an unexpected upstream checkout URL cannot turn that scrape into SSRF.
const guardedFetch: FetchLike = async (input, init) => {
  const url = requestUrl(input);
  if (url.protocol !== 'https:' || !allowedHost(url.hostname) || url.username || url.password) {
    throw new Error('The Trakteer SDK attempted to contact an untrusted host.');
  }
  return fetch(input, { ...init, redirect: 'error' });
};

export interface PublicTrakteerPaymentMethod {
  id: string;
  label: string;
  description: string;
  group_label: string;
  gateway: string | null;
  min_price: number | null;
  max_price: number | null;
  fee: number | null;
  fee_percent: number | null;
}

export interface TrakteerUnitPlan {
  units: number;
  amount: number;
  requested_amount: number;
  unit_price: number;
}

export interface CreateTrakteerSessionInput {
  creatorUserId: string;
  paymentMethod: string;
  referenceCode: string;
  phone: string | null;
  cashtag: string | null;
  requestedAmount: number;
  plan: TrakteerUnitPlan;
  method: PaymentMethod;
}

export interface TrakteerPaymentInstructions {
  provider: 'trakteer';
  payment_method: string;
  payment_method_label: string;
  units: number;
  unit_price: number;
  requested_amount: number;
  amount: number;
  total_price: number | null;
  /** Only a non-Trakteer hosted gateway URL may be shown as an external option. */
  checkout_url: string | null;
  qr_string: string | null;
}

type TrakteerOperation =
  | 'list_payment_methods'
  | 'resolve_payment_method'
  | 'read_creator_unit'
  | 'create_payment_session';

const OPERATION_LABELS: Record<TrakteerOperation, string> = {
  list_payment_methods: 'mengambil daftar metode pembayaran dari Trakteer',
  resolve_payment_method: 'memeriksa ketersediaan metode pembayaran melalui Trakteer',
  read_creator_unit: 'membaca profil kreator dan harga unit dari Trakteer',
  create_payment_session: 'meminta Trakteer membuat sesi pembayaran',
};

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (/timed out after \d+ ms/i.test(error.message) || error.name === 'TimeoutError') return true;
  const cause = error.cause;
  return cause instanceof Error && cause.name === 'TimeoutError';
}

function isInvalidResponseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /unexpected non-json response|(?:invalid|unexpected) .* response/i.test(error.message);
}

function logTrakteerFailure(error: unknown, operation: TrakteerOperation, requestId?: string): void {
  if (!requestId) return;
  const cause = error instanceof Error ? error.cause : undefined;
  const diagnostic: Record<string, string | number> = {
    request_id: requestId,
    operation,
    error_name: error instanceof Error ? error.name : typeof error,
  };
  if (error instanceof TrakteerHttpError) diagnostic.upstream_status = error.status;
  if (error instanceof TrakteerBlockedError && error.rayId) diagnostic.upstream_ray_id = error.rayId;
  if (cause instanceof Error) diagnostic.cause_name = cause.name;
  // Never log the upstream body or error message; they may contain sensitive data.
  console.error('CGS Trakteer upstream request failed', diagnostic);
}

function toHttpError(error: unknown, operation: TrakteerOperation, requestId?: string): HttpError {
  if (error instanceof HttpError) return error;
  logTrakteerFailure(error, operation, requestId);

  const action = OPERATION_LABELS[operation];
  const support = 'Jika masalah berlanjut, hubungi administrator CGS dan sertakan request_id dari respons ini.';
  if (error instanceof TrakteerBlockedError) {
    const ray = error.rayId ? ` Ray ID Trakteer: ${error.rayId}.` : '';
    return new HttpError(
      503,
      'trakteer_blocked',
      `CGS gagal ${action}: Cloudflare memblokir permintaan dari CGS ke Trakteer.${ray} Coba lagi nanti. ${support}`,
    );
  }
  if (error instanceof TrakteerHttpError) {
    return new HttpError(
      502,
      'trakteer_upstream_error',
      `CGS gagal ${action}: Trakteer membalas HTTP ${error.status}. Coba lagi nanti. ${support}`,
    );
  }
  if (isTimeoutError(error)) {
    return new HttpError(
      504,
      'trakteer_timeout',
      `Waktu tunggu habis saat CGS ${action}. Koneksi ke Trakteer belum merespons. Coba lagi nanti. ${support}`,
    );
  }
  if (isInvalidResponseError(error)) {
    return new HttpError(
      502,
      'trakteer_invalid_response',
      `CGS menerima respons Trakteer yang tidak sesuai format saat ${action}. Integrasi CGS–Trakteer perlu diperiksa. ${support}`,
    );
  }
  return new HttpError(
    502,
    'trakteer_unavailable',
    `CGS gagal ${action}: koneksi ke Trakteer gagal atau responsnya tidak dapat dibaca. Ini terjadi pada jalur CGS → Trakteer, bukan pada aplikasi pemanggil. Coba lagi nanti. ${support}`,
  );
}

function isSupportedMethod(method: PaymentMethod): boolean {
  return method.status === 'available' && !method.login_required && Boolean(method.gateway && PAYMENT_METHODS.has(method.gateway));
}

async function paymentMethods(
  operation: TrakteerOperation,
  requestId?: string,
): Promise<Record<string, PaymentMethod>> {
  try {
    return await TrakteerPayment.getPaymentMethods({ fetch: guardedFetch });
  } catch (error) {
    throw toHttpError(error, operation, requestId);
  }
}

export async function listTrakteerPaymentMethods(requestId?: string): Promise<PublicTrakteerPaymentMethod[]> {
  const methods = await paymentMethods('list_payment_methods', requestId);
  return Object.entries(methods)
    .filter(([, method]) => isSupportedMethod(method))
    .map(([id, method]) => ({
      id,
      label: method.label,
      description: method.description,
      group_label: method.group_label,
      gateway: method.gateway,
      min_price: method.min_price,
      max_price: method.max_price,
      fee: method.fee ?? null,
      fee_percent: method.fee_percent ?? null,
    }));
}

export async function getSupportedTrakteerMethod(methodId: string, requestId?: string): Promise<PaymentMethod> {
  const methods = await paymentMethods('resolve_payment_method', requestId);
  const method = methods[methodId];
  if (!method || !isSupportedMethod(method)) {
    throw new HttpError(400, 'unsupported_payment_method', 'Metode pembayaran tidak tersedia melalui Trakteer.');
  }
  return method;
}

export function validateTrakteerMethodFields(methodId: string, phone: string | null, cashtag: string | null): void {
  if ((methodId === 'ovo' || methodId === 'linkaja') && !/^08\d{6,13}$/.test(phone || '')) {
    throw new HttpError(400, 'payment_phone_required', `Metode ${methodId} memerlukan nomor telepon berawalan 08.`);
  }
  if (methodId === 'jenius' && !cashtag) {
    throw new HttpError(400, 'payment_cashtag_required', 'Metode Jenius memerlukan cashtag.');
  }
}

export function validateTrakteerMethodAmount(method: PaymentMethod, amount: number): void {
  if (method.min_price !== null && amount < method.min_price) {
    throw new HttpError(400, 'amount_below_method_minimum', `Nominal minimal untuk metode ${method.label} adalah Rp ${method.min_price.toLocaleString('id-ID')}.`);
  }
  if (method.max_price !== null && amount > method.max_price) {
    throw new HttpError(400, 'amount_above_method_maximum', `Nominal maksimal untuk metode ${method.label} adalah Rp ${method.max_price.toLocaleString('id-ID')}.`);
  }
}

export async function getTrakteerUnitPrice(creatorUserId: string, requestId?: string): Promise<number> {
  let creator;
  try {
    creator = await TrakteerUser.getUserDetails(creatorUserId, { fetch: guardedFetch });
  } catch (error) {
    throw toHttpError(error, 'read_creator_unit', requestId);
  }
  const price = Number(creator.active_unit?.data?.price);
  if (!Number.isSafeInteger(price) || price <= 0) {
    throw new HttpError(503, 'trakteer_unit_price_invalid', 'Harga unit Trakteer tidak terbaca sebagai bilangan rupiah bulat.');
  }
  return price;
}

export function planTrakteerUnits(requestedAmount: number, unitPrice: number, rounding: 'up' | null): TrakteerUnitPlan {
  if (!Number.isSafeInteger(requestedAmount) || requestedAmount <= 0 || requestedAmount > MAX_PAYMENT_AMOUNT) {
    throw new HttpError(400, 'invalid_amount', `amount harus bilangan bulat antara 1 dan ${MAX_PAYMENT_AMOUNT}.`);
  }
  if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) {
    throw new HttpError(503, 'trakteer_unit_price_invalid', 'Harga unit Trakteer tidak valid.');
  }

  // Trakteer charges whole creator-defined units. The live creator unit price
  // is therefore both the minimum and the rounding step (it may be Rp1,000,
  // Rp2,500, Rp10,000, Rp45,000, or another value set by that creator).
  const units = Math.max(1, Math.ceil(requestedAmount / unitPrice));
  const amount = units * unitPrice;
  if (!Number.isSafeInteger(units) || !Number.isSafeInteger(amount) || amount > MAX_PAYMENT_AMOUNT) {
    throw new HttpError(400, 'amount_over_limit', 'Nominal pembayaran melewati batas maksimum Trakteer.');
  }
  if (amount !== requestedAmount && rounding !== 'up') {
    throw new HttpError(
      400,
      'amount_requires_rounding',
      `Minimum adalah satu unit kreator (Rp ${unitPrice.toLocaleString('id-ID')}); nominal harus kelipatan harga unit Trakteer. Kirim rounding:"up" untuk membulatkan ke atas.`,
    );
  }
  return { units, amount, requested_amount: requestedAmount, unit_price: unitPrice };
}

export function validateTrakteerCheckoutUrl(value: URL | string): string {
  let url: URL;
  try {
    url = value instanceof URL ? value : new URL(value);
  } catch {
    throw new HttpError(502, 'trakteer_checkout_url_invalid', 'Trakteer mengembalikan URL checkout yang tidak valid.');
  }
  if (url.protocol !== 'https:' || !allowedHost(url.hostname) || url.username || url.password) {
    throw new HttpError(502, 'trakteer_checkout_url_rejected', 'Trakteer mengembalikan host checkout yang tidak diizinkan.');
  }
  return url.toString();
}

export async function createTrakteerSession(
  input: CreateTrakteerSessionInput,
  requestId?: string,
): Promise<TrakteerPaymentInstructions> {
  const config: CreatePaymentConfig = {
    display_name: 'CGS Payment',
    is_anonym: true,
    is_private: true,
    is_showing_email: false,
    support_message: `[${input.referenceCode}]`,
  };
  if (input.paymentMethod === 'ovo' && input.phone) config.ovo_phone = input.phone as `08${string}`;
  if (input.paymentMethod === 'linkaja' && input.phone) config.linkaja_phone = input.phone as `08${string}`;
  if (input.paymentMethod === 'jenius' && input.cashtag) config.cashtag = input.cashtag;

  try {
    const { url, qrString } = await TrakteerPayment.createPayment(
      input.creatorUserId,
      input.paymentMethod,
      input.plan.units,
      config,
      { fetch: guardedFetch },
    );
    // Validate upstream origin before accepting the SDK's inline QR payload.
    // The hosted checkout URL is deliberately never returned to the browser.
    validateTrakteerCheckoutUrl(url);
    let totalPrice: number | null = null;
    try {
      const total = await TrakteerPayment.getTotalAmount(
        input.paymentMethod,
        input.plan.amount,
        true,
        { fetch: guardedFetch },
      );
      if (Number.isSafeInteger(total.total_price) && total.total_price >= input.plan.amount) {
        totalPrice = total.total_price;
      }
    } catch {
      // The total preview is informational. A failure must not invalidate a
      // checkout session the upstream has already created.
    }

    return {
      provider: 'trakteer',
      payment_method: input.paymentMethod,
      payment_method_label: input.method.label,
      units: input.plan.units,
      unit_price: input.plan.unit_price,
      requested_amount: input.requestedAmount,
      amount: input.plan.amount,
      total_price: totalPrice,
      checkout_url: null,
      qr_string: typeof qrString === 'string' && qrString.length <= 2000 && /^[\x20-\x7E]+$/.test(qrString) ? qrString : null,
    };
  } catch (error) {
    throw toHttpError(error, 'create_payment_session', requestId);
  }
}
