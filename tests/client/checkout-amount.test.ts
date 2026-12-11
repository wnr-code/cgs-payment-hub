import { describe, expect, it } from 'vitest';
import { resolveCheckoutAmount } from '../../src/client/checkout-amount';

describe('checkout amount display', () => {
  it('shows the amount encoded in QR above the Trakteer fee preview', () => {
    expect(resolveCheckoutAmount({
      total_price: 5040,
      qr_amount: 5292,
      qr_string: 'encoded-qr',
    }, 5040)).toEqual({
      amount: 5292,
      label: 'Nominal tertanam di QRIS',
      source: 'qr',
    });
  });

  it('falls back to the Trakteer estimate when the QR amount is unavailable', () => {
    expect(resolveCheckoutAmount({
      total_price: 5250,
      qr_amount: null,
      qr_string: 'static-qr',
    }, 5000)).toEqual({
      amount: 5250,
      label: 'Perkiraan total transfer',
      source: 'estimate',
    });
  });

  it('labels an unreadable QR amount as a transaction amount that must be checked', () => {
    expect(resolveCheckoutAmount({
      total_price: null,
      qr_amount: null,
      qr_string: 'static-qr',
    }, 5000)).toEqual({
      amount: 5000,
      label: 'Nominal transaksi · periksa saat scan',
      source: 'transaction',
    });
  });
});
