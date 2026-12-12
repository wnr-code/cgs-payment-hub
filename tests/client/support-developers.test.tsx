import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SupportDevelopers from '../../src/client/SupportDevelopers';

describe('public Support page copy', () => {
  it('uses customer-facing language and links the available Trakteer option to the payment form', () => {
    const markup = renderToStaticMarkup(<SupportDevelopers />);
    const visibleText = markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

    expect(markup).toContain('id="support-checkout"');
    expect(markup).toContain('href="#support-checkout"');
    expect(visibleText).toContain('Dukung pengembangan');
    expect(visibleText).toContain('Pusat Pengembang');
    expect(visibleText).toContain('Trakteer');
    expect(visibleText).toContain('Dukungan Pengembang');
    expect(visibleText).not.toMatch(/\b(?:payment intent|intent|webhook|settlement|payload|gateway|API|native|inline|PAID|Developer hub|Support Developers)\b/i);
  });
});
