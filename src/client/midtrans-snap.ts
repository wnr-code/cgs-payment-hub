export type MidtransSnapEnvironment = 'production' | 'sandbox';

export interface MidtransSnapCallbacks {
  onSuccess?: (result: unknown) => void;
  onPending?: (result: unknown) => void;
  onError?: (result: unknown) => void;
  onClose?: () => void;
}

export interface MidtransSnapApi {
  pay(token: string, callbacks?: MidtransSnapCallbacks): void;
}

export interface MidtransSnapCheckout {
  token: string;
  client_key: string;
  environment: MidtransSnapEnvironment;
}

declare global {
  interface Window {
    snap?: MidtransSnapApi;
  }
}

const pendingLoads = new Map<string, Promise<MidtransSnapApi>>();

function isValidClientKey(clientKey: string, environment: MidtransSnapEnvironment): boolean {
  const expectedPrefix = environment === 'sandbox' ? 'SB-Mid-client-' : 'Mid-client-';
  const actualPrefix = environment === 'sandbox' && clientKey.startsWith('SB-Mid-client-')
    ? 'SB-Mid-client-'
    : clientKey.startsWith('Mid-client-')
      ? 'Mid-client-'
      : '';
  return actualPrefix === expectedPrefix && /^[A-Za-z0-9_-]{1,128}$/.test(clientKey.slice(expectedPrefix.length));
}

export function loadMidtransSnap(checkout: MidtransSnapCheckout): Promise<MidtransSnapApi> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Midtrans Snap hanya dapat dimuat di browser.'));
  }
  if (!isValidClientKey(checkout.client_key, checkout.environment) || !/^[A-Za-z0-9_-]{1,256}$/.test(checkout.token)) {
    return Promise.reject(new Error('Konfigurasi checkout Snap tidak valid.'));
  }
  if (window.snap?.pay) return Promise.resolve(window.snap);

  const cacheKey = `${checkout.environment}:${checkout.client_key}`;
  const existingLoad = pendingLoads.get(cacheKey);
  if (existingLoad) return existingLoad;

  const appHost = checkout.environment === 'sandbox' ? 'app.sandbox.midtrans.com' : 'app.midtrans.com';
  const scriptUrl = `https://${appHost}/snap/snap.js`;
  const script = document.createElement('script');
  script.src = scriptUrl;
  script.async = true;
  script.setAttribute('data-client-key', checkout.client_key);
  script.dataset.cgsMidtransSnap = cacheKey;

  const load = new Promise<MidtransSnapApi>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      script.remove();
      reject(new Error('Waktu tunggu Midtrans Snap habis.'));
    }, 15_000);

    script.onload = () => {
      window.clearTimeout(timeout);
      if (window.snap?.pay) resolve(window.snap);
      else reject(new Error('Midtrans Snap berhasil dimuat tetapi fungsi pembayaran tidak tersedia.'));
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error('Midtrans Snap tidak dapat dimuat.'));
    };
    document.head.append(script);
  }).catch((error: unknown) => {
    pendingLoads.delete(cacheKey);
    throw error;
  });

  pendingLoads.set(cacheKey, load);
  return load;
}
