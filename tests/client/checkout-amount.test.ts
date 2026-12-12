import { describe, expect, it } from 'vitest';
import { resolveCheckoutAmount } from '../../src/client/checkout-amount';

describe('checkout amount display', () => {
  it('uses the QR amount and suppresses Trakteer preview when their totals disagree', () => {
    expect(resolveCheckoutAmount({
      payment_method: 'midtrans-qris',
      payment_method_label: 'QRIS',
      total_price: 2016,
      qr_amount: 2117,
      qr_string: 'encoded-qr',
    }, 2000)).toEqual({
      amount: 2117,
      label: 'Nominal tertanam di QRIS',
      source: 'qr',
      showTrakteerPreview: false,
      qrDifference: 117,
    });
  });

  it('labels inline QR amounts with the selected non-QRIS method', () => {
    expect(resolveCheckoutAmount({
      payment_method: 'gopay',
      payment_method_label: 'GoPay',
      qr_amount: 5000,
      qr_string: 'encoded-gopay-qr',
    }, 5000)).toMatchObject({
      amount: 5000,
      label: 'Nominal tertanam di QR GoPay',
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
      showTrakteerPreview: true,
      qrDifference: null,
    });
  });

  it('uses the transaction amount instead of a stale gateway estimate when requested', () => {
    expect(resolveCheckoutAmount({
      payment_method: 'bri_va',
      payment_method_label: 'BRI VA',
      total_price: 14_000,
      qr_amount: null,
      qr_string: null,
    }, 10_000, { useTotalPriceEstimate: false })).toEqual({
      amount: 10_000,
      label: 'Nominal pembayaran',
      source: 'transaction',
      showTrakteerPreview: false,
      qrDifference: null,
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
      showTrakteerPreview: false,
      qrDifference: null,
    });
  });
});
