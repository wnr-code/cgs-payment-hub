import qrcode from 'qrcode-generator';
import { describe, expect, it, vi } from 'vitest';
import { createQrModuleMatrix, drawModernQr } from '../../src/client/checkout-qr';

describe('checkout QR styling', () => {
  it('generates a square high-correction matrix with intact finder patterns', () => {
    const matrix = createQrModuleMatrix('00020101021229370016A000000677010111011300000000000005204599953037625802ID', 'H');

    expect(matrix.length).toBeGreaterThanOrEqual(21);
    expect((matrix.length - 17) % 4).toBe(0);
    expect(matrix.every((row) => row.length === matrix.length)).toBe(true);
    expect(matrix.every((row) => row.every((cell) => typeof cell === 'boolean'))).toBe(true);

    const size = matrix.length;
    const finderStarts = [
      { x: 0, y: 0 },
      { x: size - 7, y: 0 },
      { x: 0, y: size - 7 },
    ];
    for (const { x: startX, y: startY } of finderStarts) {
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          const isFinderDark = x === 0 || x === 6 || y === 0 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4);
          expect(matrix[startY + y][startX + x]).toBe(isFinderDark);
        }
      }
    }
  });

  it('retains valid QR structure for UTF-8 payloads and higher error correction', () => {
    const payload = 'CGS PAY · pembayaran € 支払い';
    const highCorrection = createQrModuleMatrix(payload, 'H');
    const mediumCorrection = createQrModuleMatrix(payload, 'M');

    expect(qrcode.stringToBytes(payload)).toEqual(Array.from(new TextEncoder().encode(payload)));
    expect(highCorrection.length).toBeGreaterThanOrEqual(mediumCorrection.length);
    expect(highCorrection.length).toBeGreaterThanOrEqual(21);
    expect(highCorrection.every((row) => row.length === highCorrection.length)).toBe(true);
    expect(highCorrection).not.toEqual(mediumCorrection);
    expect(highCorrection).not.toEqual(createQrModuleMatrix(`${payload}!`, 'H'));
  });

  it('draws the rounded two-tone QR and restores the caller canvas state', () => {
    const save = vi.fn();
    const restore = vi.fn();
    const context = {
      beginPath() {},
      closePath() {},
      fill() {},
      fillRect() {},
      lineTo() {},
      moveTo() {},
      quadraticCurveTo() {},
      restore,
      save,
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D;

    expect(() => drawModernQr(context, createQrModuleMatrix('CGSPAY-QRIS-2026', 'H'), 600)).not.toThrow();
    expect(save).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledOnce();
  });
});
