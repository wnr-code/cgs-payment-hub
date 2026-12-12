import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PaymentMethodCopy, PaymentMethodLogo, PaymentMethodName } from '../../src/client/payment-method-brand';

describe('QRIS payment method branding', () => {
  it('uses the supplied logo for both compact marks and inline method names', () => {
    const logoMarkup = renderToStaticMarkup(<PaymentMethodLogo methodId="midtrans-qris" label="QRIS" />);
    const nameMarkup = renderToStaticMarkup(<PaymentMethodName methodId="midtrans-qris" label="QRIS" />);

    expect(logoMarkup).toContain('src="/qris-brand-logo.webp"');
    expect(nameMarkup).toContain('src="/qris-brand-logo.webp"');
    expect(nameMarkup).toContain('role="img" aria-label="QRIS"');
    expect(nameMarkup).not.toContain('>QRIS</span>');
  });

  it('replaces QRIS mentions in UI copy with the accessible inline logo', () => {
    const markup = renderToStaticMarkup(<p><PaymentMethodCopy text="Pindai QRIS atau qris untuk membayar." /></p>);

    expect(markup.match(/src="\/qris-brand-logo.webp"/g)).toHaveLength(2);
    expect(markup.match(/aria-label="QRIS"/g)).toHaveLength(2);
    expect(markup).toContain('Pindai ');
    expect(markup).toContain(' atau ');
    expect(markup).toContain(' untuk membayar.');
    expect(markup).not.toContain('>QRIS<');
  });

  it('keeps non-QRIS method names as readable text', () => {
    const markup = renderToStaticMarkup(<PaymentMethodName methodId="dana" label="DANA" />);

    expect(markup).toContain('>DANA</span>');
    expect(markup).not.toContain('qris-brand-logo.webp');
  });
});
