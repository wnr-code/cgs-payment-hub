export type MidtransSnapEnvironment = 'production' | 'sandbox';

export interface MidtransSnapCheckout {
  token: string;
  client_key: string;
  environment: MidtransSnapEnvironment;
}

const MIDTRANS_HOST_ENVIRONMENTS = new Map<string, MidtransSnapEnvironment>([
  ['app.midtrans.com', 'production'],
  ['app.sandbox.midtrans.com', 'sandbox'],
]);

function clientKeyEnvironment(value: unknown): MidtransSnapEnvironment | null {
  if (typeof value !== 'string') return null;
  const clientKey = value.trim();
  if (/^Mid-client-[A-Za-z0-9_-]{1,128}$/.test(clientKey)) return 'production';
  if (/^SB-Mid-client-[A-Za-z0-9_-]{1,128}$/.test(clientKey)) return 'sandbox';
  return null;
}

export function hasMidtransSnapClientKey(value: unknown, environment?: MidtransSnapEnvironment): boolean {
  const keyEnvironment = clientKeyEnvironment(value);
  return keyEnvironment !== null && (!environment || keyEnvironment === environment);
}

/**
 * Convert only an exact, previously validated Midtrans Snap redirection URL
 * into the public token/client-key pair required by Midtrans Snap.js. A Snap
 * token is exposed only on its existing one-time, tokenized checkout route.
 */
export function getMidtransSnapCheckout(
  checkoutUrl: unknown,
  clientKeyValue: unknown,
): MidtransSnapCheckout | null {
  if (typeof checkoutUrl !== 'string' || checkoutUrl.length > 2048 || typeof clientKeyValue !== 'string') return null;

  let url: URL;
  try {
    url = new URL(checkoutUrl);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search) return null;
  const environment = MIDTRANS_HOST_ENVIRONMENTS.get(url.hostname);
  if (!environment || !hasMidtransSnapClientKey(clientKeyValue, environment)) return null;

  const match = url.pathname.match(/^\/snap\/v4\/redirection\/([A-Za-z0-9_-]{1,256})$/);
  if (!match) return null;

  return {
    token: match[1],
    client_key: clientKeyValue.trim(),
    environment,
  };
}
