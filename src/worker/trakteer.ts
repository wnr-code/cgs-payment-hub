import {
  TrakteerBlockedError,
  TrakteerHttpError,
  createTrakteerPayment,
  getTrakteerCreatorDetails,
  getTrakteerPaymentMethods,
  getTrakteerPaymentTotal,
  type TrakteerCreatePaymentConfig,
  type TrakteerFetch,
  type TrakteerPaymentMethod,
} from './trakteer-client';
import { HttpError } from './errors';
import { getQrisAmount } from './qris';

const PAYMENT_METHODS = new Set(['xendit', 'midtrans']);
// The internal client calls these two Trakteer hosts directly. Redirects may reach only
// the exact checkout hosts below; returned checkout URLs are validated separately.
const TRUSTED_UPSTREAM_HOSTS = new Set(['trakteer.id', 'api.trakteer.id']);
// Exact Xendit and Midtrans production/sandbox checkout hosts from the supported flow.
const TRUSTED_CHECKOUT_HOSTS = new Set([
  'trakteer.id',
  'checkout.xendit.co',
  'xen.to',
  'app.midtrans.com',
  'app.sandbox.midtrans.com',
]);
const TRUSTED_EXTERNAL_GATEWAY_HOSTS = new Set(['checkout.xendit.co', 'app.midtrans.com', 'app.sandbox.midtrans.com']);
const MIDTRANS_SNAP_HOSTS = new Set(['app.midtrans.com', 'app.sandbox.midtrans.com']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_UPSTREAM_REDIRECTS = 3;
const MAX_PAYMENT_AMOUNT = 10_000_000;

type GuardedFetchFailure =
  | 'untrusted_initial_host'
  | 'invalid_redirect_url'
  | 'untrusted_redirect_host'
  | 'cross_origin_post_redirect'
  | 'opaque_redirect'
  | 'redirect_limit';

class GuardedFetchError extends Error {
  constructor(
    readonly reason: GuardedFetchFailure,
    readonly redirectStatus?: number,
    readonly redirectHost?: string,
  ) {
    super('The upstream request was rejected by the guarded redirect policy.');
    this.name = 'GuardedFetchError';
  }
}

function isTrustedHttpsUrl(url: URL, hosts: Set<string>): boolean {
  return url.protocol === 'https:' && hosts.has(url.hostname) && !url.username && !url.password && !url.port;
}

function isMidtransSnapRedirectionUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return isTrustedHttpsUrl(url, MIDTRANS_SNAP_HOSTS) && !url.search &&
      /^\/snap\/v4\/redirection\/[A-Za-z0-9_-]{1,256}$/.test(url.pathname);
  } catch {
    return false;
  }
}

function isTrustedUpstreamUrl(url: URL): boolean {
  return isTrustedHttpsUrl(url, TRUSTED_UPSTREAM_HOSTS);
}

function isTrustedCheckoutUrl(url: URL): boolean {
  return isTrustedHttpsUrl(url, TRUSTED_CHECKOUT_HOSTS);
}

function isTrustedRedirectUrl(url: URL): boolean {
  return isTrustedUpstreamUrl(url) || isTrustedCheckoutUrl(url);
}

function requestUrl(input: RequestInfo | URL): URL {
  try {
    const raw = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    return new URL(raw);
  } catch {
    throw new Error('The CGS Trakteer client attempted to request an invalid URL.');
  }
}

function headersWithout(headers: HeadersInit | undefined, names: string[]): Headers {
  const result = new Headers(headers);
  for (const name of names) result.delete(name);
  return result;
}

function headersForCrossOrigin(headers: HeadersInit | undefined): Headers {
  const source = new Headers(headers);
  const safeHeaders = new Headers();
  for (const name of ['accept', 'accept-language', 'user-agent']) {
    const value = source.get(name);
    if (value !== null) safeHeaders.set(name, value);
  }
  return safeHeaders;
}

function redirectMethod(status: number, method: string): string {
  if (status === 303 && method !== 'HEAD') return 'GET';
  if ((status === 301 || status === 302) && method === 'POST') return 'GET';
  return method;
}

// Trakteer orchestrates the selected Xendit/Midtrans method. Follow only a
// small number of HTTPS redirects to exact, verified upstream/checkout hosts.
// Cross-origin redirects are GET/HEAD only and receive no request credentials.
export const guardedTrakteerFetch: TrakteerFetch = async (input, init) => {
  let currentInput: RequestInfo | URL = input;
  let currentInit: RequestInit | undefined = init ? { ...init } : undefined;
  let redirectsFollowed = 0;
  let isInitialRequest = true;

  while (true) {
    const url = requestUrl(currentInput);
    if (isInitialRequest ? !isTrustedUpstreamUrl(url) : !isTrustedRedirectUrl(url)) {
      throw new GuardedFetchError(isInitialRequest ? 'untrusted_initial_host' : 'untrusted_redirect_host', undefined, url.hostname);
    }
    isInitialRequest = false;

    const response = await fetch(currentInput, { ...currentInit, redirect: 'manual' });
    if (response.status === 0) {
      throw new GuardedFetchError('opaque_redirect');
    }
    if (!REDIRECT_STATUSES.has(response.status)) return response;

    const location = response.headers.get('location');
    if (!location) return response;
    if (redirectsFollowed >= MAX_UPSTREAM_REDIRECTS) {
      throw new GuardedFetchError('redirect_limit', response.status);
    }

    let nextUrl: URL;
    try {
      nextUrl = new URL(location, url);
    } catch {
      throw new GuardedFetchError('invalid_redirect_url', response.status);
    }
    if (!isTrustedRedirectUrl(nextUrl)) {
      throw new GuardedFetchError('untrusted_redirect_host', response.status, nextUrl.hostname);
    }

    const method = (currentInit?.method ?? (currentInput instanceof Request ? currentInput.method : 'GET')).toUpperCase();
    const nextMethod = redirectMethod(response.status, method);
    if (nextUrl.origin !== url.origin && nextMethod !== 'GET' && nextMethod !== 'HEAD') {
      throw new GuardedFetchError('cross_origin_post_redirect', response.status, nextUrl.hostname);
    }

    const nextInit: RequestInit = { ...currentInit, method: nextMethod, redirect: 'manual' };
    if (nextMethod !== method) {
      nextInit.body = undefined;
      nextInit.headers = headersWithout(nextInit.headers, [
        'content-encoding', 'content-language', 'content-length', 'content-location', 'content-type',
      ]);
    }
    if (nextUrl.origin !== url.origin) {
      nextInit.headers = headersForCrossOrigin(nextInit.headers);
    }

    try {
      await response.body?.cancel();
    } catch {
      // The next request can still proceed when the runtime has already closed the redirect body.
    }
    currentInput = nextUrl.href;
    currentInit = nextInit;
    redirectsFollowed += 1;
  }
};

export interface PublicTrakteerPaymentMethod {
  id: string;
  label: string;
  status: 'available' | 'disabled';
  description: string;
  group_label: string;
  gateway: string | null;
  min_price: number | null;
  max_price: number | null;
  fee: number | null;
  fee_percent: number | null;
}

export type PublicSupportPaymentCategory = 'qris' | 'e_wallet' | 'virtual_account' | 'bank_transfer';

const SUPPORTED_PUBLIC_SUPPORT_E_WALLET_IDS: ReadonlySet<string> = new Set([
  'gopay', 'shopeepay', 'ovo', 'dana', 'linkaja', 'jenius',
]);

function normalizedMethodWords(value: string): string[] {
  return value.normalize('NFKD').toLowerCase().replace(/[_-]+/g, ' ').match(/[a-z0-9]+/g) ?? [];
}

export function isQrisTrakteerMethod(method: Pick<PublicTrakteerPaymentMethod, 'id' | 'label'>): boolean {
  const qrisToken = /(?:^|[^a-z0-9])qris(?:$|[^a-z0-9])/i;
  return [method.id, method.label].some((value) => qrisToken.test(value.normalize('NFKD')));
}

/**
 * Public Support deliberately advertises only payment families whose session
 * creation is implemented through the Xendit/Midtrans Trakteer flow. Bank and
 * VA brands remain dynamic, but their upstream category and gateway must match.
 */
export function getPublicSupportPaymentCategory(
  method: Pick<PublicTrakteerPaymentMethod, 'id' | 'label' | 'group_label' | 'gateway'>,
): PublicSupportPaymentCategory | null {
  if (method.gateway !== 'xendit' && method.gateway !== 'midtrans') return null;

  const id = method.id.trim().toLowerCase();
  const idWords = normalizedMethodWords(id);
  const labelWords = normalizedMethodWords(method.label);
  const groupWords = normalizedMethodWords(method.group_label);
  const allWords = new Set([...idWords, ...labelWords]);
  const hasPair = (words: string[], first: string, second: string) => {
    for (let index = 0; index < words.length - 1; index += 1) {
      if (words[index] === first && words[index + 1] === second) return true;
    }
    return false;
  };

  if (id === 'midtrans-qris' && isQrisTrakteerMethod(method)) return 'qris';
  if (SUPPORTED_PUBLIC_SUPPORT_E_WALLET_IDS.has(id)) return 'e_wallet';

  if (hasPair(groupWords, 'virtual', 'account') || hasPair(labelWords, 'virtual', 'account') ||
      idWords.at(-1) === 'va' || labelWords.includes('va') || groupWords.includes('va')) {
    return 'virtual_account';
  }
  if (hasPair(groupWords, 'bank', 'transfer') || hasPair(groupWords, 'transfer', 'bank') ||
      hasPair(labelWords, 'bank', 'transfer') || hasPair(labelWords, 'transfer', 'bank') ||
      hasPair(idWords, 'bank', 'transfer') || (allWords.has('bank') && allWords.has('transfer'))) {
    return 'bank_transfer';
  }
  return null;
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
  method: TrakteerPaymentMethod;
  publicSupport?: boolean;
}

export interface TrakteerPaymentInstructions {
  /** Trakteer orchestrates the session; the selected payment gateway is separate. */
  provider: 'trakteer';
  gateway?: string | null;
  payment_method: string;
  payment_method_label: string;
  /** Upstream family used to validate the public Support checkout on refresh. */
  payment_method_group?: string;
  units: number;
  unit_price: number;
  requested_amount: number;
  amount: number;
  total_price: number | null;
  estimated_fee: number | null;
  /** Amount encoded in the verified EMVCo QR payload; a payer app may add a separate fee. */
  qr_amount: number | null;
  /** Sanitized partner URL; public Support also permits one exact Trakteer status route. */
  checkout_url: string | null;
  qr_string: string | null;
}

type TrakteerOperation =
  | 'list_payment_methods'
  | 'resolve_payment_method'
  | 'read_creator_unit'
  | 'read_payment_total'
  | 'create_payment_session';

const OPERATION_LABELS: Record<TrakteerOperation, string> = {
  list_payment_methods: 'mengambil daftar metode pembayaran dari Trakteer',
  resolve_payment_method: 'memeriksa ketersediaan metode pembayaran melalui Trakteer',
  read_creator_unit: 'membaca profil kreator dan harga unit dari Trakteer',
  read_payment_total: 'menghitung perkiraan biaya metode pembayaran Trakteer',
  create_payment_session: 'meminta Trakteer membuat sesi pembayaran',
};

function errorChain(error: unknown): Error[] {
  const chain: Error[] = [];
  let current = error;
  while (current instanceof Error && chain.length < 6 && !chain.includes(current)) {
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

function isTimeoutError(error: unknown): boolean {
  return errorChain(error).some((candidate) =>
    candidate.name === 'TimeoutError' || /timed out after \d+ ms/i.test(candidate.message),
  );
}

function isInvalidResponseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /unexpected non-json response|(?:invalid|unexpected) .* response/i.test(error.message);
}

function gatewayLabel(gateway: TrakteerPaymentMethod['gateway'] | undefined): string | null {
  if (gateway === 'xendit') return 'Xendit';
  if (gateway === 'midtrans') return 'Midtrans';
  return null;
}

function paymentRoute(operation: TrakteerOperation, gateway?: TrakteerPaymentMethod['gateway']): string {
  if (operation === 'create_payment_session') {
    const label = gatewayLabel(gateway);
    return label ? `CGS → Trakteer → ${label}` : 'CGS → Trakteer → payment gateway';
  }
  return 'CGS → Trakteer';
}

function logTrakteerFailure(
  error: unknown,
  operation: TrakteerOperation,
  requestId?: string,
  gateway?: TrakteerPaymentMethod['gateway'],
): void {
  if (!requestId) return;
  const chain = errorChain(error);
  const root = chain[0];
  const diagnostic: Record<string, string | number> = {
    request_id: requestId,
    operation,
    error_name: root?.name ?? typeof error,
  };
  const label = gatewayLabel(gateway);
  if (label) diagnostic.payment_gateway = gateway as string;

  const upstreamError = chain.find((candidate) => candidate instanceof TrakteerHttpError);
  if (upstreamError instanceof TrakteerHttpError) {
    diagnostic.upstream_status = upstreamError.status;
    if (upstreamError.retryAfterMs !== undefined) diagnostic.upstream_retry_after_ms = upstreamError.retryAfterMs;
  }
  if (upstreamError instanceof TrakteerBlockedError && upstreamError.rayId) {
    diagnostic.upstream_ray_id = upstreamError.rayId;
  }

  const guardedFailure = chain.find((candidate) => candidate instanceof GuardedFetchError);
  if (guardedFailure instanceof GuardedFetchError) {
    const failureField = guardedFailure.reason === 'untrusted_initial_host' ? 'upstream_host_failure' : 'redirect_failure';
    diagnostic[failureField] = guardedFailure.reason;
    if (guardedFailure.redirectStatus !== undefined) diagnostic.redirect_status = guardedFailure.redirectStatus;
    if (guardedFailure.redirectHost) diagnostic.redirect_host = guardedFailure.redirectHost;
  }

  const cause = chain[1];
  if (cause) {
    diagnostic.cause_name = cause.name;
    const code = (cause as Error & { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(code)) diagnostic.cause_code = code;
    if (!guardedFailure) {
      const message = cause.message.toLowerCase();
      if (/redirect/.test(message)) diagnostic.transport_failure = 'redirect';
      else if (/timeout|timed out|abort/.test(message)) diagnostic.transport_failure = 'timeout';
      else if (/dns|resolve|enotfound|eai_again|name not resolved/.test(message)) diagnostic.transport_failure = 'dns';
      else if (/tls|ssl|certificate/.test(message)) diagnostic.transport_failure = 'tls';
      else if (cause.name === 'TypeError') diagnostic.transport_failure = 'fetch_or_network';
    }
  }
  // Never log the upstream body, raw URL, or error message; they may contain sensitive data.
  console.error('CGS Trakteer upstream request failed', diagnostic);
}

function toHttpError(
  error: unknown,
  operation: TrakteerOperation,
  requestId?: string,
  gateway?: TrakteerPaymentMethod['gateway'],
): HttpError {
  if (error instanceof HttpError) return error;
  logTrakteerFailure(error, operation, requestId, gateway);

  const action = operation === 'create_payment_session' && gatewayLabel(gateway)
    ? `meminta Trakteer membuat sesi melalui gateway ${gatewayLabel(gateway)}`
    : OPERATION_LABELS[operation];
  const route = paymentRoute(operation, gateway);
  const support = 'Jika masalah berlanjut, hubungi administrator CGS dan sertakan request_id dari respons ini.';
  const guardedFailure = errorChain(error).find((candidate) => candidate instanceof GuardedFetchError);
  if (guardedFailure instanceof GuardedFetchError) {
    const initialHostRejected = guardedFailure.reason === 'untrusted_initial_host';
    const redirectLimit = initialHostRejected ? '' : `, maksimal ${MAX_UPSTREAM_REDIRECTS} redirect`;
    return new HttpError(
      502,
      initialHostRejected ? 'trakteer_upstream_host_rejected' : 'trakteer_redirect_rejected',
      `CGS menolak ${initialHostRejected ? 'host request upstream' : 'redirect upstream'} pada jalur ${route}; hanya hostname HTTPS terverifikasi untuk Trakteer/Xendit/Midtrans yang diizinkan${redirectLimit}. ${support}`,
    );
  }
  const upstreamError = errorChain(error).find((candidate) => candidate instanceof TrakteerHttpError);
  if (upstreamError instanceof TrakteerBlockedError) {
    const ray = upstreamError.rayId ? ` Ray ID upstream: ${upstreamError.rayId}.` : '';
    return new HttpError(
      503,
      'trakteer_blocked',
      `CGS gagal ${action}: Cloudflare memblokir permintaan upstream pada jalur ${route}.${ray} Coba lagi nanti. ${support}`,
    );
  }
  if (upstreamError instanceof TrakteerHttpError) {
    return new HttpError(
      502,
      'trakteer_upstream_error',
      `CGS gagal ${action}: upstream pada jalur ${route} membalas HTTP ${upstreamError.status}. Coba lagi nanti. ${support}`,
    );
  }
  if (isTimeoutError(error)) {
    return new HttpError(
      504,
      'trakteer_timeout',
      `Waktu tunggu habis saat CGS ${action}. Jalur yang terlibat: ${route}. Coba lagi nanti. ${support}`,
    );
  }
  if (isInvalidResponseError(error)) {
    const responseSource = operation === 'create_payment_session' ? `upstream pada jalur ${route}` : 'Trakteer';
    return new HttpError(
      502,
      'trakteer_invalid_response',
      `CGS menerima respons ${responseSource} yang tidak sesuai format saat ${action}. Integrasi gateway perlu diperiksa. ${support}`,
    );
  }
  return new HttpError(
    502,
    'trakteer_unavailable',
    `CGS gagal ${action}: request upstream pada jalur ${route} gagal sebelum respons dapat dibaca. Ini terjadi pada jalur ${route}, bukan pada aplikasi pemanggil. Coba lagi nanti. ${support}`,
  );
}

function isSupportedGatewayMethod(method: TrakteerPaymentMethod): boolean {
  return !method.login_required && Boolean(method.gateway && PAYMENT_METHODS.has(method.gateway));
}

function isSupportedMethod(method: TrakteerPaymentMethod): boolean {
  return method.status === 'available' && isSupportedGatewayMethod(method);
}

async function paymentMethods(
  operation: TrakteerOperation,
  requestId?: string,
): Promise<Record<string, TrakteerPaymentMethod>> {
  try {
    return await getTrakteerPaymentMethods({ fetch: guardedTrakteerFetch });
  } catch (error) {
    throw toHttpError(error, operation, requestId);
  }
}

export async function listTrakteerPaymentMethods(requestId?: string, includeUnavailable = false): Promise<PublicTrakteerPaymentMethod[]> {
  const methods = await paymentMethods('list_payment_methods', requestId);
  return Object.entries(methods)
    .filter(([, method]) => includeUnavailable ? isSupportedGatewayMethod(method) : isSupportedMethod(method))
    .map(([id, method]) => ({
      id,
      label: method.label,
      status: method.status,
      description: method.description,
      group_label: method.group_label,
      gateway: method.gateway,
      min_price: method.min_price,
      max_price: method.max_price,
      fee: method.fee ?? null,
      fee_percent: method.fee_percent ?? null,
    }));
}

export async function getSupportedTrakteerMethod(methodId: string, requestId?: string): Promise<TrakteerPaymentMethod> {
  const methods = await paymentMethods('resolve_payment_method', requestId);
  const method = methods[methodId];
  if (!method || !isSupportedMethod(method)) {
    throw new HttpError(400, 'unsupported_payment_method', 'Metode pembayaran tidak tersedia atau belum didukung oleh checkout CGS.');
  }
  return method;
}

export type TrakteerMethodField = 'phone' | 'cashtag';

export function getTrakteerMethodRequiredFields(methodId: string, gateway?: string | null): TrakteerMethodField[] {
  const normalizedMethodId = methodId.trim().toLowerCase();
  const normalizedGateway = gateway?.trim().toLowerCase();
  // These extra fields are part of Trakteer's Xendit request payload. Midtrans
  // Snap collects its method details on the hosted page instead.
  if (gateway !== undefined && normalizedGateway !== 'xendit') return [];
  if (normalizedMethodId === 'ovo' || normalizedMethodId === 'linkaja') return ['phone'];
  if (normalizedMethodId === 'jenius') return ['cashtag'];
  return [];
}

export function validateTrakteerMethodFields(
  methodId: string,
  phone: string | null,
  cashtag: string | null,
  gateway?: string | null,
): void {
  const requiredFields = getTrakteerMethodRequiredFields(methodId, gateway);
  if (requiredFields.includes('phone') && !/^08\d{6,13}$/.test(phone || '')) {
    throw new HttpError(400, 'payment_phone_required', `Metode ${methodId} memerlukan nomor telepon berawalan 08.`);
  }
  if (requiredFields.includes('cashtag') && !cashtag) {
    throw new HttpError(400, 'payment_cashtag_required', 'Metode Jenius memerlukan cashtag.');
  }
}

export function validateTrakteerMethodAmount(method: TrakteerPaymentMethod, amount: number): void {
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
    creator = await getTrakteerCreatorDetails(creatorUserId, { fetch: guardedTrakteerFetch });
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
  if (!isTrustedCheckoutUrl(url)) {
    throw new HttpError(502, 'trakteer_checkout_url_rejected', 'Trakteer mengembalikan host checkout yang tidak diizinkan.');
  }
  return url.toString();
}

/**
 * Return only an exact, HTTPS partner-hosted payment URL. Trakteer status pages
 * and short-link hosts are intentionally never exposed to the checkout client.
 */
export function sanitizeGatewayCheckoutUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return isTrustedHttpsUrl(url, TRUSTED_EXTERNAL_GATEWAY_HOSTS) ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Support may also hand off to Trakteer's payment-status page when Xendit
 * returns an order ID instead of a direct partner URL. Midtrans is narrower:
 * only the exact Snap redirection route may leave CGS checkout and open in a popup.
 */
export function sanitizePublicSupportCheckoutUrl(value: unknown): string | null {
  const gatewayUrl = sanitizeGatewayCheckoutUrl(value);
  if (gatewayUrl) {
    const parsedGatewayUrl = new URL(gatewayUrl);
    if (MIDTRANS_SNAP_HOSTS.has(parsedGatewayUrl.hostname) && !isMidtransSnapRedirectionUrl(gatewayUrl)) return null;
    return gatewayUrl;
  }
  if (typeof value !== 'string' || value.length > 2048) return null;

  try {
    const url = new URL(value);
    if (!isTrustedHttpsUrl(url, TRUSTED_UPSTREAM_HOSTS) || url.hostname !== 'trakteer.id' ||
        !/^\/payment-status\/[A-Za-z0-9_-]{1,128}$/.test(url.pathname) || url.search || url.hash) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export async function createTrakteerSession(
  input: CreateTrakteerSessionInput,
  requestId?: string,
): Promise<TrakteerPaymentInstructions> {
  const config: TrakteerCreatePaymentConfig = {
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
    const { url, qrString } = await createTrakteerPayment(
      input.creatorUserId,
      input.paymentMethod,
      input.plan.units,
      config,
      { fetch: guardedTrakteerFetch },
    );
    // Validate the upstream origin first. A URL is exposed only later if it
    // passes the stricter exact-host partner checkout sanitizer.
    validateTrakteerCheckoutUrl(url);
    let totalPrice: number | null = null;
    let estimatedFee: number | null = null;
    try {
      const total = await getTrakteerPaymentTotal(
        input.paymentMethod,
        input.plan.amount,
        true,
        { fetch: guardedTrakteerFetch },
      );
      const methodMatches = total.payment_method === input.paymentMethod;
      const amountMatches = total.price === input.plan.amount;
      if (!methodMatches || !amountMatches) {
        if (requestId) {
          console.warn('CGS Trakteer fee preview did not match the checkout request', {
            request_id: requestId,
            operation: 'read_payment_total',
            payment_method_matches: methodMatches,
            amount_matches: amountMatches,
          });
        }
      } else if (Number.isSafeInteger(total.total_price) && total.total_price >= total.price) {
        totalPrice = total.total_price;
        estimatedFee = total.total_price - total.price;
      }
    } catch (error) {
      // The total preview is informational. A failure must not invalidate a
      // checkout session the upstream has already created.
      logTrakteerFailure(error, 'read_payment_total', requestId, input.method.gateway);
    }

    const inlineQr = typeof qrString === 'string' && qrString.length <= 2000 && /^[\x20-\x7E]+$/.test(qrString)
      ? qrString
      : null;
    const qrAmount = getQrisAmount(inlineQr);
    const gatewayCheckoutUrl = inlineQr
      ? null
      : input.publicSupport
        ? sanitizePublicSupportCheckoutUrl(url.toString())
        : sanitizeGatewayCheckoutUrl(url.toString());

    return {
      provider: 'trakteer',
      gateway: input.method.gateway,
      payment_method: input.paymentMethod,
      payment_method_label: input.method.label,
      payment_method_group: input.method.group_label,
      units: input.plan.units,
      unit_price: input.plan.unit_price,
      requested_amount: input.requestedAmount,
      amount: input.plan.amount,
      total_price: totalPrice,
      estimated_fee: estimatedFee,
      qr_amount: qrAmount,
      checkout_url: gatewayCheckoutUrl,
      qr_string: inlineQr,
    };
  } catch (error) {
    throw toHttpError(error, 'create_payment_session', requestId, input.method.gateway);
  }
}
