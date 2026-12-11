export function qrisField(tag: string, value: string): string {
  return `${tag}${String(value.length).padStart(2, '0')}${value}`;
}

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

export function makeQrisPayload(
  amount: string | null,
  currency = '360',
  extraFields: string[] = [],
): string {
  const fields = [
    qrisField('00', '01'),
    qrisField('01', '12'),
    qrisField('52', '0000'),
    qrisField('53', currency),
    ...(amount === null ? [] : [qrisField('54', amount)]),
    qrisField('58', 'ID'),
    qrisField('59', 'CGS PAY'),
    qrisField('60', 'TASIKMALAYA'),
    ...extraFields,
  ].join('');
  const checksumInput = `${fields}6304`;
  return `${checksumInput}${crc16CcittFalse(checksumInput)}`;
}
