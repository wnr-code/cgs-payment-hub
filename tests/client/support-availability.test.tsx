import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SupportAvailability from '../../src/client/SupportAvailability';
import { supportProviderTeasers } from '../../src/client/support-provider-teasers';

describe('public Support availability section', () => {
  it('shows Trakteer as the only active connector', () => {
    const markup = renderToStaticMarkup(<SupportAvailability />);

    expect(markup).toContain('Konektor Bridge CGS Pay');
    expect(markup).toContain('Saat ini hanya Trakteer yang aktif dan dapat digunakan');
    expect(markup).toContain('src="/provider-logos/trakteer-logo.png"');
    expect(markup).toContain('aria-label="QRIS"');
    expect(markup).toContain('src="/qris-brand-logo.webp"');
    expect(markup).toContain('tersedia</p>');
    expect(markup).toContain('support-connector-status--active');
    expect(markup).toContain('Aktif</span>');
  });

  it('keeps every planned platform visible but clearly marks it unavailable and non-interactive', () => {
    const markup = renderToStaticMarkup(<SupportAvailability />);

    expect(markup).toContain('Platform dalam rencana');
    expect(markup).toContain('BELUM TERSEDIA DI CGS PAY');
    expect(markup).toContain('belum dapat dipilih atau digunakan sebagai konektor CGS Pay');
    expect(markup.match(/<article\b/g)).toHaveLength(supportProviderTeasers.length * 2);
    expect(markup.match(/>Dalam rencana<\/span>/g)).toHaveLength(supportProviderTeasers.length * 2);

    for (const provider of supportProviderTeasers) {
      expect(markup).toContain(provider.name);
      for (const descriptionPart of provider.description.split(/QRIS/gi)) {
        if (descriptionPart) expect(markup).toContain(descriptionPart);
      }
      expect(markup).toContain(provider.markUrl.replace(/&/g, '&amp;'));
    }

    const plannedStart = markup.indexOf('class="support-provider-lanes"');
    const plannedEnd = markup.indexOf('class="support-provider-note"', plannedStart);
    const plannedMarkup = markup.slice(plannedStart, plannedEnd);
    expect(plannedMarkup).not.toMatch(/<(?:a|button)\b/);
    expect(markup).not.toContain('href="#support-checkout"');
  });

  it('provides a public application directory without exposing private configuration in the markup', () => {
    const markup = renderToStaticMarkup(<SupportAvailability />);

    expect(markup).toContain('Aplikasi terdaftar');
    expect(markup).toContain('aplikasi berstatus aktif yang terdaftar di Bridge CGS Pay');
    expect(markup).toContain('Memuat aplikasi terdaftar');
    expect(markup).not.toMatch(/webhook|secret|credential|prefix|settlement/i);
  });
});
