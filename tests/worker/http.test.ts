import { describe, expect, it } from 'vitest';
import { withSecurityHeaders } from '../../src/worker/http';

describe('checkout security headers', () => {
  it('keeps the default content policy self-only', () => {
    const response = withSecurityHeaders(new Response('page'));
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(response.headers.get('content-security-policy')).not.toContain('midtrans.com');
  });

  it('keeps checkout pages self-only without provider scripts, frames, or a client key', () => {
    const response = withSecurityHeaders(new Response('page'));
    const policy = response.headers.get('content-security-policy') ?? '';
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain('midtrans.com');
    expect(policy).not.toContain('frame-src');
  });

  it('allows only roadmap logo image hosts on the public Support page', () => {
    const supportPolicy = withSecurityHeaders(new Response('page'), '/support-developers.html')
      .headers.get('content-security-policy') ?? '';
    const otherPagePolicy = withSecurityHeaders(new Response('page'), '/cgs_payment_hub.html')
      .headers.get('content-security-policy') ?? '';

    expect(supportPolicy).toContain('img-src \'self\' data: https://saweria.co https://bagibagi.co https://storage.sociabuzz.com https://tako.id https://sangu.id https://t0.gstatic.com;');
    expect(supportPolicy).not.toContain('https://jajanin.id');
    expect(supportPolicy).not.toContain('https://treetmi.id');
    expect(supportPolicy).toContain("script-src 'self'");
    expect(supportPolicy).toContain("connect-src 'self'");
    expect(supportPolicy).not.toContain('frame-src');
    expect(otherPagePolicy).toContain("img-src 'self' data:");
    expect(otherPagePolicy).not.toContain('saweria.co');
  });
});
