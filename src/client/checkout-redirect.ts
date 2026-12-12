const TRUSTED_EXTERNAL_CHECKOUT_HOSTS = new Set(['checkout.xendit.co', 'app.midtrans.com', 'app.sandbox.midtrans.com']);

export function sanitizeCheckoutRedirectUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return TRUSTED_EXTERNAL_CHECKOUT_HOSTS.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}
