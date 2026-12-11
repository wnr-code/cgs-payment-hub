export interface CheckoutAmountInstructions {
  qr_amount?: number | null;
  total_price?: number | null;
  qr_string?: string | null;
}

export interface CheckoutAmountDisplay {
  amount: number;
  label: string;
  source: 'qr' | 'estimate' | 'transaction';
}

/** Prefer the amount encoded in the QR over Trakteer's fee preview. */
export function resolveCheckoutAmount(
  instructions: CheckoutAmountInstructions | null | undefined,
  transactionAmount: number,
): CheckoutAmountDisplay {
  const qrAmount = instructions?.qr_amount;
  if (typeof qrAmount === 'number' && Number.isSafeInteger(qrAmount) && qrAmount > 0) {
    return { amount: qrAmount, label: 'Nominal tertanam di QRIS', source: 'qr' };
  }
  const totalPrice = instructions?.total_price;
  if (typeof totalPrice === 'number' && Number.isSafeInteger(totalPrice) && totalPrice > 0) {
    return { amount: totalPrice, label: 'Perkiraan total transfer', source: 'estimate' };
  }
  return {
    amount: transactionAmount,
    label: instructions?.qr_string ? 'Nominal transaksi · periksa saat scan' : 'Nominal pembayaran',
    source: 'transaction',
  };
}
