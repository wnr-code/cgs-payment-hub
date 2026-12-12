import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IntegrationGuide } from '../../src/client/IntegrationGuide';

describe('public developer integration guide', () => {
  const markup = renderToStaticMarkup(<IntegrationGuide onCopy={() => undefined} copied="" />);

  it('explains that registered client applications connect through their backend', () => {
    expect(markup).toContain('aplikasi yang terdaftar');
    expect(markup).toContain('Kunci API hanya dipakai oleh backend');
    expect(markup).toContain('React, Flutter, APK, atau browser');
  });

  it('includes examples for the requested backend and client platforms', () => {
    for (const platform of [
      'Node.js · Backend',
      'Kotlin · Ktor backend',
      'React · Browser',
      'Android · Kotlin · Retrofit',
      'Flutter · Dart',
    ]) {
      expect(markup).toContain(platform);
    }
  });

  it('documents verified endpoints, rounding, status checks, and webhook handling', () => {
    expect(markup).toContain('/api/v1/payment-methods');
    expect(markup).toContain('/api/v1/payments/create');
    expect(markup).toContain('status=PAID');
    expect(markup).toContain('amount_requires_rounding');
    expect(markup).toContain('total_price');
    expect(markup).toContain('X-CGS-Event-Id');
    expect(markup).toContain('HMAC-SHA256');
  });

  it('clarifies installation for the client website, PWA, APK, and TWA', () => {
    expect(markup).toContain('Instalasi website PWA, Android APK, dan TWA');
    expect(markup).toContain('PWA dipasang langsung dari website dan tidak memerlukan APK.');
    expect(markup).toContain('TWA memakai wrapper Android untuk website/PWA milik Anda—bukan untuk memasang CGS Pay.');
    expect(markup).toContain('https://app.example.com/manifest.webmanifest');
    expect(markup).not.toContain('https://pay.cgs.my.id/manifest.webmanifest');
  });

  it('does not expose implementation or provider details in the public API guide', () => {
    expect(markup).not.toMatch(/\bD1\b|Cloudflare|Trakteer|audit source code|source code klien/i);
  });
});
