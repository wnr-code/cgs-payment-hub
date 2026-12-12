import { describe, expect, it } from 'vitest';
import { withSecurityHeaders } from '../../src/worker/http';

describe('checkout security headers', () => {
  it('keeps the default content policy self-only', () => {
    const response = withSecurityHeaders(new Response('page'));
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(response.headers.get('content-security-policy')).not.toContain('midtrans.com');
  });

  it('allows only the selected Midtrans Snap environment on a configured checkout page', () => {
    const production = withSecurityHeaders(new Response('page'), 'production');
    const productionPolicy = production.headers.get('content-security-policy') ?? '';
    expect(productionPolicy).toContain('https://app.midtrans.com');
    expect(productionPolicy).toContain('https://api.midtrans.com');
    expect(productionPolicy).not.toContain('sandbox.midtrans.com');
    expect(productionPolicy).toContain('frame-ancestors \'none\'');

    const sandbox = withSecurityHeaders(new Response('page'), 'sandbox');
    const sandboxPolicy = sandbox.headers.get('content-security-policy') ?? '';
    expect(sandboxPolicy).toContain('https://app.sandbox.midtrans.com');
    expect(sandboxPolicy).toContain('https://api.sandbox.midtrans.com');
    expect(sandboxPolicy).not.toContain('https://app.midtrans.com');
  });
});
