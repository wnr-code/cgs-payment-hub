import { describe, expect, it } from 'vitest';
import { getMidtransSnapCheckout, hasMidtransSnapClientKey } from '../../src/worker/midtrans-snap';

describe('Midtrans Snap popup configuration', () => {
  it('recognizes only well-formed public client keys for the correct environment', () => {
    expect(hasMidtransSnapClientKey('Mid-client-public_key_123', 'production')).toBe(true);
    expect(hasMidtransSnapClientKey('SB-Mid-client-public_key_123', 'sandbox')).toBe(true);
    expect(hasMidtransSnapClientKey('SB-Mid-client-public_key_123', 'production')).toBe(false);
    expect(hasMidtransSnapClientKey('server-key-should-not-be-used', 'production')).toBe(false);
  });

  it('extracts the token only from the exact matching Midtrans Snap redirection URL', () => {
    expect(getMidtransSnapCheckout(
      'https://app.midtrans.com/snap/v4/redirection/token_abc-123#/bank-transfer/other-va',
      'Mid-client-public_key_123',
    )).toEqual({
      token: 'token_abc-123',
      client_key: 'Mid-client-public_key_123',
      environment: 'production',
    });
    expect(getMidtransSnapCheckout(
      'https://app.sandbox.midtrans.com/snap/v4/redirection/sandbox-token',
      'SB-Mid-client-public_key_123',
    )).toEqual({
      token: 'sandbox-token',
      client_key: 'SB-Mid-client-public_key_123',
      environment: 'sandbox',
    });
  });

  it('rejects mismatched credentials, arbitrary hosts, URL credentials, query strings, and unexpected paths', () => {
    const key = 'Mid-client-public_key_123';
    expect(getMidtransSnapCheckout('https://app.midtrans.com/snap/v4/redirection/token', 'SB-Mid-client-public_key_123')).toBeNull();
    expect(getMidtransSnapCheckout('https://evil.example/snap/v4/redirection/token', key)).toBeNull();
    expect(getMidtransSnapCheckout('https://user@app.midtrans.com/snap/v4/redirection/token', key)).toBeNull();
    expect(getMidtransSnapCheckout('https://app.midtrans.com/snap/v4/redirection/token?next=https://evil.example', key)).toBeNull();
    expect(getMidtransSnapCheckout('https://app.midtrans.com/snap/v4/redirection/token/extra', key)).toBeNull();
    expect(getMidtransSnapCheckout('https://app.midtrans.com/snap/v4/redirection/%2F', key)).toBeNull();
  });
});
