import { analyzeDiagram } from './pcpDiagram.mjs';

// Holes drawn on the Promob drawing (filled dots inside the piece outline), placed on face A
// in millimetres. The drawing is a raster: positions carry about one pixel of uncertainty and
// diameters/depths are not encoded, so every hole is marked as estimated, never as a program.
export const DRAWING_HOLES_VERSION = 'drawing-holes-3';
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

// Thickness of the outline stroke, measured from each side inward at several points.
// Holes near the edge (system 32 at 37 mm, dowels at 9.5 mm) sit just inside the stroke;
// a fixed percentage margin hid them on long pieces.
function outlineStroke(image, frame) {
  const { width, height, mask } = image, cap = Math.max(2, Math.round(Math.min(frame.w, frame.h) * 0.06)), runs = [];
  const run = (x, y, dx, dy) => { let n = 0; while (n < cap && x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x]) { n++; x += dx; y += dy; } return n; };
  for (const t of [0.17, 0.33, 0.5, 0.67, 0.83]) {
    const x = Math.round(frame.x + frame.w * t), y = Math.round(frame.y + frame.h * t);
    runs.push(run(x, frame.y, 0, 1), run(x, frame.y + frame.h - 1, 0, -1), run(frame.x, y, 1, 0), run(frame.x + frame.w - 1, y, -1, 0));
  }
  const solid = runs.filter(n => n > 0 && n < cap).sort((a, b) => a - b);
  return solid.length ? solid[Math.floor(solid.length / 2)] : 3;
}

function interiorBlobs(image, frame) {
  const { width, mask } = image, seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length), blobs = [];
  // Skip only the outline stroke itself; ink touching the outline is never a hole dot.
  const inset = Math.max(2, outlineStroke(image, frame) + 1);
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
  // At small scale a drawn dot is rasterized as a solid square: allow full fill up to 8 px.
  const maxFill = Math.max(blob.w, blob.h) <= 8 ? 1 : 0.96;
  if (blob.w < 3 || blob.h < 3 || blob.w > limit || blob.h > limit || ratio < 0.65 || ratio > 1.5 || fill < 0.55 || fill > maxFill) return false;
  // Filled circles are mirror-symmetric; arrows and letters are not.
  let horizontal = 0, vertical = 0;
  for (let y = 0; y < blob.h; y++) for (let x = 0; x < blob.w; x++) {
    const at = (cx, cy) => image.mask[(blob.y + cy) * image.width + blob.x + cx];
    horizontal += at(x, y) === at(blob.w - 1 - x, y) ? 1 : 0;
    vertical += at(x, y) === at(x, blob.h - 1 - y) ? 1 : 0;
  }
  return Math.min(horizontal, vertical) / (blob.w * blob.h) >= 0.8;
}

// Two dots drawn touching (dowel pairs, double holes) form one blob about twice as long:
// split it at the narrowest column/row and accept it only when both halves are dots.
function twinDots(image, blob, frame) {
  const ratio = blob.w / blob.h;
  const horizontal = ratio >= 1.6 && ratio <= 2.6, vertical = ratio <= 1 / 1.6 && ratio >= 1 / 2.6;
  if (!horizontal && !vertical) return [];
  const span = horizontal ? blob.w : blob.h, across = horizontal ? blob.h : blob.w;
  const inkAt = i => { let n = 0; for (let j = 0; j < across; j++) n += image.mask[horizontal ? (blob.y + j) * image.width + blob.x + i : (blob.y + i) * image.width + blob.x + j]; return n; };
  let cut = -1, least = Infinity;
  for (let i = Math.round(span * 0.35); i <= Math.round(span * 0.65); i++) { const n = inkAt(i); if (n < least) { least = n; cut = i; } }
  if (cut < 2 || least > across * 0.75) return [];
  const count = (x0, y0, w, h) => { let n = 0; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) n += image.mask[y * image.width + x]; return n; };
  const halves = horizontal
    // The touching column belongs to both circles.
    ? [{ x: blob.x, y: blob.y, w: cut + 1, h: blob.h }, { x: blob.x + cut, y: blob.y, w: blob.w - cut, h: blob.h }]
    : [{ x: blob.x, y: blob.y, w: blob.w, h: cut + 1 }, { x: blob.x, y: blob.y + cut, w: blob.w, h: blob.h - cut }];
  const parts = halves.map(part => ({ ...part, count: count(part.x, part.y, part.w, part.h) }));
  return parts.every(part => part.w >= 3 && part.h >= 3 && isFilledDot(image, part, frame)) ? parts : [];
}

// Hollow circles (hinge cups, through holes) are rings: a small round blank region fully
// enclosed by ink. Rings may overlap the outline (hinge cups at the edge), so the blank
// region is searched instead of the ink blob. The piece interior itself is far larger.
function enclosedDiscs(image, frame) {
  const { width, height, mask } = image, discs = [];
  const limit = Math.max(6, Math.min(frame.w, frame.h) * 0.3);
  const x0 = Math.max(0, frame.x - 2), x1 = Math.min(width - 1, frame.x + frame.w + 1), y0 = Math.max(0, frame.y - 2), y1 = Math.min(height - 1, frame.y + frame.h + 1);
  const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const origin = y * width + x;
    if (mask[origin] || seen[origin]) continue;
    let length = 1, count = 0, minX = x, maxX = x, minY = y, maxY = y, open = false;
    stack[0] = origin; seen[origin] = 1;
    while (length) {
      const p = stack[--length], px = p % width, py = (p - px) / width;
      count++; if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py;
      if (px === x0 || px === x1 || py === y0 || py === y1) open = true;
      for (const q of [px > x0 ? p - 1 : -1, px < x1 ? p + 1 : -1, py > y0 ? p - width : -1, py < y1 ? p + width : -1]) {
        if (q >= 0 && !mask[q] && !seen[q]) { seen[q] = 1; stack[length++] = q; }
      }
    }
    const w = maxX - minX + 1, h = maxY - minY + 1, ratio = w / h, fill = count / (w * h);
    if (open || w < 3 || h < 3 || w > limit || h > limit || ratio < 0.7 || ratio > 1.4 || fill < (w * h <= 64 ? 0.45 : 0.6)) continue; // tiny pixelated discs fill less
    const cx = minX + (w - 1) / 2, cy = minY + (h - 1) / 2;
    if (cx < frame.x || cx > frame.x + frame.w - 1 || cy < frame.y || cy > frame.y + frame.h - 1) continue;
    // Ring stroke: shortest ink run leaving the blank disc (screw-hole ears and the outline
    // can lengthen some directions, never all four).
    const run = (dx, dy, sx, sy) => { let n = 0; for (let px = sx + dx, py = sy + dy; px >= 0 && py >= 0 && px < width && py < height && mask[py * width + px] && n < w; px += dx, py += dy) n++; return n; };
    const rx = Math.round(cx), ry = Math.round(cy);
    const stroke = Math.min(run(1, 0, maxX, ry), run(-1, 0, minX, ry), run(0, 1, rx, maxY), run(0, -1, rx, minY));
    // Diameter at the middle of the stroke: the symbol stroke is drawn thick, not to scale.
    discs.push({ x: minX - stroke / 2, y: minY - stroke / 2, w: w + stroke, h: h + stroke, cx, cy, ring: true });
    if (discs.length > 500) break;
  }
  return discs;
}

/**
 * Edge-band sides marked (B1…) around the drawing, as piece faces. axis 0: image horizontal is
 * the length (X), image up is +Y; axis 1: image horizontal is the width (Y), image up is +X.
 */
export function drawingEdgeFaces(sides, axis) {
  if (!Array.isArray(sides) || ![0, 1].includes(axis)) return [];
  const map = axis === 0 ? { left: 'X-', right: 'X+', top: 'Y+', bottom: 'Y-' } : { left: 'Y-', right: 'Y+', top: 'X+', bottom: 'X-' };
  return [...new Set(sides.map(side => map[side]).filter(Boolean))];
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
  const dots = interiorBlobs(image, frame).flatMap(blob => isFilledDot(image, blob, frame) ? [blob] : twinDots(image, blob, frame))
    .map(blob => ({ ...blob, cx: blob.x + (blob.w - 1) / 2, cy: blob.y + (blob.h - 1) / 2 }));
  const holes = [...dots, ...enclosedDiscs(image, frame)].sort((a, b) => a.cx - b.cx || a.cy - b.cy).map((blob, index) => {
    const { cx, cy } = blob;
    const u = (cx - frame.x) / frame.w, v = (frame.y + frame.h - 1 - cy) / frame.h;
    const [fx, fy] = axis === 0 ? [u, v] : [v, u];
    const drawn = ((axis === 0 ? blob.w * dims[0] / frame.w : blob.h * dims[0] / frame.h) + (axis === 0 ? blob.h * dims[1] / frame.h : blob.w * dims[1] / frame.w)) / 2;
    const x = Math.min(Math.max(fx, 0), 1) * dims[0], y = Math.min(Math.max(fy, 0), 1) * dims[1];
    return { id: `desenho-furo-${index + 1}`, type: 'hole', face: 'A', x, y,
      diameter: Math.min(Math.max(drawn, 5), Math.min(blob.ring ? 40 : 35, dims[1] * 0.6)), depth: null, through: null,
      estimated: true, source: blob.ring ? 'Desenho Promob · círculo vazado (posição estimada)' : 'Desenho Promob (posição estimada)' };
  });
  return { version: DRAWING_HOLES_VERSION, holes, axis, uncertainty_mm: mmPerPixel, edge_sides: analysis.sides || [],
    reason: holes.length ? '' : 'Nenhum furo marcado no desenho desta peça.' };
}
