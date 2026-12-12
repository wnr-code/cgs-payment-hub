import './payment-method-brand.css';

export interface PaymentMethodBrandSource {
  id: string;
  label: string;
  groupLabel?: string | null;
}

export type PaymentMethodBrandKey =
  | 'qris'
  | 'gopay'
  | 'shopeepay'
  | 'ovo'
  | 'dana'
  | 'linkaja'
  | 'jenius'
  | 'bca'
  | 'bni'
  | 'bri'
  | 'mandiri'
  | 'permata'
  | 'cimb'
  | 'bsi'
  | 'danamon'
  | 'virtual-account'
  | 'bank-transfer'
  | 'generic';

export interface PaymentMethodBrand {
  key: PaymentMethodBrandKey;
  wordmark: string;
}

function methodWords(value: string): string[] {
  return value.normalize('NFKD').toLowerCase().replace(/[_-]+/g, ' ').match(/[a-z0-9]+/g) ?? [];
}

function phrase(words: string[], tokens: string[]): boolean {
  for (let index = 0; index <= words.length - tokens.length; index += 1) {
    if (tokens.every((token, offset) => words[index + offset] === token)) return true;
  }
  return false;
}

function fallbackWordmark(label: string): string {
  const tokens = methodWords(label);
  if (tokens.length === 0) return 'PAY';
  const initials = tokens.slice(0, 3).map((token) => token[0] ?? '').join('').toUpperCase();
  return initials.slice(0, 4) || 'PAY';
}

export function getPaymentMethodBrand(source: PaymentMethodBrandSource): PaymentMethodBrand {
  const idWords = methodWords(source.id);
  const labelWords = methodWords(source.label);
  const groupWords = methodWords(source.groupLabel ?? '');
  const methodWordsCombined = new Set([...idWords, ...labelWords]);
  const brandMatches: Array<[string, PaymentMethodBrandKey, string]> = [
    ['qris', 'qris', 'QRIS'],
    ['gopay', 'gopay', 'GoPay'],
    ['shopeepay', 'shopeepay', 'ShopeePay'],
    ['ovo', 'ovo', 'OVO'],
    ['dana', 'dana', 'DANA'],
    ['linkaja', 'linkaja', 'LinkAja'],
    ['jenius', 'jenius', 'Jenius'],
    ['bca', 'bca', 'BCA'],
    ['bni', 'bni', 'BNI'],
    ['bri', 'bri', 'BRI'],
    ['mandiri', 'mandiri', 'Mandiri'],
    ['permata', 'permata', 'Permata'],
    ['cimb', 'cimb', 'CIMB'],
    ['bsi', 'bsi', 'BSI'],
    ['danamon', 'danamon', 'Danamon'],
  ];
  for (const [token, key, wordmark] of brandMatches) {
    if (methodWordsCombined.has(token)) return { key, wordmark };
  }

  if (phrase(groupWords, ['virtual', 'account']) || phrase(labelWords, ['virtual', 'account']) ||
      idWords.at(-1) === 'va' || labelWords.includes('va') || groupWords.includes('va')) {
    return { key: 'virtual-account', wordmark: 'VA' };
  }
  if (phrase(groupWords, ['bank', 'transfer']) || phrase(groupWords, ['transfer', 'bank']) ||
      phrase(labelWords, ['bank', 'transfer']) || phrase(labelWords, ['transfer', 'bank'])) {
    return { key: 'bank-transfer', wordmark: 'BANK' };
  }
  return { key: 'generic', wordmark: fallbackWordmark(source.label) };
}

export function PaymentMethodLogo({
  methodId,
  label,
  groupLabel,
  className = '',
}: {
  methodId: string;
  label: string;
  groupLabel?: string | null;
  className?: string;
}) {
  const brand = getPaymentMethodBrand({ id: methodId, label, groupLabel });
  return <span className={`payment-method-logo payment-method-logo--${brand.key} ${className}`.trim()} aria-hidden="true">
    {brand.key === 'qris'
      ? <img className="payment-method-logo-image" src="/qris-brand-logo.webp" alt="" decoding="async" />
      : <span className="payment-method-logo-wordmark">{brand.wordmark}</span>}
  </span>;
}

export function PaymentMethodName({
  methodId,
  label,
  groupLabel,
  className = '',
}: {
  methodId: string;
  label: string;
  groupLabel?: string | null;
  className?: string;
}) {
  const brand = getPaymentMethodBrand({ id: methodId, label, groupLabel });
  const name = label.trim() || brand.wordmark;
  if (brand.key !== 'qris') return <span className={`payment-method-name ${className}`.trim()}>{name}</span>;

  return <span
    className={`payment-method-name payment-method-name--qris ${className}`.trim()}
    role="img"
    aria-label={name}
    title={name}
  ><img src="/qris-brand-logo.webp" alt="" decoding="async" /></span>;
}

export function PaymentMethodCopy({ text }: { text: string }) {
  const parts = text.split(/(QRIS)/gi);
  return <>{parts.map((part, index) => part.toUpperCase() === 'QRIS'
    ? <PaymentMethodName key={index} methodId="qris" label="QRIS" className="payment-method-mention-name" />
    : part)}</>;
}
