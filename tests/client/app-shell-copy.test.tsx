import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import App from '../../src/client/App';

describe('dashboard shell copy', () => {
  const markup = renderToStaticMarkup(<App />);
  const visibleText = markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

  it('uses clear Indonesian labels for the main dashboard navigation', () => {
    expect(markup).toContain('aria-label="Modul utama"');
    expect(visibleText).toContain('MENU UTAMA');
    expect(visibleText).toContain('Zevo Pay');
    expect(visibleText).toContain('Daftar aplikasi');
    expect(visibleText).toContain('Webhook keluar');
    expect(visibleText).toContain('Operasional lanjutan');
  });

  it('keeps implementation-only infrastructure details out of the dashboard chrome', () => {
    expect(visibleText).not.toMatch(/Zevo Workspace|APPLICATION WORKSPACE|PRIMARY NAVIGATION|CLOUDFLARE EDGE|Worker Runtime|Cloudflare Workers/i);
    expect(visibleText).not.toContain('D1 / bin-pay');
    expect(visibleText).not.toContain('HMAC VERIFIED');
  });
});
