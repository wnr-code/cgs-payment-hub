import qrcode from 'qrcode-generator';

export type QrErrorCorrectionLevel = 'M' | 'H';
export type QrModuleMatrix = readonly (readonly boolean[])[];

type FinderPosition = { x: number; y: number };

const NAVY = '#111a32';
const BLUE = '#155eef';
const WHITE = '#ffffff';
const QUIET_ZONE_MODULES = 4;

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

function fillRoundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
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
