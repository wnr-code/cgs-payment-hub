import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SupportProviderTeasers from '../../src/client/SupportProviderTeasers';
import { supportProviderTeasers } from '../../src/client/support-provider-teasers';

describe('public Support provider section', () => {
  it('uses the user-supplied Jajanin image and the local Treetmi image', () => {
    expect(supportProviderTeasers.map(({ name }) => name)).toEqual([
      'Saweria', 'BagiBagi', 'SociaBuzz', 'Tako', 'Sangu', 'Jajanin', 'Treetmi',
    ]);
    expect(new Set(supportProviderTeasers.map(({ id }) => id)).size).toBe(supportProviderTeasers.length);

    const supportOrigin = new URL('https://support.example.test');
    for (const provider of supportProviderTeasers) {
      const markUrl = new URL(provider.markUrl, supportOrigin);
      if (provider.markHost === 'self') {
        expect(markUrl.origin, provider.name).toBe(supportOrigin.origin);
      } else {
        expect(markUrl.protocol, provider.name).toBe('https:');
        expect(markUrl.hostname, provider.name).toBe(provider.markHost);
      }
    }

    expect(supportProviderTeasers.find(({ id }) => id === 'jajanin')?.markUrl).toBe(
      'https://t0.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://jajanin.id&size=256',
    );
    expect(supportProviderTeasers.find(({ id }) => id === 'treetmi')?.markUrl).toBe('/provider-logos/treetmi-logo.jpg');
  });

  it('shows Trakteer as available and marks other providers as planned and non-interactive', () => {
    const markup = renderToStaticMarkup(<SupportProviderTeasers />);
    expect(markup.match(/<article\b/g)).toHaveLength(supportProviderTeasers.length * 2 + 1);
    expect(markup).toContain('support-provider-track--left');
    expect(markup).toContain('support-provider-track--right');
    expect(markup).toContain('support-provider-set" role="list" aria-hidden="true"');
    expect(markup).toContain('src="/provider-logos/trakteer-logo.png"');
    expect(markup).toContain('Trakteer');
    expect(markup).toContain('QRIS · @lanteraku');
    expect(markup).toContain('Tersedia');
    expect(markup.match(/>Dalam rencana<\/span>/g)).toHaveLength(supportProviderTeasers.length * 2);
    expect(markup).not.toContain('Belum tersedia');
    expect(markup).toContain('masih dalam rencana');
    for (const provider of supportProviderTeasers) {
      expect(markup).toContain(provider.description);
      expect(provider.description.length).toBeLessThan(100);
    }
    expect(markup).toContain('href="#support-checkout"');

    const lanesStart = markup.indexOf('class="support-provider-lanes"');
    const noteStart = markup.indexOf('class="support-provider-note"', lanesStart);
    const lanesMarkup = markup.slice(lanesStart, noteStart);
    expect(lanesMarkup).not.toMatch(/<(?:a|button)\b/);
    expect(markup).not.toMatch(/\b(?:roadmap|integrasi|intent|webhook|settlement|payload|gateway)\b/i);
  });
});
