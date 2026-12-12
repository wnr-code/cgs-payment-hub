import { describe, expect, it } from 'vitest';
import { withSecurityHeaders } from '../../src/worker/http';

describe('security headers', () => {
  it('keeps the default content policy self-only', () => {
    const response = withSecurityHeaders(new Response('page'));
    const policy = response.headers.get('content-security-policy') ?? '';
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("img-src 'self' data:");
    expect(policy).not.toContain('midtrans.com');
    expect(policy).not.toContain('saweria.co');
    expect(policy).not.toContain('bagibagi.co');
  });

  it('keeps public pages self-contained without provider scripts, frames, or remote image hosts', () => {
    const response = withSecurityHeaders(new Response('page'));
    const policy = response.headers.get('content-security-policy') ?? '';
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain("img-src 'self' data:");
    expect(policy).not.toContain('midtrans.com');
    expect(policy).not.toContain('saweria.co');
    expect(policy).not.toContain('frame-src');
  });
});
