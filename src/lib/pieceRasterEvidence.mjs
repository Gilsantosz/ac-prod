import { decodeMonoBmp } from './pcpDiagram.mjs';

export const RASTER_EVIDENCE_VERSION = 'raster-evidence-1';
const MAX_PIXELS = 4_000_000;
const finitePositive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

function binaryImage(input) {
  const { width, height } = input || {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS) throw new Error('Raster fora do limite de quatro milhões de pixels.');
  if (input.mask?.length === width * height) return { width, height, mask: input.mask };
  if (input.data?.length !== width * height * 4) throw new Error('Pixels RGBA incompletos.');
  const mask = new Uint8Array(width * height);
  let gray = 0;
  for (let i = 0; i < mask.length; i++) {
    const a = input.data[i * 4 + 3] / 255;
    const value = a * (input.data[i * 4] + input.data[i * 4 + 1] + input.data[i * 4 + 2]) / 3 + 255 * (1 - a);
    mask[i] = value < 96 ? 1 : 0;
    if (value > 55 && value < 200) gray++;
  }
  if (gray / mask.length > 0.12) throw new Error('Raster sem contraste de desenho técnico suficiente para calibração.');
  return { width, height, mask };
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

function contour(image) {
  const { width, height, mask } = image;
  const runs = [];
  let longest = 0;
  for (let y = 0; y < height; y++) {
    let start = -1;
    for (let x = 0; x <= width; x++) {
      if (x < width && mask[y * width + x]) { if (start < 0) start = x; }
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
  const top = bands[0], bottom = bands.at(-1);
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
  const left = sides.find(side => Math.abs(side[0] - first.x) < longest * 0.04);
  const right = sides.findLast(side => Math.abs(side[1] - (first.x + first.width - 1)) < longest * 0.04);
  if (!left || !right || right[0] - left[1] < 20) return null;
  return { left, right, top, bottom, x: (left[0] + left[1]) / 2, y: (top[0] + top[1]) / 2,
    width: (right[0] + right[1] - left[0] - left[1]) / 2,
    height: (bottom[0] + bottom[1] - top[0] - top[1]) / 2,
    cropped: left[0] === 0 || right[1] === width - 1 || top[0] === 0 || bottom[1] === height - 1 };
}

function interiorComponents(image, frame) {
  const { width, height, mask } = image;
  const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length), output = [];
  const x0 = frame.left[1] + 1, x1 = frame.right[0] - 1, y0 = frame.top[1] + 1, y1 = frame.bottom[0] - 1;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const origin = y * width + x;
    if (!mask[origin] || seen[origin]) continue;
    let length = 1, count = 0, minX = width, maxX = 0, minY = height, maxY = 0;
    stack[0] = origin; seen[origin] = 1;
    while (length) {
      const p = stack[--length], px = p % width, py = Math.floor(p / width);
      count++; minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py);
      for (const q of [px > x0 ? p - 1 : -1, px < x1 ? p + 1 : -1, py > y0 ? p - width : -1, py < y1 ? p + width : -1]) {
        if (q >= 0 && mask[q] && !seen[q]) { seen[q] = 1; stack[length++] = q; }
      }
    }
    if (count >= 6) output.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1, count });
    if (output.length > 5000) throw new Error('Raster complexo demais para interpretação de marcas.');
  }
  return output;
}

/** Pixel marks are evidence for review, never manufacturing dimensions or cut-outs. */
export function extractRasterEvidence(input, dimensions, options = {}) {
  const image = binaryImage(input);
  const dims = Array.isArray(dimensions) ? dimensions : dimensions?.dimensions_mm;
  const frame = contour(image);
  const base = { parser_version: RASTER_EVIDENCE_VERSION, kind: 'drawing', format: 'raster', operations: [], annotations: [],
    status: 'review_required', native_frame: { origin: 'image_top_left', x: 'right', y: 'down', face: null },
    warnings: ['Marcas do desenho não comprovam diâmetro, profundidade, face ou tolerância de fabricação.'] };
  if (!frame || !dims || dims.length !== 3 || !dims.every(finitePositive)) return { ...base, calibration: { status: 'unavailable', reason: 'Contorno físico ou dimensões estruturadas indisponíveis.' } };
  const errors = [Math.abs(Math.log((frame.width / frame.height) / (dims[0] / dims[1]))), Math.abs(Math.log((frame.width / frame.height) / (dims[1] / dims[0])))];
  const maxError = options.maxRelativeAspectError ?? 0.025;
  const sourceRegion = { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
  if (frame.cropped || errors[0] > maxError) return { ...base, calibration: { status: 'unavailable', source_region: sourceRegion,
    reason: frame.cropped ? 'Contorno recortado pela imagem; calibração recusada.' : errors[1] < errors[0] ? 'Rotação de 90° candidata; confirme o referencial antes de medir.' : 'Escala não uniforme ou medidas divergentes; calibração recusada.' } };
  const mmPerPixel = [dims[0] / frame.width, dims[1] / frame.height];
  const strokeHalf = Math.max(frame.left[1] - frame.left[0] + 1, frame.top[1] - frame.top[0] + 1) / 2;
  const uncertainty = { pixel_region: 'Centro do traço do contorno; espessura e quantização limitam a leitura.',
    localization_pixels: strokeHalf + 0.5, localization_mm: Math.max(...mmPerPixel) * (strokeHalf + 0.5), manufacturing_tolerance_mm: null };
  const components = interiorComponents(image, frame);
  const circles = components.filter(c => {
    const ratio = c.width / c.height, fill = c.count / (c.width * c.height);
    if (!(c.width >= 4 && c.height >= 4 && c.width < frame.width * 0.08 && c.height < frame.height * 0.12 && ratio >= 0.7 && ratio <= 1.35 && fill >= 0.5 && fill <= 0.92)) return false;
    let horizontal = 0, vertical = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const value = image.mask[(c.y + y) * image.width + c.x + x];
      horizontal += value === image.mask[(c.y + y) * image.width + c.x + c.width - 1 - x] ? 1 : 0;
      vertical += value === image.mask[(c.y + c.height - 1 - y) * image.width + c.x + x] ? 1 : 0;
    }
    return Math.min(horizontal, vertical) / (c.width * c.height) >= 0.7;
  });
  const lines = components.filter(c => c.width > frame.width * 0.7 && c.height < frame.height * 0.1).sort((a, b) => a.y - b.y);
  const merged = [];
  for (const line of lines) {
    const prior = merged.at(-1);
    if (prior && line.y - (prior.y + prior.height) <= strokeHalf * 2 && Math.abs(line.x - prior.x) < strokeHalf * 2) {
      prior.height = line.y + line.height - prior.y;
      prior.width = Math.max(prior.width, line.width);
    } else merged.push({ ...line });
  }
  const mark = (c, type, index) => ({ id: `raster-${type}-${index + 1}`, type, state: 'pending', face: null,
    x: (c.x + (c.width - 1) / 2 - frame.x) * mmPerPixel[0], y: (c.y + (c.height - 1) / 2 - frame.y) * mmPerPixel[1],
    diameter: null, width: null, depth: null, through: null,
    path: type === 'linear_mark' ? [[(c.x - frame.x) * mmPerPixel[0], (c.y + (c.height - 1) / 2 - frame.y) * mmPerPixel[1]], [(c.x + c.width - 1 - frame.x) * mmPerPixel[0], (c.y + (c.height - 1) / 2 - frame.y) * mmPerPixel[1]]] : null,
    source: { ...options.source, kind: 'raster_mark', pixel_region: { x: c.x, y: c.y, width: c.width, height: c.height }, uncertainty },
    confirmed: { face: false, position: false, diameter: false, width: false, depth: false, path: false, through: false, end_style: false } });
  return { ...base, calibration: { status: 'candidate', confirmed: false, source_region: sourceRegion,
    mm_per_pixel: mmPerPixel, relative_aspect_error: errors[0], visualization_aspect_limit: maxError, uncertainty },
    annotations: [...circles.map((c, i) => mark(c, 'circular_mark', i)), ...merged.map((c, i) => mark(c, 'linear_mark', i))] };
}

export function analyzeMonoBmpEvidence(bytes, dimensions, options) {
  const buffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (buffer.byteLength < 54 || new DataView(buffer).getUint32(2, true) !== buffer.byteLength) return { parser_version: RASTER_EVIDENCE_VERSION, status: 'unsupported', kind: 'drawing', format: 'bmp', operations: [], annotations: [], warnings: ['Comprimento BMP divergente; arquivo composto ou binário não interpretado como desenho.'] };
  const image = decodeMonoBmp(buffer);
  if (!image) return { parser_version: RASTER_EVIDENCE_VERSION, status: 'unsupported', kind: 'drawing', format: 'bmp', operations: [], annotations: [], warnings: ['Somente BMP monocromático sem compressão possui decodificação neste processador.'] };
  return { ...extractRasterEvidence(image, dimensions, options), format: 'bmp-monochrome' };
}

/** Advisory set comparison only. A good fit never confirms face, origin or a machine convention. */
export function compareRasterToTechnical(raster, reference) {
  const marks = (raster?.annotations || []).filter(mark => mark.type === 'circular_mark');
  const holes = (reference?.operations || []).filter(op => op.type === 'hole');
  const dimensions = reference?.dimensions_mm;
  if (raster?.calibration?.status !== 'candidate' || !marks.length || marks.length !== holes.length || marks.length > 200 || !dimensions?.every(finitePositive) || holes.some(h => !Number.isFinite(h.x) || !Number.isFinite(h.y))) return { status: 'not_comparable', reason: 'Calibração, contagem ou posições das fontes não permitem comparação.', comparisons: [], confirmed: false };
  const transforms = { identity: (x,y) => [x,y], mirror_x: (x,y) => [dimensions[0]-x,y], mirror_y: (x,y) => [x,dimensions[1]-y], rotation_180: (x,y) => [dimensions[0]-x,dimensions[1]-y] };
  const comparisons = Object.entries(transforms).map(([name,transform]) => {
    const points = holes.map(hole => transform(hole.x,hole.y));
    const distances = marks.map(mark => Math.min(...points.map(([x,y]) => Math.hypot(x-mark.x,y-mark.y))));
    const inverse = points.map(([x,y]) => Math.min(...marks.map(mark => Math.hypot(x-mark.x,y-mark.y))));
    const max = Math.max(...distances,...inverse),uncertainty = raster.calibration.uncertainty.localization_mm;
    return { name, max_residual_mm: max, rms_residual_mm: Math.sqrt(distances.reduce((sum,value) => sum+value*value,0)/distances.length),
      within_visual_uncertainty: max <= uncertainty, visualization_uncertainty_mm: uncertainty, manufacturing_tolerance_mm: null, confirmed: false };
  });
  return { status: 'review_required', comparisons, confirmed: false, reason: 'Correspondência visual é candidata. Confirme o referencial da máquina e a face com a fonte técnica.' };
}
