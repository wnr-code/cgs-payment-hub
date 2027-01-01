import qrcode from 'qrcode-generator';
import { describe, expect, it, vi } from 'vitest';
import { BRANDED_QR_EXPORT_SIZE, createQrDownloadFilename, createQrModuleMatrix, drawBrandedQrDownload, drawModernQr } from '../../src/client/checkout-qr';

function createMockCanvasContext() {
  const save = vi.fn();
  const restore = vi.fn();
  const scale = vi.fn();
  const fillRect = vi.fn();
  const drawImage = vi.fn();
  const fillText = vi.fn();
  const gradient = { addColorStop: vi.fn() };
  const context = {
    save,
    restore,
    scale,
    fillRect,
    drawImage,
    fillText,
    beginPath: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    lineTo: vi.fn(),
    moveTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    createLinearGradient: vi.fn(() => gradient),
    measureText: vi.fn((text: string) => ({ width: text.length * 10 }) as TextMetrics),
    fillStyle: '',
    imageSmoothingEnabled: true,
  } as unknown as CanvasRenderingContext2D;
  return { context, save, restore, scale, fillRect, drawImage, fillText };
}

describe('checkout QR styling', () => {
  it('uses a provider-neutral filename for downloaded QR images', () => {
    expect(createQrDownloadFilename('CGS-ABC123')).toBe('zevo-pay-CGS-ABC123-qr.png');
    expect(createQrDownloadFilename('REF 01 / 02')).toBe('zevo-pay-REF-01---02-qr.png');
    expect(createQrDownloadFilename(null)).toBe('zevo-pay-payment-qr.png');
    expect(createQrDownloadFilename('CGS-ABC123')).not.toMatch(/midtrans|xendit|trakteer/i);
  });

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
    const payload = 'Zevo Pay · pembayaran € 支払い';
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
    const { context, save, restore } = createMockCanvasContext();

    expect(() => drawModernQr(context, createQrModuleMatrix('ZEVO-PAY-QRIS-2026', 'H'), 600)).not.toThrow();
    expect(save).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledOnce();
  });

  it('exports a portrait QR card with reference-matched header, side spacing, CTA, and footer', () => {
    const { context, scale, fillRect, drawImage, fillText } = createMockCanvasContext();
    const qrCanvas = { width: 600, height: 600 } as HTMLCanvasElement;

    expect(BRANDED_QR_EXPORT_SIZE).toEqual({ width: 1728, height: 2304 });
    expect(BRANDED_QR_EXPORT_SIZE.width / BRANDED_QR_EXPORT_SIZE.height).toBe(.75);
    drawBrandedQrDownload(context, qrCanvas, null);

    expect(scale).toHaveBeenCalledWith(2, 2);
    expect(fillRect).toHaveBeenCalledWith(0, 0, 864, 1152);
    expect(drawImage).toHaveBeenCalledWith(qrCanvas, 132, 313, 600, 600);
    expect(fillText).toHaveBeenCalledWith('ZEVO PAY', 424, 126);
    expect(fillText).toHaveBeenCalledWith('Scan • Bayar • Selesai', 432, 174);
    expect(fillText).toHaveBeenCalledWith('PAYMENT HUB', 449, 228);
    expect(fillText).toHaveBeenCalledWith('SCAN UNTUK BAYAR', 440, 1022);
    expect(fillText).toHaveBeenCalledWith('pay.cgs.my.id', 432, 1107);
    expect(fillText).toHaveBeenCalledWith('POWERED BY ZEVO PAY', 432, 1133);
  });

  it('uses the supplied reference wordmark in branded QR exports', () => {
    const { context, drawImage, fillText } = createMockCanvasContext();
    const qrCanvas = { width: 600, height: 600 } as HTMLCanvasElement;
    const wordmark = { naturalWidth: 660, naturalHeight: 160 } as HTMLImageElement;

    drawBrandedQrDownload(context, qrCanvas, null, 'pay.zevo.biz.id', wordmark);

    expect(drawImage).toHaveBeenCalledWith(wordmark, 172, 55, 520, 520 * (160 / 660));
    expect(drawImage).toHaveBeenCalledWith(qrCanvas, 132, 313, 600, 600);
    expect(fillText).not.toHaveBeenCalledWith('ZEVO PAY', 424, 126);
  });

  it('labels branded QR downloads with the domain currently serving checkout', () => {
    const { context, fillText } = createMockCanvasContext();
    drawBrandedQrDownload(context, { width: 600, height: 600 } as HTMLCanvasElement, null, 'pay.zevo.biz.id');
    expect(fillText).toHaveBeenCalledWith('pay.zevo.biz.id', 432, 1107);
  });
});
