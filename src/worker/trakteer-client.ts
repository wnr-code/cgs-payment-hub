/**
 * CGS's focused Trakteer HTTP client.
 *
 * This module contains only the unofficial endpoints CGS uses for payment
 * method discovery, creator-unit lookup, checkout creation, and fee preview.
 * It is maintained in this repository and does not import an SDK package.
 * Its focused flow was rewritten from the previously vendored MIT client;
 * see licenses/ for attribution. Trakteer may change these undocumented
 * endpoints without notice.
 */

export type TrakteerFetch = typeof fetch;

export interface TrakteerRequestOptions {
  fetch?: TrakteerFetch;
}

export interface TrakteerPaymentMethod {
  description: string;
  fee?: number | null;
  fee_percent?: number | null;
  gateway: string | null;
  group_label: string;
  label: string;
  login_required: boolean;
  max_price: number | null;
  min_price: number | null;
  status: 'available' | 'disabled';
}

export interface TrakteerPaymentTotal {
  payment_method: string;
  price: number;
  total_price: number;
}

export interface TrakteerCreatorSummary {
  active_unit: {
    data: {
      id: string;
      price: string;
    };
  };
}

export interface TrakteerCreatePaymentConfig {
  cashtag?: string;
  display_name?: string;
  guest_email?: string;
  is_anonym?: boolean;
  is_private?: boolean;
  is_showing_email?: boolean;
  linkaja_phone?: string;
  ovo_phone?: string;
  support_message?: string;
}

export interface TrakteerCreatePaymentResult {
  qrString?: string;
  url: URL;
}

interface TrakteerRequestSettings extends TrakteerRequestOptions {
  headers?: HeadersInit;
  json?: unknown;
  method?: 'GET' | 'POST';
  /** Retry only when the operation is known to have no side effect. */
  retrySafe?: boolean;
}

interface CsrfToken {
  cookie: string;
  csrf: string;
}

interface TipPayload {
  creator_id: string;
  display_name: string;
  form: 'create-tip';
  guest_email: string;
  is_anonym: 'on' | 'off';
  is_private: 'on' | 'off';
  is_remember_next: 'off';
  is_showing_email: 'on' | 'off';
  payment_method: string;
  quantity: number;
  support_message: string;
  times: 'once';
  unit_id: string;
}

const API_URL = 'https://api.trakteer.id/v2/fe';
const WEB_URL = 'https://trakteer.id';
const MIDTRANS_SNAP_URL = 'https://app.midtrans.com/snap';
const DEFAULT_TOKEN_PAGE = 'BbayuGt';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_SAFE_REQUEST_ATTEMPTS = 2;
const DEFAULT_RETRY_DELAY_MS = 150;
const MAX_RETRY_DELAY_MS = 1_000;
const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const PAYMENT_METHODS_CACHE_TTL_MS = 60_000;
const CREATOR_SUMMARY_CACHE_TTL_MS = 60_000;
const CSRF_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const CSRF_FAILURE_STATUSES = new Set([403, 419]);

interface CacheEntry<T> {
  expiresAt: number;
  promise: Promise<T>;
}

const cacheByFetch = new WeakMap<TrakteerFetch, Map<string, CacheEntry<unknown>>>();

function cacheFor(fetcher: TrakteerFetch): Map<string, CacheEntry<unknown>> {
  let cache = cacheByFetch.get(fetcher);
  if (!cache) {
    cache = new Map();
    cacheByFetch.set(fetcher, cache);
  }
  return cache;
}

function cached<T>(fetcher: TrakteerFetch, key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const cache = cacheFor(fetcher);
  const current = cache.get(key);
  if (current) {
    if (current.expiresAt > Date.now()) {
      cache.delete(key);
      cache.set(key, current);
      return current.promise as Promise<T>;
    }
    cache.delete(key);
  }

  const entry: CacheEntry<T> = {
    expiresAt: Number.POSITIVE_INFINITY,
    promise: Promise.resolve().then(load),
  };
  cache.set(key, entry as CacheEntry<unknown>);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }

  entry.promise = entry.promise.then(
    (value) => {
      if (cache.get(key) === entry) entry.expiresAt = Date.now() + ttlMs;
      return value;
    },
    (error: unknown) => {
      if (cache.get(key) === entry) cache.delete(key);
      throw error;
    },
  );
  cache.set(key, entry as CacheEntry<unknown>);
  return entry.promise;
}

function invalidate(fetcher: TrakteerFetch, key: string): void {
  cacheFor(fetcher).delete(key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(status: number, body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed) && typeof parsed.message === 'string' && parsed.message) return parsed.message;
  } catch {
    // Use the status when the response body is not JSON.
  }
  return `Trakteer request failed with status ${status}`;
}

export class TrakteerHttpError extends Error {
  constructor(readonly status: number, readonly body: string, readonly retryAfterMs?: number) {
    super(errorMessage(status, body));
    this.name = 'TrakteerHttpError';
  }
}

export class TrakteerBlockedError extends TrakteerHttpError {
  constructor(status: number, body: string, readonly rayId?: string) {
    super(status, body);
    this.name = 'TrakteerBlockedError';
    this.message = `Trakteer request blocked by Cloudflare with status ${status}`;
  }
}

function blockedRayId(body: string): string | undefined {
  return /Ray ID:[^<]*<strong[^>]*>([a-z0-9]+)/i.exec(body)?.[1];
}

function isCloudflareBlockPage(body: string): boolean {
  return body.includes('Attention Required! | Cloudflare') || body.includes('Sorry, you have been blocked');
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || /timed out after \d+ ms/i.test(error.message);
}

function retryAfterMs(headers: Headers): number | undefined {
  const value = headers.get('retry-after');
  if (!value) return undefined;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  if (!Number.isFinite(delay)) return undefined;
  return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, delay));
}

function canRetrySafely(error: unknown): boolean {
  if (error instanceof TrakteerBlockedError) return false;
  if (error instanceof TrakteerHttpError) return RETRYABLE_HTTP_STATUSES.has(error.status);
  return error instanceof TypeError && !isTimeoutError(error);
}

function safeRetryDelay(error: unknown, retryNumber: number): number {
  if (error instanceof TrakteerHttpError && error.retryAfterMs !== undefined) return error.retryAfterMs;
  return Math.min(MAX_RETRY_DELAY_MS, DEFAULT_RETRY_DELAY_MS * retryNumber);
}

function delay(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

async function request(
  url: string,
  settings: TrakteerRequestSettings = {},
): Promise<{ body: string; response: Response }> {
  const fetcher = settings.fetch ?? globalThis.fetch;
  const headers = new Headers({
    Accept: 'application/json',
    'User-Agent': 'CGS-Payment-Hub (+https://pay.cgs.my.id)',
  });
  new Headers(settings.headers).forEach((value, name) => headers.set(name, value));
  if (settings.json !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  const attempts = settings.retrySafe ? MAX_SAFE_REQUEST_ATTEMPTS : 1;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const init: RequestInit = {
      method: settings.method ?? 'GET',
      headers,
      redirect: 'manual',
      signal: timeoutSignal,
    };
    if (settings.json !== undefined) init.body = JSON.stringify(settings.json);

    try {
      const response = await fetcher(url, init);
      const body = await response.text();
      if (!response.ok) {
        if (isCloudflareBlockPage(body)) {
          throw new TrakteerBlockedError(response.status, body, blockedRayId(body));
        }
        throw new TrakteerHttpError(response.status, body, retryAfterMs(response.headers));
      }
      return { body, response };
    } catch (error) {
      const requestError = timeoutSignal.aborted || isTimeoutError(error)
        ? new Error(`Trakteer request timed out after ${REQUEST_TIMEOUT_MS} ms: ${url}`, { cause: error })
        : error;
      if (!settings.retrySafe || attempt === attempts || !canRetrySafely(requestError)) throw requestError;
      await delay(safeRetryDelay(requestError, attempt));
    }
  }
  throw new Error('Trakteer request ended without a response.');
}

async function requestJson<T>(url: string, settings: TrakteerRequestSettings = {}): Promise<T> {
  const { body } = await request(url, settings);
  try {
    return JSON.parse(body) as T;
  } catch {
    const preview = body.length > 200 ? `${body.slice(0, 200)}...` : body;
    throw new Error(`Unexpected non-JSON response from ${url}: ${preview}`);
  }
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`Unexpected Trakteer response: ${field} must be a string`);
  return value;
}

function optionalAmount(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Unexpected Trakteer response: ${field} must be a number or null`);
  }
  return value;
}

function parsePaymentMethod(value: unknown, id: string): TrakteerPaymentMethod {
  if (!isRecord(value)) throw new Error(`Unexpected Trakteer payment method response for "${id}"`);
  const gateway = value.gateway;
  if (gateway !== null && typeof gateway !== 'string') {
    throw new Error(`Unexpected Trakteer payment method response for "${id}": gateway must be a string or null`);
  }
  if (value.status !== 'available' && value.status !== 'disabled') {
    throw new Error(`Unexpected Trakteer payment method response for "${id}": invalid status`);
  }
  if (typeof value.login_required !== 'boolean') {
    throw new Error(`Unexpected Trakteer payment method response for "${id}": invalid login_required`);
  }

  return {
    description: requiredString(value.description, `${id}.description`),
    fee: optionalAmount(value.fee, `${id}.fee`),
    fee_percent: optionalAmount(value.fee_percent, `${id}.fee_percent`),
    gateway,
    group_label: requiredString(value.group_label, `${id}.group_label`),
    label: requiredString(value.label, `${id}.label`),
    login_required: value.login_required,
    max_price: optionalAmount(value.max_price, `${id}.max_price`),
    min_price: optionalAmount(value.min_price, `${id}.min_price`),
    status: value.status,
  };
}

function paymentMethodMap(value: unknown): Record<string, TrakteerPaymentMethod> {
  if (!isRecord(value) || !isRecord(value.data)) {
    const message = isRecord(value) && typeof value.message === 'string' ? value.message : 'Invalid payment methods response';
    throw new Error(message);
  }
  const methods = Object.create(null) as Record<string, TrakteerPaymentMethod>;
  const entries = Object.entries(value.data);
  for (const [id, method] of entries) {
    try {
      methods[id] = parsePaymentMethod(method, id);
    } catch {
      const safeId = /^[a-z0-9_-]{1,40}$/i.test(id) ? id : 'redacted';
      console.warn('Ignoring malformed Trakteer payment method entry', { method_id: safeId });
    }
  }
  if (entries.length > 0 && Object.keys(methods).length === 0) {
    throw new Error('Invalid payment methods response: no usable methods');
  }
  return methods;
}

export async function getTrakteerPaymentMethods(
  options: TrakteerRequestOptions = {},
): Promise<Record<string, TrakteerPaymentMethod>> {
  const fetcher = options.fetch ?? globalThis.fetch;
  return cached(fetcher, 'paymentMethods', PAYMENT_METHODS_CACHE_TTL_MS, async () => {
    const body = await requestJson<unknown>(`${API_URL}/payment-methods`, { fetch: fetcher, retrySafe: true });
    return paymentMethodMap(body);
  });
}

function parseCreatorSummary(value: unknown): TrakteerCreatorSummary {
  if (!isRecord(value) || !isRecord(value.active_unit) || !isRecord(value.active_unit.data)) {
    throw new Error('Unexpected user details response: active_unit data is missing');
  }
  const activeUnit = value.active_unit.data;
  return {
    active_unit: {
      data: {
        id: requiredString(activeUnit.id, 'active_unit.data.id'),
        price: requiredString(activeUnit.price, 'active_unit.data.price'),
      },
    },
  };
}

export async function getTrakteerCreatorDetails(
  userId: string,
  options: TrakteerRequestOptions = {},
): Promise<TrakteerCreatorSummary> {
  const fetcher = options.fetch ?? globalThis.fetch;
  return cached(fetcher, `creatorDetails:${userId}`, CREATOR_SUMMARY_CACHE_TTL_MS, async () => {
    const url = `${API_URL}/creator/${encodeURIComponent(userId)}/summary`;
    const body = await requestJson<unknown>(url, { fetch: fetcher, retrySafe: true });
    if (!isRecord(body) || !body.data) {
      throw new Error(`Invalid user details response for "${userId}"`);
    }
    return parseCreatorSummary(body.data);
  });
}

function parsePaymentTotal(value: unknown): TrakteerPaymentTotal {
  if (!isRecord(value) || typeof value.payment_method !== 'string' || !value.payment_method ||
      typeof value.price !== 'number' || !Number.isSafeInteger(value.price) || value.price < 0 ||
      typeof value.total_price !== 'number' || !Number.isSafeInteger(value.total_price) || value.total_price < value.price) {
    throw new Error('Unexpected payment total response: required price fields are missing or invalid');
  }
  return {
    payment_method: value.payment_method,
    price: value.price,
    total_price: value.total_price,
  };
}

/** Fee preview is a read-only calculation, so a single bounded retry is safe. */
export async function getTrakteerPaymentTotal(
  paymentMethod: string,
  amount: number,
  isPaymentFeeBySupporter = true,
  options: TrakteerRequestOptions = {},
): Promise<TrakteerPaymentTotal> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`Amount must be a positive whole rupiah value, received ${amount}`);

  const body = await requestJson<unknown>(`${API_URL}/payment/total`, {
    fetch: options.fetch,
    retrySafe: true,
    json: {
      is_payment_fee_by_supporter: isPaymentFeeBySupporter,
      payment_method: paymentMethod,
      price: amount,
    },
    method: 'POST',
  });
  if (!isRecord(body) || body.status === 'error' || !body.data) {
    const message = isRecord(body) && typeof body.message === 'string' ? body.message : 'Failed to calculate payment total';
    throw new Error(message);
  }
  return parsePaymentTotal(body.data);
}

function htmlAttribute(tag: string, name: string): string | undefined {
  const expression = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = expression.exec(tag);
  return match ? decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? '') : undefined;
}

function decodeHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    nbsp: '\u00a0',
    quot: '"',
  };
  return value.replace(/&(#(?:x[\da-f]+|\d+)|[a-z][a-z\d]+);/gi, (entity, code: string) => {
    if (code.startsWith('#')) {
      const hexadecimal = code[1]?.toLowerCase() === 'x';
      const point = Number.parseInt(code.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
      if (!Number.isInteger(point) || point < 0 || point > 0x10ffff) return entity;
      try {
        return String.fromCodePoint(point);
      } catch {
        return entity;
      }
    }
    return named[code.toLowerCase()] ?? entity;
  });
}

function csrfFromHtml(html: string): string | undefined {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (htmlAttribute(tag, 'name')?.toLowerCase() === 'csrf-token') {
      return htmlAttribute(tag, 'content');
    }
  }
  return undefined;
}

function setCookieHeaders(headers: Headers): string[] {
  const values = headers.getSetCookie();
  if (values.length > 0) return values;
  const combined = headers.get('set-cookie');
  return combined ? combined.split(/,(?=\s*[^;,=\s]+=)/g) : [];
}

function sessionCookie(headers: Headers): string | undefined {
  const cookies = setCookieHeaders(headers)
    .map((header) => header.split(';', 1)[0]?.trim() ?? '')
    .filter((cookie) => /^[^=;\s]+=/.test(cookie));
  return cookies.length > 0 ? cookies.join('; ') : undefined;
}

function tokenCacheKey(): string {
  return `csrfToken:${DEFAULT_TOKEN_PAGE}`;
}

async function generateCsrfToken(fetcher: TrakteerFetch): Promise<CsrfToken> {
  const { body, response } = await request(`${WEB_URL}/${encodeURIComponent(DEFAULT_TOKEN_PAGE)}`, {
    fetch: fetcher,
    retrySafe: true,
    headers: { Accept: 'text/html' },
  });
  const csrf = csrfFromHtml(body);
  if (!csrf) throw new Error('Failed to get csrf token');
  const cookie = sessionCookie(response.headers);
  if (!cookie) throw new Error('Failed to get cookie');
  return { cookie, csrf };
}

function getCsrfToken(fetcher: TrakteerFetch): Promise<CsrfToken> {
  return cached(fetcher, tokenCacheKey(), CSRF_CACHE_TTL_MS, () => generateCsrfToken(fetcher));
}

function isCsrfFailure(error: unknown): boolean {
  return error instanceof TrakteerHttpError &&
    !(error instanceof TrakteerBlockedError) &&
    CSRF_FAILURE_STATUSES.has(error.status);
}

async function withCsrfRetry<T>(fetcher: TrakteerFetch, send: (token: CsrfToken) => Promise<T>): Promise<T> {
  let token = await getCsrfToken(fetcher);
  try {
    return await send(token);
  } catch (error) {
    if (!isCsrfFailure(error)) throw error;
    invalidate(fetcher, tokenCacheKey());
    token = await getCsrfToken(fetcher);
    return send(token);
  }
}

/** Payment-creating POSTs are not generically retried: a lost response may hide a created order. */
async function postTipJson<T>(fetcher: TrakteerFetch, url: string, payload: unknown): Promise<T> {
  return withCsrfRetry(fetcher, (token) => requestJson<T>(url, {
    fetch: fetcher,
    headers: { Cookie: token.cookie, 'X-Csrf-Token': token.csrf },
    json: payload,
    method: 'POST',
  }));
}

async function postTipText(fetcher: TrakteerFetch, url: string, payload: unknown): Promise<string> {
  return withCsrfRetry(fetcher, async (token) => {
    const { body } = await request(url, {
      fetch: fetcher,
      headers: { Cookie: token.cookie, 'X-Csrf-Token': token.csrf },
      json: payload,
      method: 'POST',
    });
    return body.trim();
  });
}

function onOff(value: boolean | undefined): 'on' | 'off' {
  return value ? 'on' : 'off';
}

function tipPayload(
  creatorId: string,
  paymentMethod: string,
  quantity: number,
  unitId: string,
  config: TrakteerCreatePaymentConfig,
): TipPayload {
  return {
    creator_id: creatorId,
    display_name: config.display_name ?? 'Seseorang',
    form: 'create-tip',
    guest_email: config.guest_email ?? 'notexist@not.ex.ist',
    is_anonym: onOff(config.is_anonym),
    is_private: onOff(config.is_private),
    is_remember_next: 'off',
    is_showing_email: onOff(config.is_showing_email),
    payment_method: paymentMethod,
    quantity,
    support_message: config.support_message ?? '',
    times: 'once',
    unit_id: unitId,
  };
}

function checkoutUrl(value: unknown): URL {
  if (!isRecord(value)) throw new Error('Invalid Trakteer checkout response');
  if (typeof value.checkout_url === 'string' && value.checkout_url) {
    try {
      return new URL(value.checkout_url);
    } catch {
      throw new Error('Unexpected invalid checkout URL response from Trakteer');
    }
  }
  if (typeof value.order_id === 'string' && value.order_id) {
    return new URL(`${WEB_URL}/payment-status/${encodeURIComponent(value.order_id)}`);
  }
  throw new Error('Failed to create payment: checkout URL is missing');
}

async function payWithXendit(
  fetcher: TrakteerFetch,
  paymentMethod: string,
  payload: TipPayload,
  config: TrakteerCreatePaymentConfig,
): Promise<URL> {
  if (paymentMethod === 'ovo' && !config.ovo_phone) throw new Error('OVO phone number is required for OVO payment method');
  if (paymentMethod === 'linkaja' && !config.linkaja_phone) throw new Error('LinkAja phone number is required for LinkAja payment method');
  if (paymentMethod === 'jenius' && !config.cashtag) throw new Error('Cashtag is required for Jenius payment method');

  const xenditPayload = {
    ...payload,
    cashtag: config.cashtag,
    linkaja_phone: config.linkaja_phone,
    ovo_phone: config.ovo_phone,
  };
  let result: unknown;
  try {
    result = await postTipJson<unknown>(fetcher, `${WEB_URL}/pay/xendit/${encodeURIComponent(paymentMethod)}`, xenditPayload);
  } catch (error) {
    if (error instanceof TrakteerHttpError && error.status === 500) {
      throw new Error(`Failed to create payment, check the minimum donation: ${error.body}`, { cause: error });
    }
    if (error instanceof TrakteerHttpError && error.status === 401 && paymentMethod === 'jenius') {
      throw new Error('Cashtag is invalid', { cause: error });
    }
    throw error;
  }
  return checkoutUrl(result);
}

async function payWithMidtrans(
  fetcher: TrakteerFetch,
  paymentMethod: string,
  payload: TipPayload,
): Promise<URL> {
  const body = await postTipText(fetcher, `${WEB_URL}/pay/midtrans/${encodeURIComponent(paymentMethod)}`, payload);
  if (body.startsWith('{')) {
    let result: unknown;
    try {
      result = JSON.parse(body) as unknown;
    } catch {
      throw new Error(`Failed to create payment: ${body.slice(0, 200)}`);
    }
    return checkoutUrl(result);
  }
  if (/^\S+$/.test(body)) return new URL(`${MIDTRANS_SNAP_URL}/v4/redirection/${encodeURIComponent(body)}`);
  throw new Error(`Failed to create payment: ${body.slice(0, 200)}`);
}

function decodeCheckoutPageData(html: string): unknown | undefined {
  const match = /\bdata-page\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(html);
  const raw = match?.[1] ?? match?.[2];
  if (!raw) return undefined;
  try {
    return JSON.parse(decodeHtmlEntities(raw)) as unknown;
  } catch {
    return undefined;
  }
}

async function readQrString(url: URL, fetcher: TrakteerFetch): Promise<string | undefined> {
  if (url.hostname !== 'trakteer.id' && !url.hostname.endsWith('.trakteer.id')) return undefined;
  const { body } = await request(url.toString(), {
    fetch: fetcher,
    retrySafe: true,
    headers: { Accept: 'text/html' },
  });
  const page = decodeCheckoutPageData(body);
  if (!isRecord(page) || !isRecord(page.props) || !isRecord(page.props.payload) || !isRecord(page.props.payload.data)) {
    return undefined;
  }
  const qrString = page.props.payload.data.qrString;
  return typeof qrString === 'string' && qrString.length > 0 ? qrString : undefined;
}

/**
 * Creates a pending Trakteer payment and returns its hosted URL and optional
 * inline QR data. This does not confirm settlement; only the authenticated
 * webhook flow may transition a CGS payment to PAID.
 */
export async function createTrakteerPayment(
  creatorId: string,
  paymentMethod: string,
  quantity: number,
  config: TrakteerCreatePaymentConfig = {},
  options: TrakteerRequestOptions = {},
): Promise<TrakteerCreatePaymentResult> {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new Error(`Payment quantity must be a positive whole number of units, received ${quantity}`);
  }
  const fetcher = options.fetch ?? globalThis.fetch;
  const methods = await getTrakteerPaymentMethods({ fetch: fetcher });
  const method = methods[paymentMethod];
  if (!method) throw new Error('Invalid payment method');
  if (method.status !== 'available' || method.login_required) {
    throw new Error('Payment method not supported');
  }
  // Do not call creator/session endpoints for an upstream gateway whose Trakteer
  // session protocol is not implemented and verified by this client.
  if (method.gateway !== 'xendit' && method.gateway !== 'midtrans') {
    throw new Error('Payment method not supported');
  }

  const creator = await getTrakteerCreatorDetails(creatorId, { fetch: fetcher });
  const unitPrice = Number.parseFloat(creator.active_unit.data.price);
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new Error('Invalid unit price from Trakteer');
  if (method.min_price != null && quantity < method.min_price / unitPrice) {
    throw new Error(`Minimum donation for this method is Rp. ${method.min_price}`);
  }

  const payload = tipPayload(creatorId, paymentMethod, quantity, creator.active_unit.data.id, config);
  let url: URL;
  switch (method.gateway) {
    case 'xendit':
      url = await payWithXendit(fetcher, paymentMethod, payload, config);
      break;
    case 'midtrans':
      url = await payWithMidtrans(fetcher, paymentMethod, payload);
      break;
    default:
      throw new Error('Payment method not supported');
  }

  // QR scraping is optional; a successful order should still be returned if
  // the hosted page markup changes or cannot be read.
  const qrString = await readQrString(url, fetcher).catch(() => undefined);
  return qrString ? { qrString, url } : { url };
}
