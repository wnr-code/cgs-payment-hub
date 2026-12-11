import { describe, expect, it } from 'vitest';
import { constantTimeEqual, constantTimeHexEqual, deriveCheckoutToken, encryptSecret, decryptSecret, hmacHex, sha256Hex } from '../../src/worker/crypto';
import { validateApplicationWebsiteUrl, validateMetadata, validateReturnUrl, validateWebhookUrl } from '../../src/worker/validation';

const encryptionKey = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));

describe('cryptographic helpers', () => {
  it('hashes and signs values deterministically', async () => {
    expect(await sha256Hex('cgs')).toBe('80334a99fef69b7d295484060c46894ec431be2e1959e3c753d1e589105f01a3');
    const signature = await hmacHex('x'.repeat(32), 'body');
    expect(signature).toMatch(/^[a-f0-9]{64}$/);
    expect(constantTimeHexEqual(signature, signature.toUpperCase())).toBe(true);
    expect(constantTimeHexEqual(signature, 'z'.repeat(64))).toBe(false);
    expect(constantTimeEqual('secret', 'secret')).toBe(true);
    expect(constantTimeEqual('secret', 'secrets')).toBe(false);
  });

  it('derives stable checkout tokens and encrypts secrets at rest', async () => {
    const first = await deriveCheckoutToken('pay_test', 's'.repeat(32));
    expect(first).toBe(await deriveCheckoutToken('pay_test', 's'.repeat(32)));
    expect(first).not.toBe(await deriveCheckoutToken('pay_test', 't'.repeat(32)));
    const ciphertext = await encryptSecret('trakteer-webhook-secret', encryptionKey);
    expect(ciphertext).not.toContain('trakteer-webhook-secret');
    expect(await decryptSecret(ciphertext, encryptionKey)).toBe('trakteer-webhook-secret');
  });
});

describe('metadata validation', () => {
  it('enforces the 4 KB limit using UTF-8 bytes rather than UTF-16 code units', () => {
    const metadata = { note: '😀'.repeat(1024) };
    expect(JSON.stringify(metadata).length).toBeLessThan(4096);
    expect(() => validateMetadata(metadata)).toThrow(/metadata maksimal 4 KB/);
    expect(validateMetadata({ note: 'plain text' })).toEqual({ note: 'plain text' });
  });
});

describe('webhook and return URL validation', () => {
  it('accepts HTTPS public webhook endpoints only', () => {
    expect(validateWebhookUrl('https://quran.cgs.my.id/api/payment')).toBe('https://quran.cgs.my.id/api/payment');
    expect(() => validateWebhookUrl('http://quran.cgs.my.id/hook')).toThrow();
    expect(() => validateWebhookUrl('https://127.0.0.1/hook')).toThrow();
    expect(() => validateWebhookUrl('https://localhost./hook')).toThrow();
    expect(() => validateWebhookUrl('https://example.com@evil.test/hook')).toThrow();
  });

  it('allows an HTTPS app return URL but blocks local and private destinations', () => {
    expect(validateReturnUrl('https://quran.cgs.my.id/payment-return?order=123')).toBe('https://quran.cgs.my.id/payment-return?order=123');
    expect(() => validateReturnUrl('http://quran.cgs.my.id/return')).toThrow();
    expect(() => validateReturnUrl('https://localhost./return')).toThrow();
    expect(() => validateReturnUrl('https://192.168.1.5/return')).toThrow();
    expect(() => validateReturnUrl('https://user:password@example.com/return')).toThrow();
  });

  it('normalizes an optional public website URL to HTTPS origin only', () => {
    expect(validateApplicationWebsiteUrl('')).toBeNull();
    expect(validateApplicationWebsiteUrl('https://quran.example.id/app/home?x=1')).toBe('https://quran.example.id');
    expect(() => validateApplicationWebsiteUrl('http://quran.example.id')).toThrow();
    expect(() => validateApplicationWebsiteUrl('https://127.0.0.1')).toThrow();
    expect(() => validateApplicationWebsiteUrl('https://100.64.0.1')).toThrow();
    expect(() => validateApplicationWebsiteUrl('https://quran.example.id:8443')).toThrow();
    expect(() => validateApplicationWebsiteUrl('https://user:password@example.id')).toThrow();
    expect(() => validateApplicationWebsiteUrl('https://internal.example.local')).toThrow();
  });
});
