const TRUSTED_EXTERNAL_CHECKOUT_HOSTS = new Set(['checkout.xendit.co', 'app.midtrans.com', 'app.sandbox.midtrans.com']);

/** Defense in depth: never render an arbitrary provider URL as a checkout link. */
export function sanitizeCheckoutRedirectUrl(value: unknown, publicSupport = false): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (TRUSTED_EXTERNAL_CHECKOUT_HOSTS.has(url.hostname)) return url.toString();
    if (publicSupport && url.hostname === 'trakteer.id' &&
        /^\/payment-status\/[A-Za-z0-9_-]{1,128}$/.test(url.pathname) && !url.search && !url.hash) {
      return url.toString();
    }
    return null;
  } catch {
    return null;
  }
}
