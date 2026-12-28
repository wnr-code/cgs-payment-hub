import qrcode from 'qrcode-generator';

export type QrErrorCorrectionLevel = 'M' | 'H';
export type QrModuleMatrix = readonly (readonly boolean[])[];

type FinderPosition = { x: number; y: number };

const NAVY = '#111a32';
const BLUE = '#155eef';
const WHITE = '#ffffff';
const QUIET_ZONE_MODULES = 4;
const DOWNLOAD_LAYOUT = { width: 864, height: 1152, scale: 2 } as const;

export const BRANDED_QR_EXPORT_SIZE = {
  width: DOWNLOAD_LAYOUT.width * DOWNLOAD_LAYOUT.scale,
  height: DOWNLOAD_LAYOUT.height * DOWNLOAD_LAYOUT.scale,
} as const;

// QRIS payloads may contain arbitrary UTF-8 text. Keep the bytes intact if a
// provider ever includes a non-ASCII character in its payment payload.
const utf8Encoder = new TextEncoder();
qrcode.stringToBytes = (value) => Array.from(utf8Encoder.encode(value));

function getDataMode(payload: string): 'Numeric' | 'Alphanumeric' | 'Byte' {
  if (/^\d+$/.test(payload)) return 'Numeric';
  if (/^[0-9A-Z $%*+\-./:]+$/.test(payload)) return 'Alphanumeric';
  return 'Byte';
}

export function createQrModuleMatrix(payload: string, errorCorrection: QrErrorCorrectionLevel): QrModuleMatrix {
  const code = qrcode(0, errorCorrection);
  code.addData(payload, getDataMode(payload));
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, column) => code.isDark(row, column)),
  );
}

function finderStarts(size: number): FinderPosition[] {
  return [
    { x: 0, y: 0 },
    { x: size - 7, y: 0 },
    { x: 0, y: size - 7 },
  ];
}

function isFinderOrSeparatorCell(x: number, y: number, finders: readonly FinderPosition[]) {
  return finders.some(({ x: startX, y: startY }) =>
    x >= startX - 1 && x <= startX + 7 && y >= startY - 1 && y <= startY + 7,
  );
}

function alignmentPatternCenters(size: number) {
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 2 || version > 40) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const centers = [6];
  for (let position = size - 7; centers.length < count; position -= step) centers.splice(1, 0, position);
  return centers;
}

function alignmentPatternRegions(size: number): FinderPosition[] {
  const centers = alignmentPatternCenters(size);
  const regions: FinderPosition[] = [];
  const last = centers.length - 1;
  for (let row = 0; row < centers.length; row++) {
    for (let column = 0; column < centers.length; column++) {
      if ((row === 0 && column === 0) || (row === 0 && column === last) || (row === last && column === 0)) continue;
      regions.push({ x: centers[column], y: centers[row] });
    }
  }
  return regions;
}

function isAlignmentCell(x: number, y: number, regions: readonly FinderPosition[]) {
  return regions.some(({ x: centerX, y: centerY }) => Math.abs(x - centerX) <= 2 && Math.abs(y - centerY) <= 2);
}

function isFormatOrTimingCell(x: number, y: number, size: number) {
  if (x === 6 || y === 6) return true;
  if ((x <= 8 && y <= 8) || (x >= size - 8 && y <= 8) || (x <= 8 && y >= size - 8)) return true;
  const version = (size - 17) / 4;
  return version >= 7 && ((x >= size - 11 && y <= 5) || (y >= size - 11 && x <= 5));
}

function roundedRectPath(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const corner = Math.max(0, Math.min(radius, width / 2, height / 2));
  context.beginPath();
  context.moveTo(x + corner, y);
  context.lineTo(x + width - corner, y);
  context.quadraticCurveTo(x + width, y, x + width, y + corner);
  context.lineTo(x + width, y + height - corner);
  context.quadraticCurveTo(x + width, y + height, x + width - corner, y + height);
  context.lineTo(x + corner, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - corner);
  context.lineTo(x, y + corner);
  context.quadraticCurveTo(x, y, x + corner, y);
  context.closePath();
}

function fillRoundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  roundedRectPath(context, x, y, width, height, radius);
  context.fill();
}

function drawFinder(context: CanvasRenderingContext2D, startX: number, startY: number, origin: number, moduleSize: number) {
  const x = origin + startX * moduleSize;
  const y = origin + startY * moduleSize;
  context.fillStyle = NAVY;
  fillRoundedRect(context, x, y, moduleSize * 7, moduleSize * 7, moduleSize * .9);
  context.fillStyle = WHITE;
  fillRoundedRect(context, x + moduleSize, y + moduleSize, moduleSize * 5, moduleSize * 5, moduleSize * .65);
  context.fillStyle = BLUE;
  fillRoundedRect(context, x + moduleSize * 2, y + moduleSize * 2, moduleSize * 3, moduleSize * 3, moduleSize * .45);
}

export function drawModernQr(context: CanvasRenderingContext2D, matrix: QrModuleMatrix, size: number) {
  const moduleCount = matrix.length;
  if (!moduleCount || matrix.some((row) => row.length !== moduleCount)) throw new Error('QR module matrix must be a non-empty square.');
  if (!Number.isFinite(size) || size <= 0) throw new Error('QR canvas size must be greater than zero.');

  const finders = finderStarts(moduleCount);
  const alignments = alignmentPatternRegions(moduleCount);
  const moduleSize = size / (moduleCount + QUIET_ZONE_MODULES * 2);
  const origin = QUIET_ZONE_MODULES * moduleSize;
  const inset = moduleSize * .09;
  const dotSize = moduleSize - inset * 2;

  context.save();
  context.fillStyle = WHITE;
  context.fillRect(0, 0, size, size);

  for (let row = 0; row < moduleCount; row++) {
    for (let column = 0; column < moduleCount; column++) {
      if (!matrix[row][column] || isFinderOrSeparatorCell(column, row, finders)) continue;
      const x = origin + column * moduleSize + inset;
      const y = origin + row * moduleSize + inset;
      const accentHash = (Math.imul(column + 1, 73856093) ^ Math.imul(row + 1, 19349663)) >>> 0;
      const isDataCell = !isAlignmentCell(column, row, alignments) && !isFormatOrTimingCell(column, row, moduleCount);
      context.fillStyle = isDataCell && accentHash % 11 === 0 ? BLUE : NAVY;
      fillRoundedRect(context, x, y, dotSize, dotSize, dotSize * .36);
    }
  }

  for (const start of finders) drawFinder(context, start.x, start.y, origin, moduleSize);
  context.restore();
}

function drawCircuitDecor(context: CanvasRenderingContext2D) {
  const routes: Array<Array<[number, number]>> = [
    [[524, 0], [524, 29], [610, 29], [642, 0]],
    [[650, 0], [650, 41], [689, 41], [721, 73], [802, 73], [802, 171]],
    [[864, 214], [825, 214], [801, 238], [801, 273]],
    [[0, 882], [36, 882], [74, 920], [74, 1005], [127, 1058], [218, 1058]],
    [[0, 955], [26, 955], [58, 987], [58, 1044]],
    [[161, 1152], [161, 1100], [202, 1059]],
  ];
  const nodes: Array<[number, number]> = [[524, 0], [642, 0], [802, 171], [864, 214], [0, 882], [218, 1058], [161, 1152]];

  context.save();
  context.strokeStyle = 'rgba(84, 112, 148, .16)';
  context.fillStyle = 'rgba(84, 112, 148, .22)';
  context.lineWidth = 1.2;
  for (const route of routes) {
    context.beginPath();
    context.moveTo(route[0][0], route[0][1]);
    for (const [x, y] of route.slice(1)) context.lineTo(x, y);
    context.stroke();
  }
  for (const [x, y] of nodes) {
    context.beginPath();
    context.arc(x, y, 3, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

function drawTrackedText(
  context: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  centerY: number,
  font: string,
  color: string,
  tracking: number,
) {
  context.font = font;
  context.fillStyle = color;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  const characters = [...text];
  const widths = characters.map((character) => context.measureText(character).width);
  const totalWidth = widths.reduce((total, width) => total + width, 0) + tracking * Math.max(characters.length - 1, 0);
  let x = centerX - totalWidth / 2;
  characters.forEach((character, index) => {
    context.fillText(character, x, centerY);
    x += widths[index] + tracking;
  });
}

function drawBridgeMark(context: CanvasRenderingContext2D, x: number, y: number) {
  const gradient = context.createLinearGradient(x, y, x + 44, y + 44);
  gradient.addColorStop(0, '#155eef');
  gradient.addColorStop(1, '#10c8e8');
  context.save();
  context.strokeStyle = gradient;
  context.lineWidth = 9;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  context.moveTo(x + 5, y + 30);
  context.lineTo(x + 5, y + 21);
  context.quadraticCurveTo(x + 5, y + 13, x + 13, y + 13);
  context.lineTo(x + 30, y + 13);
  context.moveTo(x + 20, y + 5);
  context.lineTo(x + 32, y + 5);
  context.quadraticCurveTo(x + 40, y + 5, x + 40, y + 13);
  context.lineTo(x + 40, y + 28);
  context.stroke();
  context.restore();
}

function drawBrandHeader(context: CanvasRenderingContext2D) {
  const centerX = DOWNLOAD_LAYOUT.width / 2;
  drawTrackedText(context, 'BRIDGE', centerX, 98, '500 28px Arial, sans-serif', '#16213a', 8);

  const brandText = 'CGS PAY';
  context.font = '800 72px Arial, sans-serif';
  const brandWidth = context.measureText(brandText).width;
  const brandX = centerX - brandWidth / 2;
  context.fillStyle = '#111a32';
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillText(brandText, brandX, 162);
  drawBridgeMark(context, brandX + brandWidth + 12, 94);

  const badgeWidth = 176;
  const badgeHeight = 32;
  const badgeX = centerX - badgeWidth / 2;
  const badgeY = 206;
  const badgeGradient = context.createLinearGradient(badgeX, badgeY, badgeX + badgeWidth, badgeY);
  badgeGradient.addColorStop(0, '#144ef0');
  badgeGradient.addColorStop(1, '#10bfe7');
  context.fillStyle = badgeGradient;
  fillRoundedRect(context, badgeX, badgeY, badgeWidth, badgeHeight, badgeHeight / 2);
  context.fillStyle = '#fff';
  context.font = '700 16px Arial, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText('PAYMENT BRIDGE', centerX, badgeY + badgeHeight / 2);
}

function drawCornerAccents(context: CanvasRenderingContext2D, width: number, height: number) {
  const inset = 10;
  const corner = 34;
  context.save();
  context.lineWidth = 3.5;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = '#16c8e6';
  context.shadowColor = 'rgba(22, 200, 230, .48)';
  context.shadowBlur = 6;
  context.beginPath();
  context.moveTo(inset, inset + corner); context.lineTo(inset, inset); context.lineTo(inset + corner, inset);
  context.moveTo(width - inset - corner, inset); context.lineTo(width - inset, inset); context.lineTo(width - inset, inset + corner);
  context.moveTo(inset, height - inset - corner); context.lineTo(inset, height - inset); context.lineTo(inset + corner, height - inset);
  context.moveTo(width - inset - corner, height - inset); context.lineTo(width - inset, height - inset); context.lineTo(width - inset, height - inset - corner);
  context.stroke();
  context.restore();
}

export function drawBrandedQrDownload(
  context: CanvasRenderingContext2D,
  qrCanvas: HTMLCanvasElement,
  centerLogo: HTMLImageElement | null,
  hostname = 'pay.cgs.my.id',
) {
  const width = DOWNLOAD_LAYOUT.width;
  const height = DOWNLOAD_LAYOUT.height;
  context.save();
  context.scale(DOWNLOAD_LAYOUT.scale, DOWNLOAD_LAYOUT.scale);

  const background = context.createLinearGradient(0, 0, 0, height);
  background.addColorStop(0, '#ffffff');
  background.addColorStop(1, '#f4f8fd');
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);
  drawCircuitDecor(context);
  drawBrandHeader(context);

  const card = { x: 87, y: 273, width: 690, height: 682, radius: 36 };
  context.save();
  context.shadowColor = 'rgba(20, 44, 76, .14)';
  context.shadowBlur = 24;
  context.shadowOffsetY = 9;
  context.fillStyle = '#ffffff';
  fillRoundedRect(context, card.x, card.y, card.width, card.height, card.radius);
  context.restore();
  context.save();
  context.strokeStyle = 'rgba(224, 233, 243, .85)';
  context.lineWidth = 1;
  roundedRectPath(context, card.x, card.y, card.width, card.height, card.radius);
  context.stroke();
  context.restore();

  const qrSize = 654;
  const qrX = (width - qrSize) / 2;
  const qrY = 284;
  const previousSmoothing = context.imageSmoothingEnabled;
  context.imageSmoothingEnabled = false;
  context.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);
  context.imageSmoothingEnabled = previousSmoothing;

  if (centerLogo && centerLogo.naturalWidth && centerLogo.naturalHeight) {
    const centerLogoWidth = qrSize * .24;
    const centerLogoHeight = centerLogoWidth * (centerLogo.naturalHeight / centerLogo.naturalWidth);
    const patchPaddingX = 7;
    const patchPaddingY = 5;
    const centerX = width / 2;
    const centerY = qrY + qrSize / 2;
    context.fillStyle = '#fff';
    fillRoundedRect(
      context,
      centerX - centerLogoWidth / 2 - patchPaddingX,
      centerY - centerLogoHeight / 2 - patchPaddingY,
      centerLogoWidth + patchPaddingX * 2,
      centerLogoHeight + patchPaddingY * 2,
      4,
    );
    context.save();
    context.shadowColor = 'rgba(12, 32, 58, .05)';
    context.shadowBlur = 4;
    context.shadowOffsetY = 1;
    context.drawImage(
      centerLogo,
      centerX - centerLogoWidth / 2,
      centerY - centerLogoHeight / 2,
      centerLogoWidth,
      centerLogoHeight,
    );
    context.restore();
  }

  const cta = { x: 163, y: 989, width: 538, height: 91, radius: 46 };
  context.save();
  context.shadowColor = 'rgba(19, 93, 236, .2)';
  context.shadowBlur = 14;
  context.shadowOffsetY = 5;
  const ctaGradient = context.createLinearGradient(cta.x, cta.y, cta.x + cta.width, cta.y);
  ctaGradient.addColorStop(0, '#164ce9');
  ctaGradient.addColorStop(.62, '#087de9');
  ctaGradient.addColorStop(1, '#10c5e8');
  context.fillStyle = ctaGradient;
  fillRoundedRect(context, cta.x, cta.y, cta.width, cta.height, cta.radius);
  context.restore();
  context.strokeStyle = 'rgba(255, 255, 255, .7)';
  context.lineWidth = 1.5;
  roundedRectPath(context, cta.x, cta.y, cta.width, cta.height, cta.radius);
  context.stroke();
  context.fillStyle = '#ffffff';
  context.font = '800 36px Arial, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText('SCAN UNTUK BAYAR', width / 2, cta.y + cta.height / 2);

  context.fillStyle = '#17223c';
  context.font = '500 18px Arial, sans-serif';
  context.fillText(hostname, width / 2, 1107);
  context.fillStyle = '#64748b';
  context.font = '600 12px Arial, sans-serif';
  context.fillText('POWERED BY CGS PAY BRIDGE', width / 2, 1133);
  drawCornerAccents(context, width, height);
  context.restore();
}
