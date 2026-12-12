import { describe, expect, it } from 'vitest';
import { getPaymentMethodBrand } from '../../src/client/payment-method-brand';

describe('payment method brand marks', () => {
  it.each([
    [{ id: 'midtrans-qris', label: 'QRIS' }, { key: 'qris', wordmark: 'QRIS' }],
    [{ id: 'gopay', label: 'GoPay' }, { key: 'gopay', wordmark: 'GoPay' }],
    [{ id: 'shopeepay', label: 'ShopeePay' }, { key: 'shopeepay', wordmark: 'ShopeePay' }],
    [{ id: 'ovo', label: 'OVO' }, { key: 'ovo', wordmark: 'OVO' }],
    [{ id: 'dana', label: 'DANA' }, { key: 'dana', wordmark: 'DANA' }],
    [{ id: 'bca_va', label: 'BCA Virtual Account', groupLabel: 'Virtual Account' }, { key: 'bca', wordmark: 'BCA' }],
    [{ id: 'bank_transfer', label: 'Bank Transfer', groupLabel: 'Bank Transfer' }, { key: 'bank-transfer', wordmark: 'BANK' }],
  ])('renders a distinct brand mark for %o', (source, expected) => {
    expect(getPaymentMethodBrand(source)).toEqual(expected);
  });
});
