const MAX_QRIS_PAYLOAD_LENGTH = 2000;

function crc16CcittFalse(value: string): string {
  let crc = 0xffff;
  for (let index = 0; index < value.length; index += 1) {
    crc ^= value.charCodeAt(index) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  return crc.toString(16).padStart(4, '0').toUpperCase();
}

/**
 * Read the payer-facing amount from an EMVCo QRIS payload.
 *
 * `null` means the payload is static, malformed, not IDR, or does not have a
 * valid EMVCo checksum. This amount is for checkout display only; Trakteer's
 * gross tip amount remains the settlement amount used by webhook validation.
 */
export function getQrisAmount(payload: string | null | undefined): number | null {
  if (!payload || payload.length > MAX_QRIS_PAYLOAD_LENGTH || !/^[\x20-\x7E]+$/.test(payload)) return null;

  let offset = 0;
  let payloadFormat: string | null = null;
  let currency: string | null = null;
  let amountText: string | null = null;
  let crcValue: string | null = null;
  let crcInputEnd = -1;

  while (offset < payload.length) {
    if (offset + 4 > payload.length) return null;
    const tag = payload.slice(offset, offset + 2);
    const rawLength = payload.slice(offset + 2, offset + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(rawLength)) return null;

    const fieldLength = Number(rawLength);
    const valueStart = offset + 4;
    const valueEnd = valueStart + fieldLength;
    if (valueEnd > payload.length) return null;
    const value = payload.slice(valueStart, valueEnd);

    if (tag === '00') {
      if (payloadFormat !== null) return null;
      payloadFormat = value;
    } else if (tag === '53') {
      if (currency !== null) return null;
      currency = value;
    } else if (tag === '54') {
      if (amountText !== null) return null;
      amountText = value;
    } else if (tag === '63') {
      if (crcValue !== null || fieldLength !== 4 || valueEnd !== payload.length) return null;
      crcInputEnd = valueStart;
      crcValue = value;
    }

    offset = valueEnd;
  }

  if (payloadFormat !== '01' || currency !== '360' || amountText === null || crcValue === null || crcInputEnd < 0) {
    return null;
  }
  if (!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(amountText)) return null;
  const decimalPart = amountText.split('.')[1];
  if (decimalPart && /[1-9]/.test(decimalPart)) return null;

  const amount = Number(amountText);
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  if (crc16CcittFalse(payload.slice(0, crcInputEnd)) !== crcValue.toUpperCase()) return null;
  return amount;
}
