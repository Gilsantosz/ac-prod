import { analyzeDiagram } from './pcpDiagram.mjs';
import { drawingAlignmentArrow, drawnHoleDiameter } from './pieceDrawingSymbols.mjs';
import { reconstructContour, rectangularDrawingFrame, innerDrawingFrame, internalDrawingProfiles, pixelToPiece, pieceToPixel, DRAWING_RECONSTRUCTION_VERSION } from './pieceDrawingContour.mjs';

// Holes drawn on the Promob drawing (filled dots inside the piece outline), placed on face A
// in millimetres. The drawing is a raster: positions carry about one pixel of uncertainty and
// diameters/depths are not encoded, so every hole is marked as estimated, never as a program.
export const DRAWING_HOLES_VERSION = DRAWING_RECONSTRUCTION_VERSION;
const MAX_PIXELS = 4_000_000;

/** Rebuilds the binary image from the lossless vector (ink rectangles) used by labels and reports. */
export function maskFromVector(vector) {
  const width = Number(vector?.width), height = Number(vector?.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS || !Array.isArray(vector.rects)) return null;
  const mask = new Uint8Array(width * height);
  if (vector.rects.length > 30000) return null;
  for (const rect of vector.rects) {
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isInteger)) return null;
    const [x, y, w, h] = rect;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) return null;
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

function interiorBlobs(image, frame, physicalFrame) {
  const { width, mask } = image, seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length), blobs = [];
  // Skip only the outline stroke itself; ink touching the outline is never a hole dot.
  const inset = Math.max(2, outlineStroke(image, frame) + 1);
  const x0 = physicalFrame ? physicalFrame.left[1] + 1 : frame.x + inset, x1 = physicalFrame ? physicalFrame.right[0] - 1 : frame.x + frame.w - 1 - inset,
    y0 = physicalFrame ? physicalFrame.top[1] + 1 : frame.y + inset, y1 = physicalFrame ? physicalFrame.bottom[0] - 1 : frame.y + frame.h - 1 - inset;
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
    blobs.push({ x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, count, touches });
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
  return Math.min(horizontal, vertical) / (blob.w * blob.h) >= 0.7;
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

const discOffsets = radius => {
  const out = [], r = Math.max(1, radius);
  for (let dy = -Math.floor(r); dy <= Math.floor(r); dy++) for (let dx = -Math.floor(r); dx <= Math.floor(r); dx++) if (dx * dx + dy * dy <= r * r) out.push([dx, dy]);
  return out;
};
const inkAround = (image, cx, cy, offsets) => {
  let ink = 0, total = 0;
  for (const [dx, dy] of offsets) {
    const x = Math.round(cx + dx), y = Math.round(cy + dy);
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
    total++; ink += image.mask[y * image.width + x];
  }
  return total ? ink / total : 0;
};
const ringInk = (image, cx, cy, radius) => {
  let ink = 0;
  for (let i = 0; i < 48; i++) {
    const a = i / 48 * Math.PI * 2, x = Math.round(cx + radius * Math.cos(a)), y = Math.round(cy + radius * Math.sin(a));
    if (x >= 0 && y >= 0 && x < image.width && y < image.height) ink += image.mask[y * image.width + x];
  }
  return ink / 48;
};

/**
 * Dots covered by other ink (grain arrows, text, dimension or symbol lines) merge with it into one
 * blob that is not a dot. Eroding the blob by most of the drawing's dot radius removes the thin
 * strokes and leaves a small solid core at the centre of each covered dot. A core counts only when
 * a full dot of the same size fits around it and the ring just outside is mostly blank, so thick
 * strokes, letters and filled areas are not mistaken for holes.
 */
function coveredDots(image, blob, radius) {
  if (!(radius >= 1.5) || blob.w < radius * 1.6 || blob.h < radius * 1.6 || blob.w * blob.h > 400_000) return [];
  const { width, mask } = image, erode = Math.max(1, Math.floor(radius * 0.6)), disc = discOffsets(erode);
  const core = new Uint8Array(blob.w * blob.h);
  for (let y = 0; y < blob.h; y++) for (let x = 0; x < blob.w; x++) {
    const gx = blob.x + x, gy = blob.y + y;
    if (!mask[gy * width + gx]) continue;
    let solid = true;
    for (const [dx, dy] of disc) {
      const px = gx + dx, py = gy + dy;
      if (px < 0 || py < 0 || px >= width || py >= image.height || !mask[py * width + px]) { solid = false; break; }
    }
    core[y * blob.w + x] = solid ? 1 : 0;
  }
  const seen = new Uint8Array(core.length), found = [], maxCore = 2 * (radius - erode) + 3;
  for (let start = 0; start < core.length; start++) {
    if (!core[start] || seen[start]) continue;
    const stack = [start]; seen[start] = 1;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, sx = 0, sy = 0, n = 0;
    while (stack.length) {
      const p = stack.pop(), x = p % blob.w, y = (p - x) / blob.w;
      n++; sx += x; sy += y; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = x + dx, qy = y + dy;
        if (qx < 0 || qy < 0 || qx >= blob.w || qy >= blob.h) continue;
        const q = qy * blob.w + qx;
        if (core[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    // Elongated or large cores are thick strokes or filled areas, never a single dot.
    if (maxX - minX + 1 > maxCore || maxY - minY + 1 > maxCore) continue;
    const cx = blob.x + sx / n, cy = blob.y + sy / n;
    if (inkAround(image, cx, cy, discOffsets(radius * 0.85)) < 0.9 || ringInk(image, cx, cy, radius * 1.6) > 0.5) continue;
    const r = Math.round(radius);
    found.push({ x: Math.round(cx) - r, y: Math.round(cy) - r, w: 2 * r + 1, h: 2 * r + 1, cx, cy, count: n, covered: true });
  }
  return found;
}

// Posições de uma grade num eixo: agrupa os centros, exige que cada intervalo seja um número
// inteiro de passos e ajusta origem + passo pelos grupos. Sem passo regular não há grade.
function gridAxis(values, tolerance) {
  const groups = [];
  for (const value of [...values].sort((a, b) => a - b)) {
    const last = groups.at(-1);
    if (last && value - last.max <= tolerance) { last.sum += value; last.n++; last.max = value; } else groups.push({ sum: value, n: 1, max: value });
  }
  const centers = groups.filter(group => group.n >= 2).map(group => group.sum / group.n);
  if (centers.length < 3) return null;
  const gaps = centers.slice(1).map((c, i) => c - centers[i]).sort((a, b) => a - b), rough = gaps[Math.floor(gaps.length / 2)];
  if (!(rough > tolerance * 2)) return null;
  // Índice de cada grupo pelo intervalo até o anterior: o passo medido em pixels inteiros
  // acumularia erro ao longo de 25 colunas se fosse contado sempre a partir da primeira.
  const index = [0];
  for (let i = 1; i < centers.length; i++) {
    const gap = centers[i] - centers[i - 1], k = Math.round(gap / rough);
    if (k < 1 || Math.abs(gap - k * rough) > tolerance) return null;
    index.push(index[i - 1] + k);
  }
  // Mínimos quadrados de c = origem + k·passo.
  const n = centers.length, sk = index.reduce((s, k) => s + k, 0), sc = centers.reduce((s, c) => s + c, 0);
  const skk = index.reduce((s, k) => s + k * k, 0), skc = index.reduce((s, k, i) => s + k * centers[i], 0);
  const step = (n * skc - sk * sc) / (n * skk - sk * sk), origin = (sc - step * sk) / n, count = index.at(-1) + 1;
  return centers.every((c, i) => Math.abs(origin + index[i] * step - c) <= tolerance) ? { origin, step, count } : null;
}

/**
 * Furos em grade (pegboard, filas de sistema 32): a grade se repete com passo fixo. Um nó sem
 * ponto limpo vira furo só onde o desenho tem tinta do tamanho do ponto, como quando a seta do
 * veio passa por cima. A fileira logo depois da última, cortada ao meio pela moldura, vira furo
 * de face quando a maior parte da fileira mostra a meia-lua do ponto do lado de dentro, separada
 * por branco: o centro fica na mesma grade, o símbolo é que não está em escala.
 */
function completeDotGrid(image, clean, covered, radius, physicalFrame) {
  if (clean.length < 6 || !(radius >= 1.5)) return covered;
  const tolerance = Math.max(1.5, radius * .6);
  const columns = gridAxis(clean.map(dot => dot.cx), tolerance), rows = gridAxis(clean.map(dot => dot.cy), tolerance);
  if (!columns || !rows || columns.step < radius * 2.2 || rows.step < radius * 2.2) return covered;
  if (clean.length < columns.count * rows.count * .6) return covered;
  const dots = [...clean], found = [];
  const taken = (x, y) => dots.some(dot => Math.abs(dot.cx - x) < columns.step / 2 && Math.abs(dot.cy - y) < rows.step / 2);
  // Dentro da grade, ponto achado sob a seta só vale no nó da grade e uma vez por nó.
  const node = (value, axis) => Math.abs(value - axis.origin - Math.round((value - axis.origin) / axis.step) * axis.step) <= tolerance;
  for (const dot of covered) if (node(dot.cx, columns) && node(dot.cy, rows) && !taken(dot.cx, dot.cy)) { dots.push(dot); found.push(dot); }
  const disc = discOffsets(radius * .85);
  const dot = (cx, cy, extra) => ({ x: Math.round(cx - radius), y: Math.round(cy - radius), w: Math.round(2 * radius) + 1, h: Math.round(2 * radius) + 1, cx, cy, ...extra });
  for (let j = 0; j < rows.count; j++) for (let i = 0; i < columns.count; i++) {
    const cx = columns.origin + i * columns.step, cy = rows.origin + j * rows.step;
    if (!taken(cx, cy) && inkAround(image, cx, cy, disc) >= .8) { const added = dot(cx, cy, { grid: true }); dots.push(added); found.push(added); }
  }
  if (!physicalFrame) return found;
  // Linha interna de cada lado da moldura e o sentido "para dentro" da peça.
  const inner = { top: physicalFrame.top[1] + 1, bottom: physicalFrame.bottom[0] - 1, left: physicalFrame.left[1] + 1, right: physicalFrame.right[0] - 1 };
  const outer = { top: physicalFrame.top[0], bottom: physicalFrame.bottom[1], left: physicalFrame.left[0], right: physicalFrame.right[1] };
  const ink = (x, y) => { x = Math.round(x); y = Math.round(y); return x >= 0 && y >= 0 && x < image.width && y < image.height && image.mask[y * image.width + x] === 1; };
  const lines = [
    { side: 'top', horizontal: true, at: rows.origin - rows.step, toward: 1 },
    { side: 'bottom', horizontal: true, at: rows.origin + rows.count * rows.step, toward: -1 },
    { side: 'left', horizontal: false, at: columns.origin - columns.step, toward: 1 },
    { side: 'right', horizontal: false, at: columns.origin + columns.count * columns.step, toward: -1 },
  ];
  for (const { side, horizontal, at, toward } of lines) {
    const line = inner[side], edge = outer[side];
    // O centro fica entre a linha interna (menos um raio) e a borda de fora da moldura.
    if (toward > 0 ? at < edge || at > line + radius : at > edge || at < line - radius) continue;
    // Quanto do ponto aparece do lado de dentro: o raio menos o que o centro passou da linha.
    const visible = radius - (line - at) * toward;
    if (visible < radius * .6) continue;
    const across = horizontal ? columns : rows, candidates = [];
    for (let k = 0; k < across.count; k++) {
      const along = across.origin + k * across.step, cx = horizontal ? along : at, cy = horizontal ? at : along;
      if (taken(cx, cy)) continue;
      let inside = 0, filled = 0;
      for (const [dx, dy] of disc) {
        const px = cx + dx, py = cy + dy, depth = ((horizontal ? py : px) - line) * toward;
        if (depth < 0) continue;
        inside++; filled += ink(px, py) ? 1 : 0;
      }
      // Branco dos dois lados logo acima da linha: meias-luas separadas, não uma faixa grossa.
      const probe = line + toward * Math.max(1, Math.min(visible - 1, radius * .5)), gap = Math.min(radius * 1.6, across.step / 2);
      const blank = horizontal ? !ink(cx - gap, probe) && !ink(cx + gap, probe) : !ink(probe, cy - gap) && !ink(probe, cy + gap);
      if (inside >= disc.length * .2 && filled >= inside * .8 && blank) candidates.push(dot(cx, cy, { clipped: side }));
    }
    if (candidates.length >= Math.max(2, across.count * .6)) found.push(...candidates);
  }
  return found;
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
    discs.push({ x: minX - stroke / 2, y: minY - stroke / 2, w: w + stroke, h: h + stroke, cx, cy, ring: true, inner: (w + h) / 4, stroke });
    if (discs.length > 500) break;
  }
  return discs;
}

/**
 * Edge-band sides marked (B1…) around the drawing, as piece faces. axis 0: image horizontal is
 * the length (X), image up is +Y; axis 1 is a clockwise raster rotation of 90°.
 */
export function drawingEdgeFaces(sides, axis, rotation = axis === 1 ? 90 : 0) {
  if (!Array.isArray(sides) || ![0, 1].includes(axis)) return [];
  const maps = {
    0: { left: 'X-', right: 'X+', top: 'Y+', bottom: 'Y-' },
    90: { left: 'Y-', right: 'Y+', top: 'X-', bottom: 'X+' },
    180: { left: 'X+', right: 'X-', top: 'Y-', bottom: 'Y+' },
    270: { left: 'Y+', right: 'Y-', top: 'X+', bottom: 'X-' },
  };
  const map = maps[rotation]; if (!map) return [];
  return [...new Set(sides.map(side => map[side]).filter(Boolean))];
}

/**
 * @param vector  drawing vector from the PCP image (label.DESENHO_VETOR)
 * @param rawCells the piece's CSV row, used to confirm which image axis is the length (F)
 * @param dimensions [length F, width G, thickness] in mm, as pieceBoxDimensions
 */
export function estimateDrawingHoles(vector, rawCells, dimensions, options = {}) {
  const image = maskFromVector(vector);
  if (!image) return { version: DRAWING_HOLES_VERSION, holes: [], annotations: [], reason: 'Desenho indisponível.' };
  return reconstructDrawing(image, rawCells, dimensions, { ...options, source: { ...options.source,
    vector_origin: vector.origin || [0,0], original_pixels: [vector.source_width || vector.width, vector.source_height || vector.height] } });
}

const pointInside = (p, path) => {
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const a = path[i], b = path[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
};

function diagonalTrace(image, blob, stroke) {
  if (Math.min(blob.w,blob.h) < stroke * 2 || Math.max(blob.w,blob.h) < Math.max(12,stroke*4)) return null;
  const points=[];let sx=0,sy=0,xx=0,yy=0,xy=0;
  for(let y=blob.y;y<blob.y+blob.h;y++)for(let x=blob.x;x<blob.x+blob.w;x++)if(image.mask[y*image.width+x]) {
    points.push([x,y]);sx+=x;sy+=y;xx+=x*x;yy+=y*y;xy+=x*y;
  }
  const n=points.length;if(n<12)return null;
  const cx=sx/n,cy=sy/n,angle=.5*Math.atan2(2*(xy/n-cx*cy),xx/n-cx*cx-yy/n+cy*cy),ux=Math.cos(angle),uy=Math.sin(angle);
  let min=Infinity,max=-Infinity,across=0;
  for(const [x,y]of points){const u=(x-cx)*ux+(y-cy)*uy;min=Math.min(min,u);max=Math.max(max,u);across=Math.max(across,Math.abs(-(x-cx)*uy+(y-cy)*ux));}
  if(across>stroke*.8 || max-min<stroke*6)return null;
  return [[cx+min*ux,cy+min*uy],[cx+max*ux,cy+max*uy]];
}

/**
 * Direção de um glifo de seta de veio ("<", ">", "^", "v"): a ponta fica só no meio da faixa
 * de um lado e as duas pernas ficam nas pontas do outro, com vazio entre elas. Triângulo cheio
 * (seta da face de alinhamento), letra "A" (tem barra entre as pernas) e textos não passam.
 */
function chevronDirection(image, blob) {
  if (blob.touches || blob.w < 5 || blob.h < 5 || blob.w > 64 || blob.h > 64 || blob.w > blob.h * 2.2 || blob.h > blob.w * 2.2) return null;
  const fill = blob.count / (blob.w * blob.h);
  if (fill < 0.15 || fill > 0.62) return null;
  const { width, mask } = image;
  // along = eixo para onde a seta aponta; across = eixo das pernas.
  const test = (horizontal, tipFirst) => {
    const along = horizontal ? blob.w : blob.h, across = horizontal ? blob.h : blob.w;
    const ink = (a, c) => mask[(blob.y + (horizontal ? c : a)) * width + blob.x + (horizontal ? a : c)] === 1;
    const band = (from, to) => { const hits = []; for (let a = Math.floor(from); a < Math.ceil(to); a++) for (let c = 0; c < across; c++) if (ink(a, c)) hits.push(c / (across - 1)); return hits; };
    const tip = tipFirst ? band(0, along * 0.25) : band(along * 0.75, along), legs = tipFirst ? band(along * 0.75, along) : band(0, along * 0.25);
    if (!tip.length || tip.some(c => c < 0.2 || c > 0.8)) return false;
    if (!legs.some(c => c < 0.3) || !legs.some(c => c > 0.7) || legs.some(c => c > 0.4 && c < 0.6)) return false;
    // Sem barra ligando as pernas na metade aberta (o "A" tem).
    for (let a = Math.floor(along * (tipFirst ? 0.4 : 0.15)); a < Math.ceil(along * (tipFirst ? 0.85 : 0.6)); a++) {
      let run = 0;
      for (let c = 0; c < across; c++) { run = ink(a, c) ? run + 1 : 0; if (run >= across * 0.6) return false; }
    }
    return true;
  };
  return test(true, true) ? '<' : test(true, false) ? '>' : test(false, true) ? '^' : test(false, false) ? 'v' : null;
}

/**
 * Setas do veio no meio da peça ("<< >>" ou "^^ vv"): pelo menos dois glifos do mesmo eixo,
 * lado a lado nesse eixo. Devolve o eixo da imagem ('x' ou 'y') ou null se não houver ou se
 * houver setas nos dois eixos.
 */
export function drawingGrainArrows(image, blobs) {
  const glyphs = blobs.map(blob => ({ blob, d: chevronDirection(image, blob) })).filter(g => g.d);
  const aligned = (family, horizontal) => {
    const list = glyphs.filter(g => family.includes(g.d));
    return list.filter(g => list.some(o => o !== g && (horizontal
      ? Math.abs((g.blob.y + g.blob.h / 2) - (o.blob.y + o.blob.h / 2)) <= Math.max(g.blob.h, o.blob.h) / 2 && Math.abs(g.blob.x - o.blob.x) <= Math.max(g.blob.w, o.blob.w) * 6
      : Math.abs((g.blob.x + g.blob.w / 2) - (o.blob.x + o.blob.w / 2)) <= Math.max(g.blob.w, o.blob.w) / 2 && Math.abs(g.blob.y - o.blob.y) <= Math.max(g.blob.h, o.blob.h) * 6)));
  };
  const x = aligned('<>', true), y = aligned('^v', false);
  if (!x.length === !y.length) return null;
  const used = x.length ? x : y;
  const order = [...used].sort((a, b) => x.length ? a.blob.x - b.blob.x : a.blob.y - b.blob.y).map(g => g.d).join('');
  return { axis: x.length ? 'x' : 'y', glyphs: order.replace(/([<^])([>v])/g, '$1 $2'),
    region: { x: Math.min(...used.map(g => g.blob.x)), y: Math.min(...used.map(g => g.blob.y)),
      width: Math.max(...used.map(g => g.blob.x + g.blob.w)) - Math.min(...used.map(g => g.blob.x)), height: Math.max(...used.map(g => g.blob.y + g.blob.h)) - Math.min(...used.map(g => g.blob.y)) } };
}

// Pedaços de traço (vizinhança de 8) da tinta que sobrou dentro de um borrão.
function strokeParts(image, blob) {
  const { width, mask } = image, seen = new Uint8Array(blob.w * blob.h), parts = [];
  for (let start = 0; start < seen.length; start++) {
    const sx = start % blob.w, sy = (start - sx) / blob.w;
    if (seen[start] || !mask[(blob.y + sy) * width + blob.x + sx]) continue;
    const stack = [start], points = []; seen[start] = 1;
    while (stack.length) {
      const p = stack.pop(), x = p % blob.w, y = (p - x) / blob.w;
      points.push([blob.x + x, blob.y + y]);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = x + dx, qy = y + dy, q = qy * blob.w + qx;
        if (qx >= 0 && qy >= 0 && qx < blob.w && qy < blob.h && !seen[q] && mask[(blob.y + qy) * width + blob.x + qx]) { seen[q] = 1; stack.push(q); }
      }
    }
    if (points.length >= 4) parts.push(points);
  }
  return parts;
}

/**
 * Sentido de um pedaço de seta pela ponta: a parte mais perto do meio da faixa é a ponta e a parte
 * mais longe são as pernas. Na faixa deitada, ponta à esquerda das pernas é "<"; em pé, ponta acima
 * é "^". Vale para a seta inteira, para a seta sem uma perna e para a perna solta.
 */
function arrowPart(points, axis, middle, minSpan) {
  const across = p => axis === 'x' ? p[1] : p[0], along = p => axis === 'x' ? p[0] : p[1], dist = p => Math.abs(across(p) - middle);
  const sorted = [...points].sort((p, q) => dist(p) - dist(q)), k = Math.max(2, Math.floor(sorted.length / 3));
  const near = sorted.slice(0, k), far = sorted.slice(-k), mean = (list, f) => list.reduce((s, p) => s + f(p), 0) / list.length;
  const run = mean(far, along) - mean(near, along), rise = mean(far, dist) - mean(near, dist);
  if (Math.abs(run) < minSpan || rise < minSpan / 2 || rise / Math.abs(run) > 4) return null;
  return { d: run > 0 ? (axis === 'x' ? '<' : '^') : (axis === 'x' ? '>' : 'v'), along: mean(points, along),
    a: points.some(p => across(p) < middle - .5), b: points.some(p => across(p) > middle + .5) };
}

/**
 * Setas do veio desenhadas por cima dos furos (pegboard) grudam neles num borrão só e não passam
 * como glifo. Apaga os pontos já achados (com 1 px de folga para a borda do ponto) numa cópia do
 * desenho. Se as setas saem inteiras, valem como no desenho limpo. Se o ponto comeu a ponta ou
 * parte da perna, lê as pernas que sobraram: na faixa deitada, acima do meio "/" é perna de "<"
 * e "\" é de ">", abaixo do meio é o contrário; na faixa em pé, à esquerda do meio "/" é de "^"
 * e "\" é de "v". Cada sentido precisa das pernas dos dois lados do meio, os sentidos não podem
 * se misturar ao longo da faixa e qualquer perna fora do padrão anula a leitura. Só roda quando
 * algum borrão recusado encosta num ponto.
 */
function arrowsOverDots(image, frame, physicalFrame, rejected, dots, radius) {
  const reach = radius + 1;
  const merged = rejected.filter(blob => !blob.touches && dots.some(dot => dot.cx >= blob.x - reach && dot.cx <= blob.x + blob.w - 1 + reach
    && dot.cy >= blob.y - reach && dot.cy <= blob.y + blob.h - 1 + reach));
  if (!merged.length) return null;
  const { width, height } = image, mask = image.mask.slice(), disc = discOffsets(reach);
  for (const dot of dots) for (const [dx, dy] of disc) {
    const x = Math.round(dot.cx + dx), y = Math.round(dot.cy + dy);
    if (x >= 0 && y >= 0 && x < width && y < height) mask[y * width + x] = 0;
  }
  const clean = { ...image, mask };
  const whole = drawingGrainArrows(clean, interiorBlobs(clean, frame, physicalFrame));
  if (whole) return whole;
  // Pedaço menor que o raio do ponto (ponta de perna que saiu do ponto, sobra da borda) não decide.
  const extent = part => Math.max(...[0, 1].map(i => Math.max(...part.map(p => p[i])) - Math.min(...part.map(p => p[i])) + 1));
  const parts = merged.flatMap(blob => strokeParts(clean, blob)).filter(part => extent(part) >= radius);
  if (parts.length < 2) return null;
  const all = parts.flat(), xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 };
  const axis = box.w >= box.h * 1.5 ? 'x' : box.h >= box.w * 1.5 ? 'y' : null;
  if (!axis) return null;
  const middle = axis === 'x' ? box.y + (box.h - 1) / 2 : box.x + (box.w - 1) / 2, minSpan = Math.max(2, radius * .3);
  const legs = parts.map(part => arrowPart(part, axis, middle, minSpan));
  // Pedaço sem sentido claro (sobra da borda do ponto, traço reto) anula a leitura.
  if (legs.length < 3 || legs.some(leg => !leg)) return null;
  const [first, second] = axis === 'x' ? ['<', '>'] : ['^', 'v'];
  const families = [first, second].map(d => legs.filter(leg => leg.d === d)).filter(list => list.length);
  if (families.some(list => !list.some(leg => leg.a) || !list.some(leg => leg.b))) return null;
  if (families.length === 2) {
    const span = list => [Math.min(...list.map(leg => leg.along)), Math.max(...list.map(leg => leg.along))];
    const [p, q] = families.map(span);
    if (!(p[1] < q[0] || q[1] < p[0])) return null;
    families.sort((u, v) => span(u)[0] - span(v)[0]);
  }
  return { axis, glyphs: families.map(list => list[0].d.repeat(2)).join(' '), region: { x: box.x, y: box.y, width: box.w, height: box.h } };
}

const edgeMarkPoint = (mark, dims) => mark.side === 'X-' ? [0, mark.along] : mark.side === 'X+' ? [dims[0], mark.along] : mark.side === 'Y-' ? [mark.along, 0] : [mark.along, dims[1]];

// O PCP escreve a medida com a precisão dele ("1086,7") e o cadastro pode guardar mais casas
// (1086,69): diferença dentro do arredondamento da célula não é divergência.
function pcpDimensionConflicts(rawCells, dims) {
  return [5, 6, 7].flatMap((cell, i) => {
    const text = String(rawCells?.[cell] || '').trim().replace(',', '.'), n = Number(text);
    if (!(n > 0)) return [];
    const decimals = text.includes('.') ? text.split('.')[1].length : 0, rounding = .5 * 10 ** -decimals;
    return Math.abs(n - dims[i]) > Math.max(.001, rounding) + 1e-9 ? [{ axis: ['F / X', 'G / Y', 'H / espessura'][i], pcp_mm: n, registered_mm: dims[i] }] : [];
  });
}

/** The same calibrated perimeter/marks feed 3D, the original overlay and technical review. */
/** Traço comprido com um furo ou letra colado nele: fica só com as fileiras em que a tinta vai de ponta a ponta. */
function straightCore({ width, mask }, blob, stroke) {
  const horizontal = blob.w >= blob.h, long = horizontal ? blob.w : blob.h, across = horizontal ? blob.h : blob.w;
  if (across <= stroke * 1.5 || long <= across * 6) return blob;
  const inked = Array.from({ length: across }, (_, i) => { let ink = 0; for (let a = 0; a < long; a++) ink += mask[horizontal ? (blob.y + i) * width + blob.x + a : (blob.y + a) * width + blob.x + i] ? 1 : 0; return ink >= long * .9; });
  const first = inked.indexOf(true), last = inked.lastIndexOf(true);
  if (first < 0 || last - first === across - 1 || inked.slice(first, last + 1).includes(false)) return blob;
  return { ...blob, ...(horizontal ? { y: blob.y + first, h: last - first + 1 } : { x: blob.x + first, w: last - first + 1 }), source: blob };
}

/** Mais largo que isto, o traço já é um rasgo com as duas linhas emendadas pela caneta. */
const mergedGroove = (across, stroke) => across > stroke * 1.15 + 1 && across <= stroke * 2.2;
/**
 * Linhas que vão de borda a borda e encostam no contorno: a tinta emenda com ele e elas não viram um
 * traço solto. Sem isto o branco entre a borda e a linha passava por rebaixo no lugar do rasgo.
 */
function touchingLines({ width, mask }, region, stroke, known) {
  const half = stroke / 2 + 1, out = [];
  for (const horizontal of [true, false]) {
    const [a0, aSize, b0, bSize] = horizontal ? [region.x, region.width, region.y, region.height] : [region.y, region.height, region.x, region.width];
    const from = Math.ceil(a0 + half), to = Math.floor(a0 + aSize - half), first = Math.ceil(b0 + half), last = Math.floor(b0 + bSize - half);
    if (to - from < stroke * 4) continue;
    const inked = b => { let ink = 0; for (let a = from; a <= to; a++) ink += mask[horizontal ? b * width + a : a * width + b] ? 1 : 0; return ink >= (to - from + 1) * .97; };
    for (let b = first; b <= last; b++) {
      if (!inked(b)) continue;
      const start = b; while (b < last && inked(b + 1)) b++;
      const across = b - start + 1, blob = horizontal ? { x: from, y: start, w: to - from + 1, h: across } : { x: start, y: from, w: across, h: to - from + 1 };
      if (start === first || b === last || across < stroke * .6 || across > stroke * 2.2) continue;
      if (!known.some(k => k.x < blob.x + blob.w && blob.x < k.x + k.w && k.y < blob.y + blob.h && blob.y < k.y + k.h)) out.push(blob);
    }
  }
  return out;
}

/** Fundo de 6 mm encaixa em canal de 6,5 mm: largura usada quando a caneta emenda o canal com a borda. */
const GROOVE_WIDTH_MM = 6.5;
/**
 * Canal colado na borda em desenho pequeno: as duas linhas dele somem dentro do contorno, que fica mais
 * grosso de um lado só. O contorno volta à grossura dos outros lados (senão a peça encolhe e os furos saem
 * do lugar) e o fim da tinta vira a linha de dentro do canal. Só vale quando a rota do PCP manda abrir canal.
 */
function splitGrooveBorder(frame) {
  if (!frame || frame.cropped) return { frame, groove: null };
  const sides = ['top', 'bottom', 'left', 'right'].map(side => ({ side, band: frame[side], across: frame[side][1] - frame[side][0] + 1 })).sort((a, b) => b.across - a.across);
  const [widest, second, usual] = sides;
  if (widest.across < usual.across + 2 || second.across > usual.across + 1) return { frame, groove: null };
  const low = widest.side === 'top' || widest.side === 'left', [from, to] = widest.band, band = low ? [from, from + usual.across - 1] : [to - usual.across + 1, to];
  const fixed = { ...frame, [widest.side]: band }, { left, right, top, bottom } = fixed;
  delete fixed.thick_side; delete fixed.thin_stroke;
  Object.assign(fixed, { x: (left[0] + left[1]) / 2, y: (top[0] + top[1]) / 2, width: (right[0] + right[1] - left[0] - left[1]) / 2, height: (bottom[0] + bottom[1] - top[0] - top[1]) / 2 });
  return { frame: fixed, groove: { horizontal: widest.side === 'top' || widest.side === 'bottom', low, end: low ? to : from, band: widest.band } };
}
function hiddenGroove({ horizontal, low, end }, region, stroke, mmPerPixel) {
  const across = GROOVE_WIDTH_MM / mmPerPixel[horizontal ? 1 : 0] + stroke, start = low ? end + 1 - across : end;
  const blob = horizontal ? { x: region.x, y: start, w: region.width, h: across } : { x: start, y: region.y, w: across, h: region.height };
  return { horizontal, at: start + across / 2, paired: true, assumedWidth: GROOVE_WIDTH_MM, blob };
}

/** Quadro lido do desenho, em mm da peça: retângulo do vão e a largura média da moldura. */
function framePart({ x0, y0, x1, y1 }, calibration, dims) {
  const points = [pixelToPiece([x0, y0], calibration), pixelToPiece([x1, y1], calibration)], low = [0, 1].map(i => Math.min(points[0][i], points[1][i])), high = [0, 1].map(i => Math.max(points[0][i], points[1][i]));
  const margins = { 'X-': low[0], 'X+': dims[0] - high[0], 'Y-': low[1], 'Y+': dims[1] - high[1] }, width = Object.values(margins).reduce((sum, n) => sum + n, 0) / 4;
  return { width_mm: width, margins_mm: margins, uncertainty_mm: Math.max(1, calibration.uncertainty.localization_mm || 0), rect: [...low, ...high] };
}

export function reconstructDrawing(image, rawCells, dimensions, options = {}) {
  const dims = dimensions?.map(Number), drawnFrame = rectangularDrawingFrame(image), grooved = /\bCANAL\b/.test(String(rawCells?.[26] || ''));
  const { frame: rectangularFrame, groove } = grooved ? splitGrooveBorder(drawnFrame) : { frame: drawnFrame, groove: null };
  const result = reconstructContour(image, dims, { ...options, rectangularFrame });
  const { calibration, profile } = result;
  const base = { version: DRAWING_HOLES_VERSION, ...result, holes: [], annotations: [], operations: [], edge_sides: [],
    source: options.source, reason: calibration.reason || '', dimensions_mm: dims };
  if (!profile) return base;
  // Barra cheia (régua, filete): sem branco dentro não há como separar furo de traço; a peça é o
  // retângulo das medidas do PCP e as marcas ficam para a conferência.
  if (result.solid_bar) {
    const conflicts = pcpDimensionConflicts(rawCells, dims);
    calibration.dimension_conflicts = conflicts;
    if (conflicts.length) return { ...base, calibration: { ...calibration, status: 'conflict', reason: 'Medidas cadastradas divergem da linha exata do PCP.' }, profile: null };
    return { ...base, axis: calibration.horizontal_axis, uncertainty_mm: calibration.uncertainty.localization_mm,
      reason: 'Peça estreita desenhada como barra cheia: contorno pelas medidas do PCP, sem marcas de usinagem legíveis.' };
  }
  const r = calibration.source_region, stroke = result.stroke_pixels;
  const frame = { x: Math.max(0, Math.floor(r.x - stroke / 2)), y: Math.max(0, Math.floor(r.y - stroke / 2)),
    w: Math.ceil(r.width + stroke), h: Math.ceil(r.height + stroke) };
  frame.w = Math.min(frame.w, image.width - frame.x); frame.h = Math.min(frame.h, image.height - frame.y);
  // O resto da borda engrossada é o canal, não um traço solto.
  const blobs = interiorBlobs(image, frame, rectangularFrame).filter(blob => !groove || (groove.horizontal ? blob.y > groove.band[1] || blob.y + blob.h - 1 < groove.band[0] : blob.x > groove.band[1] || blob.x + blob.w - 1 < groove.band[0]));
  const rejected = [];
  const dots = blobs.flatMap(blob => {
    if (isFilledDot(image, blob, frame)) return [blob];
    const twins = twinDots(image, blob, frame);
    if (!twins.length) rejected.push(blob);
    return twins;
  }).map(blob => ({ ...blob, cx: blob.x + (blob.w - 1) / 2, cy: blob.y + (blob.h - 1) / 2 }));
  // Same-size dots hidden under arrows, text or lines (the dot size comes from the clean dots).
  let dotRadius = null;
  if (dots.length >= 2) {
    const sizes = dots.map(dot => (dot.w + dot.h) / 4).sort((a, b) => a - b), radius = sizes[Math.floor(sizes.length / 2)];
    const covered = rejected.flatMap(blob => coveredDots(image, blob, radius));
    dots.push(...completeDotGrid(image, [...dots], covered, radius, rectangularFrame));
    dotRadius = radius;
  }
  // Setas do veio: não são usinagem; dizem o sentido da madeira (eixo da imagem → eixo da peça).
  const arrows = drawingGrainArrows(image, blobs) || (dotRadius ? arrowsOverDots(image, frame, rectangularFrame, rejected, dots, dotRadius) : null);
  const grainAxis = arrows ? (arrows.axis === 'x' ? calibration.horizontal_axis : 1 - calibration.horizontal_axis) : null;
  const grain = arrows ? { state: 'source', mode: grainAxis === 0 ? 'longitudinal' : 'transverse', angle: grainAxis === 0 ? 0 : 90, axis: grainAxis === 0 ? 'F' : 'G', glyphs: arrows.glyphs,
    source: { ...options.source, kind: 'drawing_grain_arrows', name: 'Setas de veio do desenho do PCP', pixel_region: arrows.region } } : null;
  const source = (blob, kind) => ({ ...options.source, kind, parser_version: DRAWING_HOLES_VERSION,
    pixel_region: { x: blob.x, y: blob.y, width: blob.w, height: blob.h },
    original_pixel_region: { x: blob.x + (options.source?.vector_origin?.[0] || 0), y: blob.y + (options.source?.vector_origin?.[1] || 0), width: blob.w, height: blob.h },
    uncertainty: calibration.uncertainty });
  // Branco fechado em parte pelo próprio ponto (seta ou traço cruzando o furo) não é círculo: um
  // círculo desenhado tem o traço dele inteiro entre o miolo e o ponto vizinho.
  const discs = enclosedDiscs(image, frame).filter(ring => !dots.some(dot => {
    const distance = Math.hypot(dot.cx - ring.cx, dot.cy - ring.cy);
    return distance < Math.max(dot.w, dot.h) / 2 || distance < ring.inner + Math.max(dot.w, dot.h) / 2 + Math.max(1, ring.stroke / 2);
  }));
  const holes = [...dots, ...discs].sort((a, b) => a.cx - b.cx || a.cy - b.cy).flatMap((blob, index) => {
    const [x, y] = pixelToPiece([blob.cx, blob.cy], calibration);
    if (!pointInside([x, y], profile.path)) return [];
    // O diâmetro desenhado é evidência, não medida conferida: `diameter` continua pendente.
    const drawn = blob.ring || blob.clipped || blob.grid || blob.covered ? null : drawnHoleDiameter(image, blob, { stroke, mmPerPixel: calibration.mm_per_pixel });
    return [{ id: `desenho-furo-${index + 1}`, type: 'hole', face: options.face || null, display_face: options.face || 'A', x, y, ...(drawn ? { drawn } : {}),
      diameter: null, depth: null, through: null, estimated: true, state: 'pending',
      source: source(blob, blob.ring ? 'raster_circle' : blob.clipped ? 'raster_clipped_center' : blob.grid ? 'raster_grid_center' : blob.covered ? 'raster_covered_center' : 'raster_center'),
      pending_parameters: ['face', 'diameter', 'depth', 'through'], confirmed: {} }];
  });
  // Thin straight traces can be grooves, folds, dimensions or direction marks. Keep
  // their geometry as evidence; only a section/depth from a reference makes a cut.
  const lineCandidates = blobs.map(blob => straightCore(image, blob, stroke)).filter(b => (b.w >= Math.max(12, stroke * 4) && b.h <= stroke * 2.2 && b.w > b.h * 6)
    || (b.h >= Math.max(12, stroke * 4) && b.w <= stroke * 2.2 && b.h > b.w * 6));
  const traces = [...lineCandidates, ...(profile.path.length === 4 ? touchingLines(image, r, stroke, lineCandidates) : [])];
  let lines = traces.map(blob => { const horizontal = blob.w >= blob.h, across = horizontal ? blob.h : blob.w; return { blob: { ...blob }, horizontal, at: (horizontal ? blob.y : blob.x) + across / 2, paired: mergedGroove(across, stroke) }; });
  // Rasgo = duas linhas vizinhas: junta primeiro o par mais próximo, e cada linha entra num par só.
  const widest = horizontal => Math.min(stroke * 4, 40 / calibration.mm_per_pixel[horizontal ? 1 : 0]);
  const pairs = lines.flatMap((one, i) => lines.slice(i + 1).map(two => ({ one, two, gap: Math.abs(one.at - two.at) })))
    .filter(({ one, two, gap }) => !one.paired && !two.paired && one.horizontal === two.horizontal && gap <= widest(one.horizontal)
      && Math.abs(one.horizontal ? one.blob.x - two.blob.x : one.blob.y - two.blob.y) <= stroke * 2).sort((x, y) => x.gap - y.gap);
  for (const { one, two } of pairs) {
    if (one.paired || two.paired) continue;
    const x = Math.min(one.blob.x, two.blob.x), y = Math.min(one.blob.y, two.blob.y);
    one.blob = { x, y, w: Math.max(one.blob.x + one.blob.w, two.blob.x + two.blob.w) - x, h: Math.max(one.blob.y + one.blob.h, two.blob.y + two.blob.h) - y };
    one.paired = two.paired = true; two.used = true;
  }
  lines = lines.filter(line => !line.used);
  if (groove && !lines.some(line => line.paired)) lines.push(hiddenGroove(groove, r, stroke, calibration.mm_per_pixel));
  const marks = lines.flatMap(({ blob, horizontal, paired, assumedWidth }, index) => {
    const center = [blob.x + (blob.w - 1) / 2, blob.y + (blob.h - 1) / 2];
    const [x, y] = pixelToPiece(center, calibration);
    if (!pointInside([x, y], profile.path)) return [];
    const path = (horizontal ? [[blob.x, center[1]], [blob.x + blob.w - 1, center[1]]] : [[center[0], blob.y], [center[0], blob.y + blob.h - 1]]).map(p => pixelToPiece(p, calibration));
    return [{ id: `desenho-traco-${index + 1}`, type: paired ? 'slot' : 'linear_mark', face: options.face || null, display_face: options.face || 'A',
      x, y, path, width: null, ...(assumedWidth ? { assumed_width_mm: assumedWidth } : {}), depth: null, through: null, end_style: null, estimated: true, state: 'pending',
      pending_parameters: paired ? ['face', 'width', 'depth', 'through', 'end_style'] : ['interpretation', 'face', 'section', 'depth'],
      source: source(blob, paired ? 'raster_parallel_lines' : 'raster_line'), confirmed: {} }];
  });
  for (const blob of blobs.filter(blob => !lineCandidates.some(line => line === blob || line.source === blob))) {
    const pixelPath=diagonalTrace(image,blob,stroke);if(!pixelPath)continue;
    const path=pixelPath.map(p=>pixelToPiece(p,calibration)),x=(path[0][0]+path[1][0])/2,y=(path[0][1]+path[1][1])/2;
    if(!pointInside([x,y],profile.path))continue;
    marks.push({id:`desenho-traco-${marks.length+1}`,type:'linear_mark',face:options.face||null,display_face:options.face||'A',x,y,path,
      width:null,depth:null,through:null,end_style:null,estimated:true,state:'pending',confirmed:{},
      pending_parameters:['interpretation','face','section','depth'],source:source(blob,'raster_diagonal_line')});
  }
  // Moldura (Gallardo, provençal): retângulo com a mesma folga dos quatro lados. Vira medida do quadro, não furo.
  const ring = profile.path.length === 4 ? innerDrawingFrame(image, r, stroke, calibration.mm_per_pixel) : null, innerFrame = ring && framePart(ring, calibration, dims);
  const framed = Boolean(innerFrame) && /\b(?:GALLARDO|PROVENCAL|TREVISO|MOLDURA)\b/i.test(String(rawCells?.[11] || ''));
  const profiles = internalDrawingProfiles(image, r, stroke).filter(blob => !(framed && blob.x >= ring.x0 && blob.y >= ring.y0 && blob.x + blob.w <= ring.x1 + 1 && blob.y + blob.h <= ring.y1 + 1 && blob.w * blob.h > (ring.x1 - ring.x0) * (ring.y1 - ring.y0) * .7) && !marks.some(mark => {
    const region = mark.source.pixel_region;
    if (blob.x >= region.x - stroke && blob.y >= region.y - stroke && blob.x + blob.w <= region.x + region.width + stroke && blob.y + blob.h <= region.y + region.height + stroke) return true;
    // O branco que sobra ao lado de um rasgo de borda a borda é a própria chapa, não um rebaixo.
    const across = region.width >= region.height, spans = across ? blob.x <= r.x + stroke && blob.x + blob.w >= r.x + r.width - stroke : blob.y <= r.y + stroke && blob.y + blob.h >= r.y + r.height - stroke;
    const beside = across ? Math.min(Math.abs(blob.y + blob.h - region.y), Math.abs(region.y + region.height - blob.y)) : Math.min(Math.abs(blob.x + blob.w - region.x), Math.abs(region.x + region.width - blob.x));
    return mark.type === 'slot' && spans && beside <= stroke / 2;
  })).map((blob, index) => {
    const [x,y] = pixelToPiece([blob.x + blob.w / 2, blob.y + blob.h / 2], calibration);
    return { id: `desenho-perfil-${index + 1}`, type: 'pocket', face: options.face || null, display_face: options.face || 'A', x, y,
      path: blob.path.map(p => pixelToPiece(p, calibration)), width: null, depth: null, through: null, state: 'pending', estimated: true,
      pending_parameters: ['face','path','depth','through'], source: source(blob, 'raster_internal_profile'), confirmed: {} };
  });
  // Furos de topo: meias-luas coladas na fita. A face é a borda onde a marca está; diâmetro,
  // profundidade e passante/cego continuam pendentes. drawing_xy guarda o ponto na vista A/B
  // do desenho, usado só para sobrepor a marca ao original.
  // A meia-lua de uma fileira da grade cortada pela moldura já virou furo de face: não repete como topo.
  const clipped = dots.filter(dot => dot.clipped);
  const edgeMarks = (result.edge_marks || []).filter(mark => {
    const [px, py] = pieceToPixel(edgeMarkPoint(mark, dims), calibration);
    return !clipped.some(dot => Math.hypot(dot.cx - px, dot.cy - py) <= dot.w + stroke);
  });
  const edgeHoles = edgeMarks.map((mark, index) => {
    const along = mark.along, drawingXY = edgeMarkPoint(mark, dims);
    const [px, py] = pieceToPixel(drawingXY, calibration), half = Math.max(6, Math.ceil(mark.width_mm / Math.max(...calibration.mm_per_pixel) / 2));
    return { id: `desenho-topo-${index + 1}`, type: 'hole', face: mark.side, display_face: mark.side, x: along, y: dims[2] / 2, drawing_xy: drawingXY,
      diameter: null, depth: null, through: null, estimated: true, state: 'pending', edge_mark: { side: mark.side, extent_mm: mark.width_mm, reach_mm: mark.depth_mm },
      source: source({ x: Math.round(px - half), y: Math.round(py - half), w: half * 2, h: half * 2 }, 'raster_edge_mark'),
      pending_parameters: ['diameter', 'depth', 'through'], confirmed: {} };
  });
  // Seta "A": borda que encosta no ponto zero da máquina (lado da imagem → borda da peça).
  const arrow = drawingAlignmentArrow(image, r, stroke);
  const alignment = arrow ? { face: drawingEdgeFaces([arrow.side], calibration.horizontal_axis, calibration.rotation_degrees)[0] || null, side: arrow.side,
    at: pixelToPiece(arrow.side === 'top' || arrow.side === 'bottom' ? [arrow.at, r.y] : [r.x, arrow.at], calibration), state: 'source',
    source: { ...options.source, kind: 'drawing_alignment_arrow', name: 'Seta da face de alinhamento do desenho do PCP', pixel_region: arrow.region } } : null;
  const edge = analyzeDiagram(image, Array.isArray(rawCells) ? [{ raw_cells: rawCells }] : []);
  const conflicts = pcpDimensionConflicts(rawCells, dims);
  calibration.dimension_conflicts = conflicts;
  // A conflicting occurrence cannot borrow another set of scales silently.
  if (conflicts.length) return { ...base, calibration: { ...calibration, status: 'conflict', reason: 'Medidas cadastradas divergem da linha exata do PCP.' }, profile: null };
  return { ...base, edge_marks: edgeMarks, holes, annotations: [...holes, ...edgeHoles, ...marks, ...profiles], axis: calibration.horizontal_axis, grain, alignment, inner_frame: innerFrame,
    // Borda do perfil puxador: o lado que o Promob desenha com o traço grosso.
    handle_face: result.profile_side ? drawingEdgeFaces([result.profile_side.side], calibration.horizontal_axis, calibration.rotation_degrees)[0] || null : null,
    edge_sides: edge.sides || [], uncertainty_mm: calibration.uncertainty.localization_mm,
    reason: [result.profile_side ? 'Lado do perfil puxador desenhado sem a faixa do perfil: peça completada pelas medidas do PCP nesse lado; furos medidos a partir do lado oposto.' : '',
      holes.length || edgeHoles.length || marks.length || profiles.length || framed ? '' : 'Nenhuma marca de usinagem identificada no desenho.'].filter(Boolean).join(' ') };
}
