import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IntegrationGuide } from '../../src/client/IntegrationGuide';

describe('public developer integration guide', () => {
  const markup = renderToStaticMarkup(<IntegrationGuide onCopy={() => undefined} copied="" />);

  it('explains that registered client applications connect through their backend', () => {
    expect(markup).toContain('aplikasi yang terdaftar');
    expect(markup).toContain('Integrasi API Zevo Pay');
    expect(markup).toContain('https://pay.cgs.my.id');
    expect(markup).toContain('https://pay.zevo.biz.id');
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
    expect(markup).toContain('/api/v1/payments/{payment_id}/cancel');
    expect(markup).toContain('local_only');
    expect(markup).toContain('refund');
    expect(markup).toContain('payment.paid');
    expect(markup).toContain('Kegunaan:');
    expect(markup).toContain('stok/slot tidak lagi tersedia');
    expect(markup).toContain('Cron memeriksa setiap menit');
    expect(markup).toContain('status=PAID');
    expect(markup).toContain('amount_requires_rounding');
    expect(markup).toContain('total_price');
    expect(markup).toContain('X-CGS-Event-Id');
    expect(markup).toContain('HMAC-SHA256');
  });

  it('clarifies installation for the client website, PWA, APK, and TWA', () => {
    expect(markup).toContain('Instalasi website PWA, Android APK, dan TWA');
    expect(markup).toContain('PWA dipasang langsung dari website dan tidak memerlukan APK.');
    expect(markup).toContain('TWA memakai wrapper Android untuk website/PWA milik Anda—bukan untuk memasang Zevo Pay.');
    expect(markup).toContain('https://app.example.com/manifest.webmanifest');
    expect(markup).not.toContain('https://pay.cgs.my.id/manifest.webmanifest');
  });

  it('documents application credential separation and safe key rotation for existing apps', () => {
    expect(markup).toContain('CGS_APP_API_KEY');
    expect(markup).toContain('CGS_WH_SECRET');
    expect(markup).toContain('X-Webhook-Token');
    expect(markup).toContain('payment');
    expect(markup).toContain('PENDING');
    expect(markup).toContain('/api/v1/credentials/confirm-rotation');
    expect(markup).toContain('CGS_WH_SECRET_NEXT');
    expect(markup).toContain('CGS_WH_SECRET_PREVIOUS');
    expect(markup).toContain('Tes kandidat whSecret');
    expect(markup).toContain('X-CGS-Signature');
  });

  it('explains that sandbox uses separate test credentials and cannot settle live orders', () => {
    expect(markup).toContain('Mode uji (Sandbox) — tanpa transaksi uang nyata');
    expect(markup).toContain('CGS_TEST_APP_API_KEY');
    expect(markup).toContain('CGS_TEST_WH_SECRET');
    expect(markup).toContain('environment:');
    expect(markup).toContain('production tidak memuat test secret');
    expect(markup).toContain('MODE UJI');
  });

  it('does not expose implementation or provider details in the public API guide', () => {
    expect(markup).not.toMatch(/\bD1\b|Cloudflare|Trakteer|audit source code|source code klien/i);
  });
});
