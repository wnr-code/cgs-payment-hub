import { describe, expect, it } from 'vitest';
import { isQrisPaymentMethod, paymentMethodCategoryLabel } from '../../src/client/payment-method-labels';

describe('public payment-method labels', () => {
  it('recognizes both legacy and gateway-prefixed QRIS ids', () => {
    expect(isQrisPaymentMethod({ id: 'qris', label: 'QRIS' })).toBe(true);
    expect(isQrisPaymentMethod({ id: 'midtrans-qris', label: 'QRIS' })).toBe(true);
    expect(paymentMethodCategoryLabel({ id: 'midtrans-qris', label: 'QRIS', group_label: 'E-wallet and QRIS' })).toBe('QRIS');
  });

  it('uses the upstream method group instead of labeling every other method NON-QRIS', () => {
    expect(paymentMethodCategoryLabel({ id: 'gopay', label: 'GoPay', group_label: 'E-wallet' })).toBe('Dompet digital');
    expect(paymentMethodCategoryLabel({ id: 'gopay', label: 'GoPay', group_label: 'E-wallet and QRIS' })).toBe('Dompet digital');
    expect(paymentMethodCategoryLabel({ id: 'va-bni', label: 'BNI VA', group_label: 'Virtual Account' })).toBe('Virtual account');
  });

  it('uses a neutral fallback when the upstream group is absent', () => {
    expect(paymentMethodCategoryLabel({ id: 'some-method', label: 'Some method' })).toBe('Metode lain');
  });
});
