import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SupportDevelopers from '../../src/client/SupportDevelopers';

describe('public Support page copy', () => {
  it('keeps the existing support checkout and presents connector status without a duplicate donation CTA', () => {
    const markup = renderToStaticMarkup(<SupportDevelopers />);
    const visibleText = markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

    expect(markup).toContain('id="support-checkout"');
    expect(markup).toContain('data-theme="light"');
    expect(markup).toContain('class="theme-toggle"');
    expect(markup).toContain('aria-label="Mode gelap"');
    expect(markup).toContain('src="/zevo-wordmark.png"');
    expect(markup).not.toContain('href="#support-checkout"');
    expect(visibleText).toContain('Dukung pengembangan');
    expect(visibleText).toContain('Pusat Pengembang');
    expect(visibleText).toContain('Konektor Zevo Pay');
    expect(visibleText).toContain('Trakteer');
    expect(visibleText).toContain('Dalam rencana');
    expect(visibleText).toContain('Aplikasi terdaftar');
    expect(visibleText).toContain('Dukungan Pengembang');
    expect(visibleText).toContain('Bayar melalui QRIS');
    expect(markup).not.toContain('qris-brand-logo.webp');
    expect(visibleText).not.toMatch(/\b(?:payment intent|intent|webhook|settlement|payload|gateway|API|native|inline|PAID|Developer hub|Support Developers)\b/i);
  });

  it('shows Zevo Pay branding in the payment-flow illustration', () => {
    const markup = renderToStaticMarkup(<SupportDevelopers />);
    const visualStart = markup.indexOf('<aside class="support-visual"');
    const visualEnd = markup.indexOf('</aside>', visualStart);
    const visualMarkup = markup.slice(visualStart, visualEnd);

    expect(visualStart).toBeGreaterThan(-1);
    expect(visualMarkup).toContain('support-flow-visual');
    expect(visualMarkup).toContain('CONTOH ALUR');
    expect(visualMarkup).not.toContain('SIMULASI');
    expect(visualMarkup).toContain('Zevo');
    expect(visualMarkup).toContain('Trakteer');
    expect(visualMarkup).toContain('QRIS');
    expect(visualMarkup).toContain('Konfirmasi kembali ke Zevo Pay');
    expect(visualMarkup).toContain('src="/zevo-mark.svg"');
    expect(visualMarkup).not.toContain('support-logo-fragment');
  });
});
