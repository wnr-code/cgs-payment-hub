import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SupportProviderTeasers from '../../src/client/SupportProviderTeasers';
import { supportProviderTeasers } from '../../src/client/support-provider-teasers';

describe('public Support provider teaser', () => {
  it('lists the roadmap candidates with HTTPS marks hosted by their own sites', () => {
    expect(supportProviderTeasers.map(({ name }) => name)).toEqual([
      'Saweria', 'BagiBagi', 'SociaBuzz', 'Tako', 'Sangu', 'Jajanin', 'Treetmi',
    ]);
    expect(new Set(supportProviderTeasers.map(({ id }) => id)).size).toBe(supportProviderTeasers.length);

    for (const provider of supportProviderTeasers) {
      const markUrl = new URL(provider.markUrl);
      expect(markUrl.protocol, provider.name).toBe('https:');
      expect(markUrl.hostname, provider.name).toBe(provider.markHost);
    }
  });

  it('is a non-interactive roadmap preview and states that alternatives are unavailable', () => {
    const markup = renderToStaticMarkup(<SupportProviderTeasers />);
    expect(markup.match(/<article\b/g)).toHaveLength(7);
    expect(markup).toContain('Segera hadir');
    expect(markup).toContain('Belum tersedia');
    expect(markup).toContain('bukan integrasi aktif');
    expect(markup).toContain('@lanteraku');
    expect(markup).not.toMatch(/<(?:a|button)\b/);
  });
});
