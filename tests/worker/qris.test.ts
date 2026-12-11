import { describe, expect, it } from 'vitest';
import { getQrisAmount } from '../../src/worker/qris';
import { makeQrisPayload, qrisField } from '../helpers/qris';

describe('EMVCo QRIS amount extraction', () => {
  it('reads an integer IDR amount and verifies the QR checksum', () => {
    expect(getQrisAmount(makeQrisPayload('5292.00'))).toBe(5292);
    expect(getQrisAmount(makeQrisPayload('5040'))).toBe(5040);
  });

  it('does not infer a total from a static QR without an encoded amount', () => {
    expect(getQrisAmount(makeQrisPayload(null))).toBeNull();
  });

  it('rejects a changed checksum, malformed fields, and non-IDR payloads', () => {
    const valid = makeQrisPayload('5292.00');
    const finalCharacter = valid.at(-1) ?? '';
    const badChecksum = `${valid.slice(0, -1)}${finalCharacter === '0' ? '1' : '0'}`;

    expect(getQrisAmount(badChecksum)).toBeNull();
    expect(getQrisAmount(`${valid.slice(0, 8)}xx${valid.slice(10)}`)).toBeNull();
    expect(getQrisAmount(makeQrisPayload('5292.00', '840'))).toBeNull();
  });

  it('rejects duplicate amount fields and fractional rupiah values', () => {
    expect(getQrisAmount(makeQrisPayload('5292.00', '360', [qrisField('54', '1')]))).toBeNull();
    expect(getQrisAmount(makeQrisPayload('5292.50'))).toBeNull();
  });

  it('rejects missing, unsafe, and non-ASCII inputs', () => {
    expect(getQrisAmount(null)).toBeNull();
    expect(getQrisAmount(`${makeQrisPayload('5292')}\n`)).toBeNull();
    expect(getQrisAmount(makeQrisPayload('9007199254740992'))).toBeNull();
  });
});
