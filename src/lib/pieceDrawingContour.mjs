// Raster coordinates refer to pixel centres; canonical XY is mm, origin lower-left of A.
// Geometry is a visual reconstruction. Stroke width bounds localization, not shop tolerance.
import { borderSamples, fitContourArcs } from './pieceContourArcs.mjs';
export const DRAWING_RECONSTRUCTION_VERSION = 'piece-drawing-7';
const positive = n => Number.isFinite(n) && n > 0;
const area = points => points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p[0] * q[1] - p[1] * q[0]; }, 0) / 2;

export function pixelToPiece(point, calibration) {
  const { source_region: r, dimensions_mm: d, rotation_degrees: rotation = 0 } = calibration;
  const u = (point[0] - r.x) / r.width, v = 1 - (point[1] - r.y) / r.height;
  if (rotation === 90) return [(1 - v) * d[0], u * d[1]];
  if (rotation === 180) return [(1 - u) * d[0], (1 - v) * d[1]];
  if (rotation === 270) return [v * d[0], (1 - u) * d[1]];
  return [u * d[0], v * d[1]];
}
export function pieceToPixel(point, calibration) {
  const { source_region: r, dimensions_mm: d, rotation_degrees: rotation = 0 } = calibration;
  const x = point[0] / d[0], y = point[1] / d[1];
  const [u, v] = rotation === 90 ? [y, 1 - x] : rotation === 180 ? [1 - x, 1 - y] : rotation === 270 ? [1 - y, x] : [x, y];
  return [r.x + u * r.width, r.y + (1 - v) * r.height];
}

function components(mask, width, height, predicate = v => !!v) {
  const seen = new Uint8Array(mask.length), queue = new Int32Array(mask.length), result = [];
  for (let i = 0; i < mask.length; i++) {
    if (seen[i] || !predicate(mask[i])) continue;
    let start = 0, end = 1, x0 = width, x1 = 0, y0 = height, y1 = 0, border = false;
    queue[0] = i; seen[i] = 1;
    while (start < end) {
      const p = queue[start++], x = p % width, y = (p - x) / width;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      border ||= x === 0 || x === width - 1 || y === 0 || y === height - 1;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, y > 0 ? p - width : -1, y < height - 1 ? p + width : -1]) {
        if (q >= 0 && !seen[q] && predicate(mask[q])) { seen[q] = 1; queue[end++] = q; }
      }
    }
    // Retain only substantial regions; symbols and labels are not physical panels.
    if (end >= 64) result.push({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1, border, pixels: queue.slice(0, end) });
    if (result.length > 5000) throw new Error('Desenho complexo demais para reconhecer o perímetro.');
  }
  return result;
}

// Todo branco que não alcança a borda da imagem fica dentro de algum traço. Inclui os vãos
// miúdos (miolo branco dos pontos de furo, frestas entre pontos e a moldura): deixados vazios,
// o afinamento da moldura os ligava ao lado de fora e abria entalhes falsos no perímetro.
function filledInterior(mask, width, height) {
  const outside = new Uint8Array(mask.length), queue = new Int32Array(mask.length); let end = 0;
  const push = p => { if (!mask[p] && !outside[p]) { outside[p] = 1; queue[end++] = p; } };
  for (let x = 0; x < width; x++) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { push(y * width); push(y * width + width - 1); }
  for (let start = 0; start < end; start++) {
    const p = queue[start], x = p % width;
    if (x > 0) push(p - 1); if (x < width - 1) push(p + 1); if (p >= width) push(p - width); if (p < mask.length - width) push(p + width);
  }
  return Uint8Array.from(outside, (out, i) => mask[i] || !out ? 1 : 0);
}

/**
 * Peça estreita com caneta grossa: a linha passa de 8% do lado curto e a contagem acima a descarta
 * (sobravam só pedaços de curva). A moldura retangular já foi medida: vale a grossura das faixas dela.
 */
function outlineStrokeWidth(image, region, frame) {
  const counted = strokeWidth(image, region);
  if (!frame) return counted;
  const bands = [frame.left, frame.right, frame.top, frame.bottom].map(([from, to]) => to - from + 1).sort((a, b) => a - b);
  const band = Math.round(frame.thin_stroke ?? (bands[1] + bands[2]) / 2);
  return band > Math.max(3, Math.min(region.width, region.height) * .08) && band <= 20 ? band : counted;
}
function strokeWidth(image, region) {
  const { mask, width } = image, counts = new Map(), limit = Math.max(3, Math.min(20, Math.min(region.width, region.height) * .08));
  for (let y = region.y; y < region.y + region.height; y++) {
    let run = 0;
    for (let x = region.x; x <= region.x + region.width; x++) {
      if (x < region.x + region.width && mask[y * width + x]) run++;
      else { if (run > 0 && run <= limit) counts.set(run, (counts.get(run) || 0) + 1); run = 0; }
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || 1;
}

// Euclidean chamfer distance removes half the outline stroke. Its subpixel error is
// included in the localization budget. No closing is done: an open drawing stays open.
function insetMask(mask, width, height, amount) {
  const d = new Float32Array(mask.length), root2 = Math.SQRT2;
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? 1e6 : 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    if (!mask[p]) continue;
    d[p] = Math.min(d[p], x ? d[p - 1] + 1 : 1, y ? d[p - width] + 1 : 1,
      x && y ? d[p - width - 1] + root2 : 1e6, x < width - 1 && y ? d[p - width + 1] + root2 : 1e6);
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const p = y * width + x;
    if (!mask[p]) continue;
    d[p] = Math.min(d[p], x < width - 1 ? d[p + 1] + 1 : 1, y < height - 1 ? d[p + width] + 1 : 1,
      x < width - 1 && y < height - 1 ? d[p + width + 1] + root2 : 1e6, x && y < height - 1 ? d[p + width - 1] + root2 : 1e6);
  }
  return Uint8Array.from(d, n => n > amount ? 1 : 0);
}

function boundary(mask, width, height) {
  const edges = new Map(), stride = width + 1;
  const edge = (a, b) => { const list = edges.get(a) || []; list.push(b); edges.set(a, list); };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[y * width + x]) {
    const a = y * stride + x, b = a + 1, c = b + stride, d = a + stride;
    if (!y || !mask[(y - 1) * width + x]) edge(a, b);
    if (x === width - 1 || !mask[y * width + x + 1]) edge(b, c);
    if (y === height - 1 || !mask[(y + 1) * width + x]) edge(c, d);
    if (!x || !mask[y * width + x - 1]) edge(d, a);
  }
  const loops = [];
  while (edges.size) {
    const first = edges.keys().next().value, points = []; let p = first;
    do {
      points.push([p % stride - .5, Math.floor(p / stride) - .5]);
      const list = edges.get(p); if (!list?.length) return null;
      const q = list.pop(); if (!list.length) edges.delete(p); p = q;
      if (points.length > 24000) return null;
    } while (p !== first);
    loops.push(points);
  }
  return loops.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))[0] || null;
}
const segmentDistance = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
function simplifyLine(points, tolerance) {
  if (points.length <= 2) return points;
  const keep = new Set([0, points.length - 1]), stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let maximum = tolerance, index = -1;
    for (let i = a + 1; i < b; i++) { const d = segmentDistance(points[i], points[a], points[b]); if (d > maximum) { maximum = d; index = i; } }
    if (index >= 0) { keep.add(index); stack.push([a, index], [index, b]); }
  }
  return [...keep].sort((a, b) => a - b).map(i => points[i]);
}
export function simplifyClosedContour(points, tolerance = .7) {
  let farthest = 0;
  for (let i = 1; i < points.length; i++) if (Math.hypot(...points[i].map((v, j) => v - points[0][j])) > Math.hypot(...points[farthest].map((v, j) => v - points[0][j]))) farthest = i;
  return [...simplifyLine(points.slice(0, farthest + 1), tolerance).slice(0, -1), ...simplifyLine([...points.slice(farthest), points[0]], tolerance).slice(0, -1)];
}

export function fitContourSegments(points, tolerance) {
  const segments = []; let start = 0;
  const closed = [...points, points[0]];
  while (start < points.length) {
    let best = null;
    for (let end = start + 4; end <= points.length; end++) {
      const a = closed[start], b = closed[Math.floor((start + end) / 2)], c = closed[end];
      const det = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
      if (Math.abs(det) < 1e-8) continue;
      const sq = p => p[0] ** 2 + p[1] ** 2;
      const center = [(sq(a) * (b[1] - c[1]) + sq(b) * (c[1] - a[1]) + sq(c) * (a[1] - b[1])) / det,
        (sq(a) * (c[0] - b[0]) + sq(b) * (a[0] - c[0]) + sq(c) * (b[0] - a[0])) / det];
      const radius = Math.hypot(a[0] - center[0], a[1] - center[1]), run = closed.slice(start, end + 1);
      // Bound the complete source segments, not just their vertices. Endpoints of
      // a long straight notch can fit a circle while the arc bows far from its floor.
      const segmentResiduals = run.slice(1).map((p, i) => {
        const q=run[i],dx=p[0]-q[0],dy=p[1]-q[1];
        const t=Math.max(0,Math.min(1,((center[0]-q[0])*dx+(center[1]-q[1])*dy)/(dx*dx+dy*dy||1)));
        return Math.abs(Math.hypot(q[0]+t*dx-center[0],q[1]+t*dy-center[1])-radius);
      });
      const residual = Math.max(...run.map(p => Math.abs(Math.hypot(p[0] - center[0], p[1] - center[1]) - radius)), ...segmentResiduals);
      let sweep = 0, direction = 0, consistent = true;
      for (let i = 1; i < run.length; i++) {
        const before = Math.atan2(run[i - 1][1] - center[1], run[i - 1][0] - center[0]);
        const after = Math.atan2(run[i][1] - center[1], run[i][0] - center[0]);
        const delta = Math.atan2(Math.sin(after - before), Math.cos(after - before));
        if (direction && Math.sign(delta) !== direction) consistent = false;
        direction = Math.sign(delta); sweep += delta;
      }
      if (consistent && residual <= tolerance && Math.abs(sweep) >= Math.PI / 8 && Math.abs(sweep) <= Math.PI * 1.6) best = { end, type: 'arc', from: a, to: c, center, radius, clockwise: sweep < 0, sweep, estimated: true, residual_mm: residual };
    }
    if (best) { const { end, ...segment } = best; segments.push(segment); start = end; }
    else { segments.push({ type: 'line', from: closed[start], to: closed[start + 1] }); start++; }
  }
  return segments;
}


// Meias-luas coladas na linha de fita (furos de topo desenhados no Promob) não são parte do
// perímetro físico: ao entrar no contorno viravam entalhes de cerca de 20 mm na lateral e a
// peça aparecia cortada onde não é. Uma saliência pequena, arredondada e simétrica que sai de
// um lado reto e volta ao mesmo lado vira marca de topo pendente; entalhes retos, fundos ou
// largos continuam no contorno.
const EDGE_SIDES = [
  { name: 'X-', on: (p, d, t) => Math.abs(p[0]) <= t, depth: p => p[0], along: p => p[1], length: d => d[1] },
  { name: 'X+', on: (p, d, t) => Math.abs(p[0] - d[0]) <= t, depth: (p, d) => d[0] - p[0], along: p => p[1], length: d => d[1] },
  { name: 'Y-', on: (p, d, t) => Math.abs(p[1]) <= t, depth: p => p[1], along: p => p[0], length: d => d[0] },
  { name: 'Y+', on: (p, d, t) => Math.abs(p[1] - d[1]) <= t, depth: (p, d) => d[1] - p[1], along: p => p[0], length: d => d[0] },
];
export const EDGE_MARK_LIMITS = { maxDepthMm: 30, maxWidthMm: 40, maxSideShare: .4, minFill: .55, maxFill: .93 };

export function separateEdgeMarks(path, dimensions, toleranceMm = .6) {
  const none = { path, marks: [] };
  if (!Array.isArray(path) || path.length < 8 || !Array.isArray(dimensions) || dimensions.length < 2) return none;
  const n = path.length, tol = Math.max(.5, toleranceMm), onAny = p => EDGE_SIDES.some(side => side.on(p, dimensions, tol));
  const remove = new Set(), marks = [];
  for (let i = 0; i < n; i++) {
    for (const side of EDGE_SIDES) {
      const start = path[i], next = path[(i + 1) % n];
      if (!side.on(start, dimensions, tol) || side.on(next, dimensions, tol) || remove.has((i + 1) % n)) continue;
      const inner = []; let k = (i + 1) % n, guard = 0;
      while (!onAny(path[k]) && guard++ < n) { inner.push(k); k = (k + 1) % n; }
      const end = path[k];
      if (guard >= n || !side.on(end, dimensions, tol) || inner.length < 3) continue;
      const points = inner.map(index => path[index]), alongs = [start, end, ...points].map(side.along);
      const depth = Math.max(...points.map(p => side.depth(p, dimensions))), min = Math.min(...alongs), max = Math.max(...alongs), width = max - min;
      const polygon = [start, ...points, end], area = Math.abs(polygon.reduce((sum, p, j) => { const q = polygon[(j + 1) % polygon.length]; return sum + p[0] * q[1] - p[1] * q[0]; }, 0) / 2);
      const deepest = points.reduce((best, p) => side.depth(p, dimensions) > side.depth(best, dimensions) ? p : best, points[0]);
      const limits = EDGE_MARK_LIMITS, fill = area / Math.max(width * depth, 1e-9);
      if (depth < Math.max(2, tol * 2) || depth > limits.maxDepthMm || width > limits.maxWidthMm || width > side.length(dimensions) * limits.maxSideShare
        || depth > width * 1.3 || depth < width * .35 || fill < limits.minFill || fill > limits.maxFill
        || Math.abs(side.along(deepest) - (min + max) / 2) > width * .25) continue;
      inner.forEach(index => remove.add(index));
      marks.push({ side: side.name, along: (min + max) / 2, depth_mm: depth, width_mm: width });
    }
  }
  if (!marks.length) return none;
  let cleaned = path.filter((_, index) => !remove.has(index)), changed = true;
  while (changed && cleaned.length > 3) {
    changed = false;
    cleaned = cleaned.filter((b, i) => {
      const a = cleaned[(i + cleaned.length - 1) % cleaned.length], c = cleaned[(i + 1) % cleaned.length];
      if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) < 1e-6) { changed = true; return false; }
      return true;
    });
  }
  return cleaned.length >= 3 ? { path: cleaned, marks: marks.sort((a, b) => a.side.localeCompare(b.side) || a.along - b.along) } : none;
}

/**
 * Meias-luas coladas na fita (furos de topo desenhados sobre a linha interna da moldura).
 * Lê a máscara direto na moldura retangular, sem depender do contorno traçado: cada lado
 * mede quanto tinta continua para dentro a partir da borda interna da faixa e cada trecho
 * em cúpula vira uma marca. Funciona do desenho miúdo (traço grosso, cúpula cheia) ao grande.
 * Devolve pixels: { side: 'left'|'right'|'top'|'bottom', center, width, depth }.
 */
// Cúpula ocupa ~78% do retângulo que a envolve; triângulo (ponta de seta) ~50%, barra 100%.
const fillOf = (run, width, peak) => run.reduce((sum, v) => sum + v, 0) / Math.max(1, width * peak);

export function detectFrameEdgeMarks(image, frame, stroke = 3) {
  if (!frame || !image?.mask) return [];
  const x0 = frame.left[0], y0 = frame.top[0], w = frame.right[1] - x0 + 1, h = frame.bottom[1] - y0 + 1;
  if (w < 40 || h < 40) return [];
  // Janela da moldura. Anéis vazados (furo desenhado como círculo) têm o miolo fechado pela
  // própria faixa: preenche esses vãos pequenos para a cúpula contar como um bloco só.
  const solid = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) solid[y * w + x] = image.mask[(y0 + y) * image.width + x0 + x] ? 1 : 0;
  const limit = Math.max(16, Math.round(Math.min(w, h) * .12) ** 2);
  const seen = new Uint8Array(solid.length), queue = new Int32Array(solid.length);
  for (let i = 0; i < solid.length; i++) {
    if (solid[i] || seen[i]) continue;
    let start = 0, end = 1, open = false; queue[0] = i; seen[i] = 1;
    while (start < end) {
      const p = queue[start++], x = p % w, y = (p - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) open = true;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (q >= 0 && !solid[q] && !seen[q]) { seen[q] = 1; queue[end++] = q; }
    }
    if (!open && end <= limit) for (let k = 0; k < end; k++) solid[queue[k]] = 1;
  }
  const ink = (x, y) => x >= 0 && y >= 0 && x < w && y < h && solid[y * w + x] === 1;
  const inner = { left: frame.left[1] + 1 - x0, right: frame.right[0] - 1 - x0, top: frame.top[1] + 1 - y0, bottom: frame.bottom[0] - 1 - y0 };
  const spanX = inner.right - inner.left, spanY = inner.bottom - inner.top;
  if (spanX < 20 || spanY < 20) return [];
  const margin = 2;
  const sides = [
    { side: 'top', from: inner.left + margin, to: inner.right - margin, length: spanX, reach: spanY, at: (t, d) => ink(t, inner.top + d), point: t => [x0 + t, y0 + inner.top] },
    { side: 'bottom', from: inner.left + margin, to: inner.right - margin, length: spanX, reach: spanY, at: (t, d) => ink(t, inner.bottom - d), point: t => [x0 + t, y0 + inner.bottom] },
    { side: 'left', from: inner.top + margin, to: inner.bottom - margin, length: spanY, reach: spanX, at: (t, d) => ink(inner.left + d, t), point: t => [x0 + inner.left, y0 + t] },
    { side: 'right', from: inner.top + margin, to: inner.bottom - margin, length: spanY, reach: spanX, at: (t, d) => ink(inner.right - d, t), point: t => [x0 + inner.right, y0 + t] },
  ];
  // Símbolos que atravessam a moldura (seta da face de alinhamento, cotas) continuam do lado de
  // fora da faixa; a meia-lua do furo de topo fica só do lado de dentro.
  const raw = (x, y) => x >= 0 && y >= 0 && x < image.width && y < image.height && image.mask[y * image.width + x] === 1;
  const outer = {
    top: t => raw(x0 + t, frame.top[0] - 1) || raw(x0 + t, frame.top[0] - 2),
    bottom: t => raw(x0 + t, frame.bottom[1] + 1) || raw(x0 + t, frame.bottom[1] + 2),
    left: t => raw(frame.left[0] - 1, y0 + t) || raw(frame.left[0] - 2, y0 + t),
    right: t => raw(frame.right[1] + 1, y0 + t) || raw(frame.right[1] + 2, y0 + t),
  };
  const result = [];
  for (const { side, from, to, length, reach, at, point } of sides) {
    // Em porta alta e estreita o caneco emendado na fita entra mais que 12% da largura (caneta grossa, escala pequena).
    const maxDepth = Math.max(4, Math.min(length, reach) * .12, Math.min(reach * .2, stroke * 1.8)), maxWidth = Math.max(8, length * .12), minDepth = Math.max(2, Math.round(stroke * .35));
    const depth = new Int32Array(Math.max(0, to - from + 1));
    for (let t = from; t <= to; t++) { let d = 0; while (d <= maxDepth + 1 && at(t, d)) d++; depth[t - from] = d; }
    for (let i = 0; i < depth.length; i++) {
      if (depth[i] < minDepth) continue;
      let j = i; while (j + 1 < depth.length && depth[j + 1] >= minDepth) j++;
      const run = Array.from(depth.subarray(i, j + 1)), width = run.length, peak = Math.max(...run);
      const crown = run.filter(v => v >= peak * .8), center = (i + j) / 2, top = i + run.indexOf(peak);
      // Cúpula: base larga, topo que afina (um traço reto tem a mesma largura até o fim) e pico perto do meio.
      if (width >= 4 && width <= maxWidth && peak <= maxDepth && peak >= width * .3 && peak <= width * .85
        && crown.length <= width * .8 && Math.abs(top - center) <= width * .3 && fillOf(run, width, peak) >= .62
        && !Array.from({ length: width + 2 }, (_, k) => from + i - 1 + k).some(outer[side])) {
        result.push({ side, center: point(from + center), width, depth: peak });
      }
      i = j;
    }
  }
  return result;
}

/** Marcas de topo da moldura convertidas para a peça: borda, posição ao longo dela e tamanho em mm. */
function frameEdgeMarks(image, frame, calibration, stroke) {
  const [mmX, mmY] = calibration.mm_per_pixel, dims = calibration.dimensions_mm;
  return detectFrameEdgeMarks(image, frame, stroke).map(mark => {
    const [x, y] = pixelToPiece(mark.center, calibration), horizontal = mark.side === 'top' || mark.side === 'bottom';
    const gaps = [['X-', Math.abs(x)], ['X+', Math.abs(x - dims[0])], ['Y-', Math.abs(y)], ['Y+', Math.abs(y - dims[1])]].sort((a, b) => a[1] - b[1]);
    const side = gaps[0][0], alongEdge = side.startsWith('X') ? y : x;
    // largura medida ao longo da borda da peça, profundidade para dentro dela
    const alongPerPixel = (side.startsWith('X') ? (horizontal ? mmY : mmX) : (horizontal ? mmX : mmY));
    const reachPerPixel = side.startsWith('X') ? (horizontal ? mmX : mmY) : (horizontal ? mmY : mmX);
    return { side, along: alongEdge, depth_mm: mark.depth * reachPerPixel, width_mm: mark.width * alongPerPixel, detected: 'mask' };
  });
}

function mergeEdgeMarks(primary, extra) {
  const marks = [...primary];
  for (const mark of extra) if (!marks.some(other => other.side === mark.side && Math.abs(other.along - mark.along) < Math.max(other.width_mm, mark.width_mm))) marks.push(mark);
  return marks.sort((a, b) => a.side.localeCompare(b.side) || a.along - b.along);
}

const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
/** Tira pontos repetidos e pontos no meio de uma reta (inclusive ida e volta pela mesma reta). */
function tidyContour(points, epsilon = 1e-9) {
  let outline = points.filter((p, i) => i === 0 || p.some((v, j) => v !== points[i - 1][j]));
  if (outline.length > 1 && outline[0].every((v, i) => v === outline.at(-1)[i])) outline.pop();
  let changed = true;
  while (changed && outline.length > 3) {
    changed = false;
    outline = outline.filter((b, i) => {
      if (Math.abs(cross(outline[(i + outline.length - 1) % outline.length], b, outline[(i + 1) % outline.length])) < epsilon) { changed = true; return false; }
      return true;
    });
  }
  return outline;
}
const boundsOf = points => {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
};

/**
 * Retângulo cercado pelos lados físicos (trechos retos com pelo menos 20% do lado). A seta cheia da
 * face de alinhamento encostada num canto entra no contorno pelo lado de fora e estica a peça; os
 * lados retos compridos não mudam. Sem lado comprido nos quatro lados (curva, arco), não há retângulo.
 */
export function physicalSidesRectangle(outline) {
  const box = boundsOf(outline), vertical = [], horizontal = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    if (a[0] === b[0] && Math.abs(b[1] - a[1]) >= box.height * .2) vertical.push(a[0]);
    else if (a[1] === b[1] && Math.abs(b[0] - a[0]) >= box.width * .2) horizontal.push(a[1]);
  });
  if (vertical.length < 2 || horizontal.length < 2) return null;
  const rect = { x0: Math.min(...vertical), x1: Math.max(...vertical), y0: Math.min(...horizontal), y1: Math.max(...horizontal) };
  return rect.x1 - rect.x0 >= box.width * .5 && rect.y1 - rect.y0 >= box.height * .5 ? rect : null;
}

/** Recorta o contorno no retângulo (Sutherland–Hodgman); o que passa para fora encosta na borda. */
function clipToRectangle(points, r) {
  const sides = [
    [p => p[0] >= r.x0, (a, b) => [r.x0, a[1] + (b[1] - a[1]) * (r.x0 - a[0]) / (b[0] - a[0])]],
    [p => p[0] <= r.x1, (a, b) => [r.x1, a[1] + (b[1] - a[1]) * (r.x1 - a[0]) / (b[0] - a[0])]],
    [p => p[1] >= r.y0, (a, b) => [a[0] + (b[0] - a[0]) * (r.y0 - a[1]) / (b[1] - a[1]), r.y0]],
    [p => p[1] <= r.y1, (a, b) => [a[0] + (b[0] - a[0]) * (r.y1 - a[1]) / (b[1] - a[1]), r.y1]],
  ];
  let out = points;
  for (const [inside, meet] of sides) {
    const input = out; out = [];
    input.forEach((b, i) => {
      const a = input[(i + input.length - 1) % input.length];
      if (inside(b)) { if (!inside(a)) out.push(meet(a, b)); out.push(b); }
      else if (inside(a)) out.push(meet(a, b));
    });
    if (!out.length) return [];
  }
  return tidyContour(out);
}

/**
 * Cantos do contorno. Descontar meio traço arredonda o canto de dentro de um entalhe com raio de meio
 * traço, e o canto de fora pode sair chanfrado (as linhas do Promob terminam sem ponta): sobra uma
 * escadinha. Entre dois lados retos compridos, o trecho curto perto do encontro deles vira o canto
 * vivo; um degrau curto entre dois lados paralelos vira degrau reto na parede dele. Curva e chanfro
 * maiores que meio traço ficam como estão. `pixel`: mm por pixel; `inset`: meio traço em pixels.
 */
export function squareContourCorners(path, { pixel, inset }) {
  const n = Array.isArray(path) ? path.length : 0;
  if (n < 5 || !(pixel > 0) || !(inset >= 0)) return path;
  const near = 1.5 * pixel, reach = (inset + 2.5) * pixel, minLong = (inset + 2) * pixel;
  const sides = path.map((a, i) => {
    const b = path[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    const axis = length >= minLong ? (Math.abs(dy) <= near ? 'h' : Math.abs(dx) <= near ? 'v' : null) : null;
    return { a, b, length, axis, at: axis === 'h' ? (a[1] + b[1]) / 2 : axis === 'v' ? (a[0] + b[0]) / 2 : null };
  });
  const long = sides.flatMap((side, i) => side.axis ? [i] : []);
  if (long.length < 2) return path;
  const result = [];
  long.forEach((i, k) => {
    const j = long[(k + 1) % long.length], A = sides[i], B = sides[j], between = [], inner = [];
    for (let m = (i + 1) % n; ; m = (m + 1) % n) { between.push(path[m]); if (m === j) break; inner.push(sides[m]); }
    if (A.axis !== B.axis) {
      const corner = A.axis === 'h' ? [B.at, A.at] : [A.at, B.at];
      if (between.every(p => Math.hypot(p[0] - corner[0], p[1] - corner[1]) <= reach)) { result.push(corner); return; }
    } else if (Math.abs(A.at - B.at) > near) {
      const along = A.axis === 'h' ? 0 : 1, values = between.map(p => p[along]);
      const walls = inner.filter(side => Math.abs(side.b[along] - side.a[along]) <= side.length * .5).sort((a, b) => b.length - a.length);
      if (walls.length && Math.max(...values) - Math.min(...values) <= reach * 2) {
        const at = (walls[0].a[along] + walls[0].b[along]) / 2;
        result.push(...(along === 0 ? [[at, A.at], [at, B.at]] : [[A.at, at], [B.at, at]]));
        return;
      }
    }
    result.push(...between);
  });
  const squared = tidyContour(result, 1e-6), before = Math.abs(area(path)), after = Math.abs(area(squared));
  return squared.length >= 3 && Math.abs(after - before) <= before * .05 ? squared : path;
}

// Régua, filete e afastador estreitos: o Promob desenha a peça como uma barra cheia (o traço de cima
// encosta no de baixo, sem branco dentro) e a grossura da barra não segue a escala. A barra comprida e
// cheia que atravessa o desenho é a peça: o comprimento vem dela e a largura, das medidas do PCP.
function solidBarOutline(image, dimensions, smaller = 0) {
  const [F, G] = dimensions, longest = Math.max(F, G), shortest = Math.min(F, G);
  if (longest < shortest * 8) return null;
  const { width, mask } = image;
  let inks;
  try { inks = components(mask, width, image.height); } catch { return null; }
  for (const c of inks.sort((a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height))) {
    const horizontal = c.width >= c.height, length = horizontal ? c.width : c.height;
    if (length < (horizontal ? width : image.height) * .5 || length < smaller * 3) return null;
    // Miolo da barra: linhas (ou colunas) com tinta em quase todo o comprimento; seta de veio e cota grudadas ficam de fora.
    const counts = new Map();
    for (const p of c.pixels) { const x = p % width, y = (p - x) / width, key = horizontal ? y : x; counts.set(key, (counts.get(key) || 0) + 1); }
    const core = [...counts].filter(([, n]) => n >= length * .9).map(([key]) => key).sort((a, b) => a - b);
    if (!core.length || core.at(-1) - core[0] + 1 !== core.length || length < core.length * 8) continue;
    let from = Infinity, to = -Infinity;
    for (const p of c.pixels) { const x = p % width, y = (p - x) / width, key = horizontal ? y : x; if (key >= core[0] && key <= core.at(-1)) { const v = horizontal ? x : y; from = Math.min(from, v); to = Math.max(to, v); } }
    const span = to - from + 1, thick = span * shortest / longest, middle = (core[0] + core.at(-1) + 1) / 2;
    const region = horizontal ? { x: from - .5, y: middle - .5 - thick / 2, width: span, height: thick } : { x: middle - .5 - thick / 2, y: from - .5, width: thick, height: span };
    return { region, core: core.length };
  }
  return null;
}

/** Calibração e perfil a partir do contorno em pixels (o mesmo caminho para o contorno traçado e a barra cheia). */
function calibratedContour(image, dimensions, options, { outline, region, fit, stroke, localizationPixels, clipped = false, extra = {} }) {
  const unavailable = (reason, more = {}) => ({ status: 'unavailable', reason, ...more });
  const { rotation, selectedAxis, error } = fit;
  const mmPerPixel = [dimensions[selectedAxis] / region.width, dimensions[1 - selectedAxis] / region.height];
  const localizationMm = Math.max(...mmPerPixel) * localizationPixels;
  const calibration = { status: 'candidate', confirmed: false, source_region: region, dimensions_mm: dimensions,
    mm_per_pixel: mmPerPixel, rotation_degrees: rotation, horizontal_axis: selectedAxis,
    relative_aspect_error: error, clipped_stroke: clipped,
    orientation: options.rotation_degrees == null ? 'Pelos eixos F/G; sentido de 180° e face sujeitos à conferência.' : 'Rotação informada na conferência.',
    uncertainty: { localization_pixels: localizationPixels, localization_mm: localizationMm, manufacturing_tolerance_mm: null } };
  let simple = simplifyClosedContour(outline, .7);
  // A shallow raster diagonal contains long staircases. The 1.2 px fallback is
  // already included in the localization budget; never discard it by truncation.
  if (simple.length > 128) simple = simplifyClosedContour(outline, 1.2);
  if (simple.length > 128) return { calibration: unavailable('Contorno excede 128 segmentos; precisa de referência vetorial.', { source_region: region }) };
  const traced = simple.map(p => pixelToPiece(p, calibration));
  const { path: separated, marks: tracedMarks } = separateEdgeMarks(traced, dimensions, Math.max(...mmPerPixel) * 1.5);
  const path = squareContourCorners(separated, { pixel: Math.max(...mmPerPixel), inset: Math.floor(stroke / 2) });
  const edgeMarks = mergeEdgeMarks(frameEdgeMarks(image, options.rectangularFrame, calibration, stroke), tracedMarks);
  return { calibration, edge_marks: edgeMarks, profile: { id: 'drawing-outline', type: 'profile', purpose: 'final_outline', face: 'A', path,
    segments: fitContourArcs(path, borderSamples(outline.map(p => pixelToPiece(p, calibration)), path, Math.max(...mmPerPixel)), Math.max(...mmPerPixel), points => fitContourSegments(points, Math.max(...mmPerPixel) * .8)), estimated: true, source: { ...options.source, kind: 'raster_outline', pixel_region: region,
      original_pixel_region: { ...region, x: region.x + (options.source?.vector_origin?.[0] || 0), y: region.y + (options.source?.vector_origin?.[1] || 0) },
      parser_version: DRAWING_RECONSTRUCTION_VERSION, uncertainty: calibration.uncertainty } }, stroke_pixels: stroke, ...extra };
}

export function reconstructContour(image, dimensions, options = {}) {
  const { width, height, mask } = image;
  const unavailable = (reason, extra = {}) => ({ status: 'unavailable', reason, ...extra });
  if (!Array.isArray(dimensions) || dimensions.length !== 3 || !dimensions.every(positive)) return { calibration: unavailable('Medidas do PCP indisponíveis.') };
  const fitOf = (region, localizationPixels) => {
    const errors = [0, 1].map(axis => Math.abs(Math.log(region.width / region.height / (dimensions[axis] / dimensions[1 - axis]))));
    const rotation = [0, 90, 180, 270].includes(options.rotation_degrees) ? options.rotation_degrees : errors[0] <= errors[1] ? 0 : 90;
    const selectedAxis = rotation % 180 ? 1 : 0;
    return { rotation, selectedAxis, error: errors[selectedAxis], maxError: Math.max(.025, localizationPixels / region.width + localizationPixels / region.height) };
  };
  const solidBar = (smaller = 0) => {
    const bar = solidBarOutline(image, dimensions, smaller);
    if (!bar) return null;
    const { region } = bar, stroke = Math.max(1, Math.min(bar.core, 4)), localizationPixels = stroke / 2 + 1.2, fit = fitOf(region, localizationPixels);
    const outline = [[region.x, region.y], [region.x + region.width, region.y], [region.x + region.width, region.y + region.height], [region.x, region.y + region.height]];
    return calibratedContour(image, dimensions, options, { outline, region, fit, stroke, localizationPixels, extra: { solid_bar: true } });
  };
  const blanks = components(mask, width, height, v => !v).filter(c => !c.border);
  const fill = filledInterior(mask, width, height);
  const candidates = components(fill, width, height).filter(c => c.width >= 20 && c.height >= 8 && c.pixels.length > 128)
    .filter(c => blanks.some(b => b.pixels.length > 64 && b.x >= c.x && b.y >= c.y && b.x + b.width <= c.x + c.width && b.y + b.height <= c.y + c.height))
    .sort((a, b) => b.pixels.length - a.pixels.length);
  if (!candidates.length) return solidBar() || { calibration: unavailable('Contorno físico fechado não identificado; confira a região do desenho.') };
  const candidate = candidates[0], stroke = outlineStrokeWidth(image, candidate, options.rectangularFrame);
  const solid = new Uint8Array(mask.length); for (const p of candidate.pixels) solid[p] = 1;
  let outline = boundary(insetMask(solid, width, height, Math.floor(stroke / 2)), width, height);
  if (!outline?.length) return { calibration: unavailable('Perímetro acima do limite visual.') };
  // Long, continuous physical sides constrain outward annotation arrows. They never
  // replace inward notches: clip the recovered silhouette, not its bounding rectangle.
  // Por dentro a folga é pequena: o canto arredondado de um entalhe raso (mais raso que o traço) fica
  // a poucos pixels do lado e, puxado para o lado, estreitava o entalhe.
  const frame = options.rectangularFrame, inside = Math.min(stroke / 2 + 1, 2.5);
  if (frame) outline = outline.map(([x, y]) => {
    const snap = (v, a, b) => v <= a + inside ? a : v >= b - inside ? b : v;
    return [snap(x, frame.x, frame.x + frame.width), snap(y, frame.y, frame.y + frame.height)];
  });
  outline = tidyContour(outline);
  if (outline.length < 3) return { calibration: unavailable('Perímetro degenerado.') };
  const localizationPixels = stroke / 2 + 1.2;
  let region = boundsOf(outline), fit = fitOf(region, localizationPixels);
  // Seta da face de alinhamento grudada no canto: a peça é o retângulo dos lados retos compridos,
  // quando ele bate com as medidas do PCP melhor que o contorno inteiro.
  const sides = physicalSidesRectangle(outline);
  if (sides && (sides.x0 - region.x > stroke || region.x + region.width - sides.x1 > stroke || sides.y0 - region.y > stroke || region.y + region.height - sides.y1 > stroke)) {
    const clipped = clipToRectangle(outline, sides);
    if (clipped.length >= 4) {
      const clippedRegion = boundsOf(clipped), clippedFit = fitOf(clippedRegion, localizationPixels);
      if (clippedFit.error <= clippedFit.maxError && (fit.error > fit.maxError || clippedFit.error < fit.error / 2)) { outline = clipped; region = clippedRegion; fit = clippedFit; }
    }
  }
  // Lado do perfil puxador (traço bem mais grosso que os outros, como nas portas e frentes com perfil):
  // o Promob desenha a chapa sem a faixa do perfil e a medida do PCP inclui o perfil. Com a escala do
  // eixo que bate, a falta inteira fica do lado grosso; os furos seguem medidos a partir do lado fino.
  let profileSide = null;
  if (fit.error > fit.maxError && frame?.thick_side) {
    const side = frame.thick_side, across = side === 'left' || side === 'right' ? 'width' : 'height', along = across === 'width' ? 'height' : 'width';
    const options2 = [0, 1].map(axis => {
      // axis: eixo do PCP na horizontal da imagem.
      const trusted = across === 'width' ? dimensions[1 - axis] : dimensions[axis], missing = across === 'width' ? dimensions[axis] : dimensions[1 - axis];
      const scale = trusted / region[along], gap = missing / scale - region[across];
      return { gap, mm: gap * scale };
    }).filter(option => option.mm >= 10 && option.mm <= 60).sort((a, b) => a.mm - b.mm);
    if (options2.length) {
      const { gap, mm } = options2[0], edge = { left: region.x, right: region.x + region.width, top: region.y, bottom: region.y + region.height }[side];
      const shift = side === 'left' || side === 'top' ? -gap : gap, index = across === 'width' ? 0 : 1;
      const widened = outline.map(p => { if (Math.abs(p[index] - edge) > .01) return p; const q = [...p]; q[index] += shift; return q; });
      const widenedRegion = boundsOf(widened), widenedFit = fitOf(widenedRegion, localizationPixels);
      if (widenedFit.error <= widenedFit.maxError) { outline = widened; region = widenedRegion; fit = widenedFit; profileSide = { side, gap_mm: mm }; }
    }
  }
  if (fit.error > fit.maxError) return solidBar(Math.max(candidate.width, candidate.height)) || { calibration: unavailable('Proporção do desenho diverge das medidas do PCP.', { source_region: region,
    dimension_conflicts: [{ pcp_mm: dimensions.slice(0, 2), drawing_aspect: region.width / region.height, relative_aspect_error: fit.error }] }) };
  if (candidates[1]?.pixels.length > candidate.pixels.length * .8) return { calibration: unavailable('Mais de um contorno físico candidato; selecione a região na conferência.') };
  return calibratedContour(image, dimensions, options, { outline, region, fit, stroke, localizationPixels, clipped: candidate.border, extra: profileSide ? { profile_side: profileSide } : {} });
}

function groups(values) {
  const result = [];
  for (const value of values) {
    const prior = result.at(-1);
    if (prior && value === prior[1] + 1) prior[1] = value;
    else result.push([value, value]);
  }
  return result;
}

export function rectangularDrawingFrame(image) {
  const { width, height, mask } = image;
  const runs = [];
  let longest = 0;
  // Furinhos de até 2 px na linha (miolo branco de um ponto de furo encostado na moldura) não
  // interrompem o traço: sem isso a faixa da moldura terminava antes e sobrava uma tira "solta".
  const raw = (x, y) => x >= 0 && x < width && mask[y * width + x] === 1;
  const inkAt = (x, y) => {
    if (x >= width) return false;
    if (raw(x, y)) return true;
    const before = raw(x - 1, y) ? x - 1 : raw(x - 2, y) ? x - 2 : null, after = raw(x + 1, y) ? x + 1 : raw(x + 2, y) ? x + 2 : null;
    return before !== null && after !== null && after - before - 1 <= 2;
  };
  for (let y = 0; y < height; y++) {
    let start = -1;
    for (let x = 0; x <= width; x++) {
      if (inkAt(x, y)) { if (start < 0) start = x; }
      else if (start >= 0) {
        if (x - start > width * 0.2) { runs.push({ x: start, y, width: x - start }); longest = Math.max(longest, x - start); }
        start = -1;
      }
    }
  }
  if (longest < width * 0.25) return null;
  const edges = runs.filter(run => run.width >= longest * 0.93);
  const bands = groups([...new Set(edges.map(run => run.y))]);
  if (bands.length < 2) return null;
  let top = bands[0], bottom = bands.at(-1);
  const first = edges.find(run => run.y === top[0]);
  const last = edges.find(run => run.y === bottom[1]);
  if (bottom[1] - top[0] < 20 || Math.abs(first.x - last.x) > longest * 0.03) return null;
  const columns = [];
  for (let x = Math.max(0, first.x - 12); x < Math.min(width, first.x + longest + 12); x++) {
    let ink = 0;
    for (let y = top[0]; y <= bottom[1]; y++) ink += mask[y * width + x] ? 1 : 0;
    if (ink / (bottom[1] - top[0] + 1) >= 0.92) columns.push(x);
  }
  const sides = groups(columns).filter(side => side[1] - side[0] < longest * 0.08);
  let left = sides.find(side => Math.abs(side[0] - first.x) < longest * 0.04);
  let right = sides.findLast(side => Math.abs(side[1] - (first.x + first.width - 1)) < longest * 0.04);
  if (!left || !right || right[0] - left[1] < 20) return null;
  // A moldura é a última tinta de cada lado: a faixa segue para fora enquanto a fileira (ou coluna)
  // seguinte ainda é quase toda tinta. Num canto recortado (régua com a letra grudada no canto) a
  // coluna de fora é o resto do mesmo traço e a faixa fica com a grossura das outras. Quando a faixa
  // passa a ter bem mais que a grossura das outras, ela é o encontro de duas linhas (a de baixo
  // passando sob um entalhe raso, somada à linha do entalhe): ajustar o contorno nela apagaria o
  // entalhe, então não há moldura.
  const rowInk = y => { if (y < 0 || y >= height) return 0; let n = 0; for (let x = left[0]; x <= right[1]; x++) n += mask[y * width + x] ? 1 : 0; return n / (right[1] - left[0] + 1); };
  const columnInk = x => { if (x < 0 || x >= width) return 0; let n = 0; for (let y = top[0]; y <= bottom[1]; y++) n += mask[y * width + x] ? 1 : 0; return n / (bottom[1] - top[0] + 1); };
  const outward = (edge, step, ink) => { while (ink(edge + step) > .5) edge += step; return edge; };
  const found = { top, bottom, left, right };
  const outer = { top: [outward(top[0], -1, rowInk), top[1]], bottom: [bottom[0], outward(bottom[1], 1, rowInk)],
    left: [outward(left[0], -1, columnInk), left[1]], right: [right[0], outward(right[1], 1, columnInk)] };
  const names = Object.keys(outer), thickness = Object.fromEntries(names.map(side => [side, outer[side][1] - outer[side][0] + 1]));
  const middle = list => { const sorted = [...list].sort((a, b) => a - b); return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2; };
  const usual = middle(Object.values(thickness));
  if (names.some(side => thickness[side] > found[side][1] - found[side][0] + 1 && thickness[side] > 1.5 * usual)) return null;
  // Faixa bem mais fina que as outras (uma fileira só) é o encontro de duas linhas, não um lado da peça;
  // lado cortado pela borda da imagem fica de fora (a imagem é que cortou o traço).
  const atBorder = { top: outer.top[0] === 0, bottom: outer.bottom[1] === height - 1, left: outer.left[0] === 0, right: outer.right[1] === width - 1 };
  if (names.some(side => !atBorder[side] && thickness[side] < .5 * usual)) return null;
  // Um lado inteiro com traço bem mais grosso que os outros (o lado do perfil puxador nas portas e
  // frentes com perfil): quem usa a moldura decide o que fazer com ele.
  const thick = names.filter(side => thickness[side] >= 1.8 * middle(names.filter(other => other !== side).map(other => thickness[other])));
  ({ top, bottom, left, right } = outer);
  return { left, right, top, bottom, x: (left[0] + left[1]) / 2, y: (top[0] + top[1]) / 2,
    width: (right[0] + right[1] - left[0] - left[1]) / 2,
    height: (bottom[0] + bottom[1] - top[0] - top[1]) / 2,
    cropped: left[0] === 0 || right[1] === width - 1 || top[0] === 0 || bottom[1] === height - 1,
    ...(thick.length === 1 ? { thick_side: thick[0], thin_stroke: middle(names.filter(side => side !== thick[0]).map(side => thickness[side])) } : {}) };
}


/** Internal enclosed regions retain their own perimeter, including rounded slot ends. */
/**
 * Quadro da porta de moldura (Gallardo, provençal): um retângulo fechado dentro do contorno, com a mesma
 * folga dos quatro lados. O miolo passa de 30 % da peça, por isso não é um recorte de `internalDrawingProfiles`.
 * Cada lado precisa ser um traço contínuo; furos, setas e letras no miolo não atrapalham.
 * @returns {{x0,y0,x1,y1}|null} centro do traço de cada lado, em pixels
 */
export function innerDrawingFrame(image, frame, stroke, mmPerPixel) {
  const { width, height, mask } = image, inside = Math.max(2, Math.ceil(stroke));
  const inked = (x, y) => { for (let d = -1; d <= 1; d++) if (mask[(y + d) * width + x] || mask[y * width + x + d]) return 1; return 0; };
  const share = (from, to, at) => { let ink = 0; for (let i = from; i <= to; i++) ink += at(i); return ink / Math.max(1, to - from + 1); };
  const found = components(mask, width, height, v => !v).filter(c => !c.border && c.width >= 12 && c.height >= 12 && c.pixels.length > c.width * c.height * .5).map(c => {
    const box = { x0: c.x - stroke / 2 - .5, y0: c.y - stroke / 2 - .5, x1: c.x + c.width - .5 + stroke / 2, y1: c.y + c.height - .5 + stroke / 2 };
    const margins = [(box.x0 - frame.x) * mmPerPixel[0], (frame.x + frame.width - box.x1) * mmPerPixel[0], (box.y0 - frame.y) * mmPerPixel[1], (frame.y + frame.height - box.y1) * mmPerPixel[1]];
    return { c, box, margins };
  }).filter(({ c, margins }) => {
    const low = Math.min(...margins), high = Math.max(...margins), slack = Math.max(3, 2.5 * Math.max(...mmPerPixel));
    if (low < 25 || high > 160 || high - low > slack || low / Math.min(...mmPerPixel) < inside * 2) return false;
    const line = Math.max(1, Math.round(stroke / 2)), x1 = c.x + c.width, y1 = c.y + c.height;
    if (c.x - line < 1 || c.y - line < 1 || x1 + line > width - 1 || y1 + line > height - 1) return false;
    return [share(c.x, x1 - 1, x => inked(x, c.y - line)), share(c.x, x1 - 1, x => inked(x, y1 - 1 + line)), share(c.y, y1 - 1, y => inked(c.x - line, y)), share(c.y, y1 - 1, y => inked(x1 - 1 + line, y))].every(value => value >= .97);
  }).sort((a, b) => b.c.pixels.length - a.c.pixels.length)[0];
  return found ? found.box : null;
}

export function internalDrawingProfiles(image, frame, stroke) {
  const { width, height, mask } = image;
  const elongated = c => {
    let x=0,y=0,xx=0,yy=0,xy=0;
    for(const p of c.pixels){const px=p%width,py=Math.floor(p/width);x+=px;y+=py;xx+=px*px;yy+=py*py;xy+=px*py;}
    const n=c.pixels.length,a=xx/n-(x/n)**2,b=yy/n-(y/n)**2,k=xy/n-x*y/n**2;
    const root=Math.hypot(a-b,2*k),major=(a+b+root)/2,minor=(a+b-root)/2;
    return major>minor*8;
  };
  return components(mask, width, height, v => !v).filter(c => !c.border
    && c.x > frame.x && c.y > frame.y && c.x + c.width < frame.x + frame.width && c.y + c.height < frame.y + frame.height
    && c.pixels.length < frame.width * frame.height * .3
    // Recorte pequeno em peça comprida ainda vale quando é um retângulo limpo, maior que o miolo de uma letra.
    && (Math.max(c.width, c.height) > Math.max(stroke * 4, Math.max(frame.width, frame.height) * .05)
      || (Math.max(c.width, c.height) >= stroke * 2.5 && Math.min(c.width, c.height) >= stroke && c.pixels.length / (c.width * c.height) > .97))
    && Math.min(c.width, c.height) >= 3
    && (c.width / c.height > 2.5 || c.height / c.width > 2.5 || c.pixels.length / (c.width * c.height) > .85 || elongated(c)))
    .slice(0, 32).map(c => {
      const fill = new Uint8Array(mask.length); for (const p of c.pixels) fill[p] = 1;
      const path = boundary(fill, width, height);
      let simple = path ? simplifyClosedContour(path, .7) : [];
      if(simple.length>128)simple=simplifyClosedContour(path,1.2);
      return { x: c.x, y: c.y, w: c.width, h: c.height, path: simple };
    }).filter(c => c.path.length >= 3 && c.path.length <= 128);
}
