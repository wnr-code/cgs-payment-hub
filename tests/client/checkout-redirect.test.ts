import { describe, expect, it } from 'vitest';
import { sanitizeCheckoutRedirectUrl } from '../../src/client/checkout-redirect';

describe('checkout handoff destinations', () => {
  it('allows only HTTPS Xendit and Midtrans hosts for partner checkout', () => {
    expect(sanitizeCheckoutRedirectUrl('https://checkout.xendit.co/sessions/session-1')).toBe('https://checkout.xendit.co/sessions/session-1');
    expect(sanitizeCheckoutRedirectUrl('https://app.midtrans.com/snap/v4/redirection/token')).toBe('https://app.midtrans.com/snap/v4/redirection/token');
    expect(sanitizeCheckoutRedirectUrl('https://app.sandbox.midtrans.com/snap/v4/redirection/token')).toBe('https://app.sandbox.midtrans.com/snap/v4/redirection/token');
    expect(sanitizeCheckoutRedirectUrl('https://evil.example/collect')).toBeNull();
    expect(sanitizeCheckoutRedirectUrl('http://app.midtrans.com/snap/token')).toBeNull();
    expect(sanitizeCheckoutRedirectUrl('https://user@app.midtrans.com/snap/token')).toBeNull();
    expect(sanitizeCheckoutRedirectUrl('https://app.midtrans.com:8443/snap/token')).toBeNull();
  });

  it('allows only the exact Trakteer payment-status path for Support handoffs', () => {
    expect(sanitizeCheckoutRedirectUrl('https://trakteer.id/payment-status/order-123', true))
      .toBe('https://trakteer.id/payment-status/order-123');
    expect(sanitizeCheckoutRedirectUrl('https://trakteer.id/payment-status/order-123'))
      .toBeNull();
    expect(sanitizeCheckoutRedirectUrl('https://trakteer.id/redirect?next=https://evil.example', true))
      .toBeNull();
    expect(sanitizeCheckoutRedirectUrl('https://trakteer.id/payment-status/order-123?next=https://evil.example', true))
      .toBeNull();
  });
});
