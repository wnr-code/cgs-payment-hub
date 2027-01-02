export interface Env {
  'bin-pay': D1Database;
  ASSETS: Fetcher;
  CINVO_CALLBACK_SERVICE?: Fetcher;
  CINVO_CALLBACK_APP_ID?: string;
  PUBLIC_BASE_URL?: string;
  /** Comma- or newline-separated additional HTTPS origins that serve this Worker. */
  PUBLIC_BASE_URLS?: string;
  ENVIRONMENT?: string;
  ADMIN_API_KEY?: string;
  CHECKOUT_TOKEN_SECRET?: string;
  CREDENTIALS_ENCRYPTION_KEY?: string;
  TRAKTEER_WEBHOOK_TOKEN?: string;
  /** WNR Central Report Relay app key (Cloudflare Worker secret; never expose client-side). */
  LAPORAN_APIKEY?: string;
  /** Registered WNR Central Report Relay app ID; keep it server-side, never in browser code. */
  LAPORAN_APP_ID?: string;
  TWA_ANDROID_PACKAGE_NAME?: string;
  /** Comma- or newline-separated SHA-256 certificate fingerprints. */
  TWA_ANDROID_SHA256_CERT_FINGERPRINTS?: string;
}

export interface AppAuth {
  appId: string;
  appName: string;
  credentialId: string;
  environment: 'live' | 'sandbox';
  rotationPending?: boolean;
  rotationConfirmedAt?: string | null;
}

export interface AdminAuth {
  id: string;
  displayName: string;
}

export interface PaymentRow {
  id: string;
  order_id: string;
  app_id: string;
  reference_code: string;
  amount: number;
  requested_amount?: number | null;
  currency: string;
  status: string;
  cancelled_at?: string | null;
  checkout_token_hash: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  provider_reference: string | null;
  instructions_json: string | null;
  order_description: string | null;
  external_reference: string | null;
  app_name: string;
  app_environment?: 'live' | 'sandbox' | string;
  app_webhook_url?: string | null;
  app_webhook_secret_ciphertext?: string;
  return_url?: string | null;
}

export interface WebhookEventPayload {
  id: string;
  event: string;
  data: {
    payment_id?: string;
    order_id?: string;
    app_id?: string;
    reference_code?: string;
    external_reference?: string;
    provider?: string;
    payment_method?: string;
    gateway?: string;
    provider_reference: string;
    amount: number;
    requested_amount?: number;
    currency: string;
    status: string;
    paid_at?: string;
    paid_at_source?: 'provider_paid_at' | 'provider_created_at' | 'received_at';
    environment?: 'live' | 'sandbox';
    test_mode?: boolean;
  };
}
