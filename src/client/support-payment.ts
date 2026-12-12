export interface CreateSupportPaymentResponse {
  amount?: number;
  requested_amount?: number;
  checkout_url?: string;
  provider_checkout_ready?: boolean;
  payment_instructions?: {
    payment_method?: string;
    payment_method_label?: string;
    qr_string?: string | null;
    checkout_url?: string | null;
  } | null;
  status?: string;
  error?: { message?: string };
}

export interface SupportPaymentFields {
  phone?: string;
  cashtag?: string;
}

export interface SupportPaymentIntentResult {
  response: Response;
  payload: CreateSupportPaymentResponse;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds));
}

/**
 * Reuse the same idempotency key while recovering an in-flight intent. The
 * Worker returns HTTP 202 when another request is still creating that intent.
 */
export async function createSupportPaymentIntent(
  amount: number,
  paymentMethod: string,
  idempotencyKey: string,
  paymentFields: SupportPaymentFields = {},
  fetcher: typeof fetch = fetch,
): Promise<SupportPaymentIntentResult> {
  const requestInit: RequestInit = {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': idempotencyKey,
    },
    body: JSON.stringify({ amount, currency: 'IDR', payment_method: paymentMethod, ...paymentFields }),
  };

  let response = await fetcher('/api/v1/public/support/payments', requestInit);
  let payload = await response.json() as CreateSupportPaymentResponse;
  for (let retry = 0; response.status === 202 && retry < 2; retry += 1) {
    await delay(500 * (retry + 1));
    response = await fetcher('/api/v1/public/support/payments', requestInit);
    payload = await response.json() as CreateSupportPaymentResponse;
  }

  return { response, payload };
}
