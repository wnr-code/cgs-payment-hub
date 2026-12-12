import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SupportDevelopers from '../../src/client/SupportDevelopers';

describe('public Support page copy', () => {
  it('keeps the existing support checkout and presents connector status without a duplicate donation CTA', () => {
    const markup = renderToStaticMarkup(<SupportDevelopers />);
    const visibleText = markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

    expect(markup).toContain('id="support-checkout"');
    expect(markup).not.toContain('href="#support-checkout"');
    expect(visibleText).toContain('Dukung pengembangan');
    expect(visibleText).toContain('Pusat Pengembang');
    expect(visibleText).toContain('Konektor Bridge CGS Pay');
    expect(visibleText).toContain('Trakteer');
    expect(visibleText).toContain('Dalam rencana');
    expect(visibleText).toContain('Aplikasi terdaftar');
    expect(visibleText).toContain('Dukungan Pengembang');
    expect(visibleText).toContain('Bayar melalui QRIS');
    expect(markup).not.toContain('qris-brand-logo.webp');
    expect(visibleText).not.toMatch(/\b(?:payment intent|intent|webhook|settlement|payload|gateway|API|native|inline|PAID|Developer hub|Support Developers)\b/i);
  });

  it('uses a simulated payment flow instead of the animated Bridge logo in the hero visual', () => {
    const markup = renderToStaticMarkup(<SupportDevelopers />);
    const visualStart = markup.indexOf('<aside class="support-visual"');
    const visualEnd = markup.indexOf('</aside>', visualStart);
    const visualMarkup = markup.slice(visualStart, visualEnd);

    expect(visualStart).toBeGreaterThan(-1);
    expect(visualMarkup).toContain('support-flow-visual');
    expect(visualMarkup).toContain('SIMULASI');
    expect(visualMarkup).toContain('BRIDGE');
    expect(visualMarkup).toContain('Trakteer');
    expect(visualMarkup).toContain('QRIS');
    expect(visualMarkup).toContain('Konfirmasi kembali ke Bridge CGS Pay');
    expect(visualMarkup).not.toContain('<img');
    expect(visualMarkup).not.toContain('support-logo-fragment');
  });
});
