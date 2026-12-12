import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PaymentMethodLogo, PaymentMethodName } from '../../src/client/payment-method-brand';

const brandStyles = readFileSync(new URL('../../src/client/payment-method-brand.css', import.meta.url), 'utf8');

describe('QRIS payment method branding', () => {
  it('renders light- and dark-theme logo variants for method marks and accessible names', () => {
    const logoMarkup = renderToStaticMarkup(<PaymentMethodLogo methodId="midtrans-qris" label="QRIS" />);
    const nameMarkup = renderToStaticMarkup(<PaymentMethodName methodId="midtrans-qris" label="QRIS" />);

    for (const markup of [logoMarkup, nameMarkup]) {
      expect(markup).toContain('src="/qris-brand-logo.webp"');
      expect(markup).toContain('src="/qris-brand-logo-dark.webp"');
      expect(markup).toContain('payment-method-brand-image--light');
      expect(markup).toContain('payment-method-brand-image--dark');
    }
    expect(nameMarkup).toContain('role="img" aria-label="QRIS"');
    expect(nameMarkup).not.toContain('>QRIS</span>');
  });

  it('keeps QRIS logos transparent and selects a contrasting wordmark for each theme', () => {
    expect(brandStyles).toMatch(/\.payment-method-name--qris\s*\{[^}]*background:\s*transparent;/s);
    expect(brandStyles).toMatch(/\.payment-method-logo--qris\s*\{[^}]*background:\s*transparent;/s);
    expect(brandStyles).toMatch(/\.payment-method-brand-image--dark\s*\{\s*display:\s*block;/);
    expect(brandStyles).toMatch(/\.payment-method-brand-image--light\s*\{\s*display:\s*none;/);
    expect(brandStyles).toMatch(/\.app-shell\[data-theme="light"\]\s+\.payment-method-brand-image--dark\s*\{\s*display:\s*none;/);
    expect(brandStyles).toMatch(/\.app-shell\[data-theme="light"\]\s+\.payment-method-brand-image--light\s*\{\s*display:\s*block;/);
  });

  it('keeps non-QRIS method names as readable text', () => {
    const markup = renderToStaticMarkup(<PaymentMethodName methodId="dana" label="DANA" />);

    expect(markup).toContain('>DANA</span>');
    expect(markup).not.toContain('qris-brand-logo.webp');
    expect(markup).not.toContain('qris-brand-logo-dark.webp');
  });
});
