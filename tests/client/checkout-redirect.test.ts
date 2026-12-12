import { describe, expect, it } from 'vitest';
import { sanitizeCheckoutRedirectUrl } from '../../src/client/checkout-redirect';

describe('checkout destination allowlist', () => {
  it('allows only HTTPS URLs on the exact Xendit and Midtrans gateway hosts', () => {
    expect(sanitizeCheckoutRedirectUrl('https://checkout.xendit.co/sessions/session-1'))
      .toBe('https://checkout.xendit.co/sessions/session-1');
    expect(sanitizeCheckoutRedirectUrl('https://app.midtrans.com/snap/v4/redirection/token'))
      .toBe('https://app.midtrans.com/snap/v4/redirection/token');
    expect(sanitizeCheckoutRedirectUrl('https://app.sandbox.midtrans.com/snap/v4/redirection/token'))
      .toBe('https://app.sandbox.midtrans.com/snap/v4/redirection/token');
    expect(sanitizeCheckoutRedirectUrl('https://evil.example/collect')).toBeNull();
    expect(sanitizeCheckoutRedirectUrl('https://trakteer.id/payment-status/order-123')).toBeNull();
    expect(sanitizeCheckoutRedirectUrl('http://app.midtrans.com/snap/token')).toBeNull();
    expect(sanitizeCheckoutRedirectUrl('https://user@app.midtrans.com/snap/token')).toBeNull();
    expect(sanitizeCheckoutRedirectUrl('https://app.midtrans.com:8443/snap/token')).toBeNull();
  });
});
