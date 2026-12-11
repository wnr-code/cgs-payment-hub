export interface PaymentMethodLabelSource {
  id: string;
  label: string;
  group_label?: string | null;
}

function words(value: string): string[] {
  return value.normalize('NFKD').toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

export function isQrisPaymentMethod(method: PaymentMethodLabelSource): boolean {
  return [...words(method.id), ...words(method.label)].includes('qris');
}

export function paymentMethodCategoryLabel(method: PaymentMethodLabelSource): string {
  if (isQrisPaymentMethod(method)) return 'QRIS';

  const groupLabel = method.group_label?.trim();
  if (!groupLabel) return 'Metode lain';

  const groups = groupLabel
    .split(/\s*(?:,|·|&|\band\b)\s*/i)
    .map((group) => group.trim())
    .filter((group) => group && !words(group).includes('qris'))
    .map((group) => {
      const key = words(group).join(' ');
      if (key === 'e wallet' || key === 'ewallet') return 'Dompet digital';
      if (key === 'virtual account' || key === 'va') return 'Virtual account';
      if (key === 'bank transfer' || key === 'transfer bank') return 'Transfer bank';
      if (key === 'credit card') return 'Kartu kredit';
      return group;
    });
  return groups.join(' · ') || 'Metode lain';
}
