import { decodeMonoBmp } from './pcpDiagram.mjs';
import { reconstructDrawing } from './pieceDrawingHoles.mjs';

export const RASTER_EVIDENCE_VERSION = 'raster-evidence-2';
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

/** All raster consumers share the same contour, calibration and source regions. */
export function extractRasterEvidence(input, dimensions, options = {}) {
  const image = binaryImage(input), dims = Array.isArray(dimensions) ? dimensions : dimensions?.dimensions_mm;
  const result = reconstructDrawing(image, options.rawCells, dims, options);
  return { ...result, parser_version: RASTER_EVIDENCE_VERSION, kind: 'drawing', format: 'raster',
    status: 'review_required', native_frame: { origin: 'lower-left-A', x: 'right', y: 'up', face: null },
    annotations: result.annotations.map(mark => ({ ...mark, type: mark.type === 'hole' ? 'circular_mark' : mark.type === 'slot' ? 'linear_mark' : mark.type,
      confirmed: { face: false, position: false, diameter: false, width: false, depth: false, path: false, through: false, end_style: false } })),
    warnings: ['Marcas do desenho não comprovam diâmetro, profundidade, face ou tolerância de fabricação.'] };
}

export function analyzeMonoBmpEvidence(bytes, dimensions, options) {
  const buffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (buffer.byteLength < 54 || new DataView(buffer).getUint32(2, true) !== buffer.byteLength) return { parser_version: RASTER_EVIDENCE_VERSION, status: 'unsupported', kind: 'drawing', format: 'bmp', operations: [], annotations: [], warnings: ['Comprimento BMP divergente; arquivo composto ou binário não interpretado como desenho.'] };
  const image = decodeMonoBmp(buffer);
  if (!image) return { parser_version: RASTER_EVIDENCE_VERSION, status: 'unsupported', kind: 'drawing', format: 'bmp', operations: [], annotations: [], warnings: ['Somente BMP monocromático sem compressão possui decodificação neste processador.'] };
  return { ...extractRasterEvidence(image, dimensions, options), format: 'bmp-monochrome' };
}

// Minimum-cost one-to-one assignment; nearest-neighbour alone can reuse a hole and
// report a false match for two similar pieces with different machining positions.
export function assignDrawingPoints(marks, points) {
  const n = marks.length;
  if (!n || n !== points.length || n > 200) return [];
  const u = Array(n + 1).fill(0), v = Array(n + 1).fill(0), p = Array(n + 1).fill(0), way = Array(n + 1).fill(0);
  const cost = (i, j) => Math.hypot(marks[i].x - points[j][0], marks[i].y - points[j][1]);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0;
    const min = Array(n + 1).fill(Infinity), used = Array(n + 1).fill(false);
    do {
      used[j0] = true; const i0 = p[j0]; let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++) if (!used[j]) {
        const current = cost(i0 - 1, j - 1) - u[i0] - v[j];
        if (current < min[j]) { min[j] = current; way[j] = j0; }
        if (min[j] < delta) { delta = min[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else min[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  return p.slice(1).map((i, j) => ({ mark_index: i - 1, reference_index: j, residual_mm: cost(i - 1, j) })).sort((a,b) => a.mark_index - b.mark_index);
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
    const matches = assignDrawingPoints(marks, points), distances = matches.map(m => m.residual_mm);
    const max = Math.max(...distances),uncertainty = raster.calibration.uncertainty.localization_mm;
    return { name, matches, max_residual_mm: max, rms_residual_mm: Math.sqrt(distances.reduce((sum,value) => sum+value*value,0)/distances.length),
      within_visual_uncertainty: max <= uncertainty, visualization_uncertainty_mm: uncertainty, manufacturing_tolerance_mm: null, confirmed: false };
  });
  return { status: 'review_required', comparisons, confirmed: false, reason: 'Correspondência visual é candidata. Confirme o referencial da máquina e a face com a fonte técnica.' };
}
