import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SupportAvailability from '../../src/client/SupportAvailability';

describe('public Support availability section', () => {
  it('shows Trakteer as the only active connector and labels other connectors unavailable', () => {
    const markup = renderToStaticMarkup(<SupportAvailability />);

    expect(markup).toContain('Konektor Bridge CGS Pay');
    expect(markup).toContain('Trakteer menjadi satu-satunya konektor yang aktif');
    expect(markup).toContain('src="/provider-logos/trakteer-logo.png"');
    expect(markup).toContain('QRIS tersedia');
    expect(markup).toContain('support-connector-status--active');
    expect(markup).toContain('Aktif</span>');
    expect(markup).toContain('Konektor lainnya');
    expect(markup).toContain('Belum tersedia');
    expect(markup).toContain('Tidak tersedia');
  });

  it('does not repeat a donation call to action or show planned provider brands', () => {
    const markup = renderToStaticMarkup(<SupportAvailability />);

    expect(markup).not.toContain('Dukung melalui Trakteer');
    expect(markup).not.toContain('support-checkout');
    expect(markup).not.toMatch(/Saweria|BagiBagi|SociaBuzz|Tako|Sangu|Jajanin|Treetmi/);
    expect(markup.match(/<img\b/g)).toHaveLength(1);
  });

  it('provides a public application directory area without exposing private configuration in the markup', () => {
    const markup = renderToStaticMarkup(<SupportAvailability />);

    expect(markup).toContain('Aplikasi terdaftar');
    expect(markup).toContain('aplikasi berstatus aktif yang terdaftar di Bridge CGS Pay');
    expect(markup).toContain('Memuat aplikasi terdaftar');
    expect(markup).not.toMatch(/webhook|secret|credential|prefix|settlement/i);
  });
});
