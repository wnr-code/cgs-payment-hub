import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PaymentMethodLogo, PaymentMethodName } from '../../src/client/payment-method-brand';

const brandStyles = readFileSync(new URL('../../src/client/payment-method-brand.css', import.meta.url), 'utf8');

describe('QRIS payment method branding', () => {
  it('uses the supplied logo for standalone method marks and accessible method names', () => {
    const logoMarkup = renderToStaticMarkup(<PaymentMethodLogo methodId="midtrans-qris" label="QRIS" />);
    const nameMarkup = renderToStaticMarkup(<PaymentMethodName methodId="midtrans-qris" label="QRIS" />);

    expect(logoMarkup).toContain('src="/qris-brand-logo.webp"');
    expect(nameMarkup).toContain('src="/qris-brand-logo.webp"');
    expect(nameMarkup).toContain('role="img" aria-label="QRIS"');
    expect(nameMarkup).not.toContain('>QRIS</span>');
  });

  it('keeps QRIS logos transparent without a white tile background', () => {
    expect(brandStyles).toMatch(/\.payment-method-name--qris\s*\{[^}]*background:\s*transparent;/s);
    expect(brandStyles).toMatch(/\.payment-method-logo--qris\s*\{[^}]*background:\s*transparent;/s);
  });

  it('keeps non-QRIS method names as readable text', () => {
    const markup = renderToStaticMarkup(<PaymentMethodName methodId="dana" label="DANA" />);

    expect(markup).toContain('>DANA</span>');
    expect(markup).not.toContain('qris-brand-logo.webp');
  });
});
