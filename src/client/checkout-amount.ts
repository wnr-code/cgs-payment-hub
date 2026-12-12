import { isQrisPaymentMethod } from './payment-method-labels';

export interface CheckoutAmountInstructions {
  payment_method?: string | null;
  payment_method_label?: string | null;
  qr_amount?: number | null;
  total_price?: number | null;
  qr_string?: string | null;
}

export interface CheckoutAmountDisplay {
  amount: number;
  label: string;
  source: 'qr' | 'estimate' | 'transaction';
  showTrakteerPreview: boolean;
  qrDifference: number | null;
}

export interface CheckoutAmountOptions {
  /** Disable estimated gateway totals when the provider shows its own final amount at checkout. */
  useTotalPriceEstimate?: boolean;
}

/** Prefer the amount encoded in the QR over Trakteer's fee preview. */
export function resolveCheckoutAmount(
  instructions: CheckoutAmountInstructions | null | undefined,
  transactionAmount: number,
  options: CheckoutAmountOptions = {},
): CheckoutAmountDisplay {
  const qrAmount = instructions?.qr_amount;
  if (typeof qrAmount === 'number' && Number.isSafeInteger(qrAmount) && qrAmount > 0) {
    return {
      amount: qrAmount,
      label: instructions && isQrisPaymentMethod({
        id: instructions.payment_method ?? '',
        label: instructions.payment_method_label ?? '',
      })
        ? 'Nominal tertanam di QRIS'
        : `Nominal tertanam di QR ${instructions?.payment_method_label || 'pembayaran'}`,
      source: 'qr',
      showTrakteerPreview: false,
      qrDifference: qrAmount - transactionAmount,
    };
  }
  const totalPrice = options.useTotalPriceEstimate === false ? null : instructions?.total_price;
  if (typeof totalPrice === 'number' && Number.isSafeInteger(totalPrice) && totalPrice > 0) {
    return {
      amount: totalPrice,
      label: 'Perkiraan total transfer',
      source: 'estimate',
      showTrakteerPreview: true,
      qrDifference: null,
    };
  }
  return {
    amount: transactionAmount,
    label: instructions?.qr_string ? 'Nominal transaksi · periksa saat scan' : 'Nominal pembayaran',
    source: 'transaction',
    showTrakteerPreview: false,
    qrDifference: null,
  };
}
