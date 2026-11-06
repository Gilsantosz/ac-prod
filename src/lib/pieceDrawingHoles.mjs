import { analyzeDiagram } from './pcpDiagram.mjs';

// Holes drawn on the Promob drawing (filled dots inside the piece outline), placed on face A
// in millimetres. The drawing is a raster: positions carry about one pixel of uncertainty and
// diameters/depths are not encoded, so every hole is marked as estimated, never as a program.
export const DRAWING_HOLES_VERSION = 'drawing-holes-1';
const MAX_PIXELS = 4_000_000;

/** Rebuilds the binary image from the lossless vector (ink rectangles) used by labels and reports. */
export function maskFromVector(vector) {
  const width = Number(vector?.width), height = Number(vector?.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS || !Array.isArray(vector.rects)) return null;
  const mask = new Uint8Array(width * height);
  for (const rect of vector.rects) {
    const [x, y, w, h] = rect;
    for (let row = Math.max(0, y); row < Math.min(height, y + h); row++) mask.fill(1, row * width + Math.max(0, x), row * width + Math.min(width, x + w));
  }
  return { width, height, mask };
}

function interiorBlobs(image, frame) {
  const { width, mask } = image, seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length), blobs = [];
  // Skip the outline stroke: start a few pixels inside the detected frame.
  const inset = Math.max(2, Math.round(Math.min(frame.w, frame.h) * 0.02));
  const x0 = frame.x + inset, x1 = frame.x + frame.w - 1 - inset, y0 = frame.y + inset, y1 = frame.y + frame.h - 1 - inset;
  if (x1 <= x0 || y1 <= y0) return blobs;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const origin = y * width + x;
    if (!mask[origin] || seen[origin]) continue;
    let length = 1, count = 0, minX = x, maxX = x, minY = y, maxY = y, touches = false;
    stack[0] = origin; seen[origin] = 1;
    while (length) {
      const p = stack[--length], px = p % width, py = (p - px) / width;
      count++; if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py;
      if (px === x0 || px === x1 || py === y0 || py === y1) touches = true;
      for (const q of [px > x0 ? p - 1 : -1, px < x1 ? p + 1 : -1, py > y0 ? p - width : -1, py < y1 ? p + width : -1]) {
        if (q >= 0 && mask[q] && !seen[q]) { seen[q] = 1; stack[length++] = q; }
      }
    }
    if (!touches) blobs.push({ x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, count });
    if (blobs.length > 2000) break;
  }
  return blobs;
}

function isFilledDot(image, blob, frame) {
  const ratio = blob.w / blob.h, fill = blob.count / (blob.w * blob.h);
  const limit = Math.max(6, Math.min(frame.w, frame.h) * 0.45);
  if (blob.w < 3 || blob.h < 3 || blob.w > limit || blob.h > limit || ratio < 0.65 || ratio > 1.5 || fill < 0.55 || fill > 0.96) return false;
  // Filled circles are mirror-symmetric; arrows and letters are not.
  let horizontal = 0, vertical = 0;
  for (let y = 0; y < blob.h; y++) for (let x = 0; x < blob.w; x++) {
    const at = (cx, cy) => image.mask[(blob.y + cy) * image.width + blob.x + cx];
    horizontal += at(x, y) === at(blob.w - 1 - x, y) ? 1 : 0;
    vertical += at(x, y) === at(x, blob.h - 1 - y) ? 1 : 0;
  }
  return Math.min(horizontal, vertical) / (blob.w * blob.h) >= 0.8;
}

/**
 * @param vector  drawing vector from the PCP image (label.DESENHO_VETOR)
 * @param rawCells the piece's CSV row, used to confirm which image axis is the length (F)
 * @param dimensions [length F, width G, thickness] in mm, as pieceBoxDimensions
 */
export function estimateDrawingHoles(vector, rawCells, dimensions) {
  const empty = reason => ({ version: DRAWING_HOLES_VERSION, holes: [], reason });
  const dims = Array.isArray(dimensions) ? dimensions.map(Number) : null;
  if (!dims || dims.length < 2 || !dims.slice(0, 2).every(v => Number.isFinite(v) && v > 0)) return empty('Medidas da peça indisponíveis.');
  const image = maskFromVector(vector);
  if (!image) return empty('Desenho indisponível.');
  const analysis = analyzeDiagram(image, Array.isArray(rawCells) ? [{ raw_cells: rawCells }] : []);
  const frame = analysis.frame;
  if (!frame || frame.w < 20 || frame.h < 8) return empty('Contorno da peça não identificado no desenho.');
  const ratio = frame.w / frame.h;
  const axis = Number.isInteger(analysis.horizontal_axis) ? analysis.horizontal_axis
    : Math.abs(Math.log(ratio / (dims[0] / dims[1]))) <= Math.abs(Math.log(ratio / (dims[1] / dims[0]))) ? 0 : 1;
  const error = Math.abs(Math.log(ratio / (axis === 0 ? dims[0] / dims[1] : dims[1] / dims[0])));
  if (error > 0.2) return empty('Proporção do desenho diverge das medidas; furos não posicionados.');
  // axis 0: image horizontal = length (F); axis 1: image horizontal = width (G).
  const [lengthPx, widthPx] = axis === 0 ? [frame.w, frame.h] : [frame.h, frame.w];
  const mmPerPixel = Math.max(dims[0] / lengthPx, dims[1] / widthPx);
  const holes = interiorBlobs(image, frame).filter(blob => isFilledDot(image, blob, frame)).map((blob, index) => {
    const cx = blob.x + (blob.w - 1) / 2, cy = blob.y + (blob.h - 1) / 2;
    const u = (cx - frame.x) / frame.w, v = (frame.y + frame.h - 1 - cy) / frame.h;
    const [fx, fy] = axis === 0 ? [u, v] : [v, u];
    const drawn = ((axis === 0 ? blob.w * dims[0] / frame.w : blob.h * dims[0] / frame.h) + (axis === 0 ? blob.h * dims[1] / frame.h : blob.w * dims[1] / frame.w)) / 2;
    const x = Math.min(Math.max(fx, 0), 1) * dims[0], y = Math.min(Math.max(fy, 0), 1) * dims[1];
    return { id: `desenho-furo-${index + 1}`, type: 'hole', face: 'A', x, y,
      diameter: Math.min(Math.max(drawn, 5), Math.min(35, dims[1] * 0.6)), depth: null, through: null,
      estimated: true, source: 'Desenho Promob (posição estimada)' };
  });
  return { version: DRAWING_HOLES_VERSION, holes, axis, uncertainty_mm: mmPerPixel,
    reason: holes.length ? '' : 'Nenhum furo marcado no desenho desta peça.' };
}
