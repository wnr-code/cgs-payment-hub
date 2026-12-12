import { describe, expect, it } from 'vitest';
import { withSecurityHeaders } from '../../src/worker/http';

describe('checkout security headers', () => {
  it('keeps the default content policy self-only', () => {
    const response = withSecurityHeaders(new Response('page'));
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(response.headers.get('content-security-policy')).not.toContain('midtrans.com');
  });

  it('keeps checkout pages self-only without Midtrans Snap.js, frames, or a client key', () => {
    const response = withSecurityHeaders(new Response('page'));
    const policy = response.headers.get('content-security-policy') ?? '';
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain('midtrans.com');
    expect(policy).not.toContain('frame-src');
  });
});
