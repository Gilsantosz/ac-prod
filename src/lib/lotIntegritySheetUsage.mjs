const MAX_DIMENSION_MM = 100_000;
const text = value => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
const decimal = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^\d+(?:[.,]\d+)?$/.test(value.trim())) return null;
  const parsed = Number(value.trim().replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
};
const dimension = value => {
  const parsed = decimal(value);
  return parsed > 0 && parsed <= MAX_DIMENSION_MM ? parsed : null;
};
const count = value => {
  const parsed = decimal(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
};
const materialType = material => {
  const board = /^(M\.?D\.?[FP]\.?)(?=\s|$)/i.exec(material);
  return board ? board[1].replace(/\./g, '').toUpperCase()
    : material === 'Não informado' ? material : material.split(/\s+/)[0];
};

function stockDimensions(material) {
  // Read the complete dimension chain first, so a fourth axis or a second
  // candidate cannot be mistaken for an unambiguous three-dimensional sheet.
  const sequences = [...material.matchAll(/(?<![\d.,])(?:[-−]\s*)?\d+(?:[.,]\d+)?(?:\s*[x×]\s*(?:[-−]\s*)?\d+(?:[.,]\d+)?){2,}(?![\d.,])/gi)];
  if (sequences.length !== 1) return null;
  const match = sequences[0];
  const values = match[0].split(/\s*[x×]\s*/i).map(dimension);
  if (values.length !== 3 || values.some(value => value === null)
    || !/^\s*mm\b/i.test(material.slice(match.index + match[0].length))) return null;
  return {
    sheetLengthMm: Math.max(values[0], values[1]),
    sheetWidthMm: Math.min(values[0], values[1]),
    sheetThicknessMm: values[2],
  };
}

/** One logical root piece. Equivalents measure area, never physical sheets,
 * cutting-plan yield, saw loss, grain direction or a rounded purchase count. */
export function measureLotIntegritySheetUsage(piece = {}) {
  piece = piece && typeof piece === 'object' ? piece : {};
  const rawMaterial = text(piece.material);
  const material = rawMaterial || 'Não informado';
  const stock = stockDimensions(rawMaterial);
  const width = dimension(piece.width), height = dimension(piece.height);
  const thickness = dimension(piece.thickness);
  const measuredArea = width !== null && height !== null ? width * height / 1_000_000 : null;
  const areaKnown = Boolean(rawMaterial && thickness !== null && measuredArea > 0 && Number.isFinite(measuredArea));
  const areaM2 = areaKnown ? measuredArea : 0;
  const stockArea = stock ? stock.sheetLengthMm * stock.sheetWidthMm / 1_000_000 : null;
  const fits = stock && width !== null && height !== null
    && ((width <= stock.sheetLengthMm && height <= stock.sheetWidthMm)
      || (height <= stock.sheetLengthMm && width <= stock.sheetWidthMm));
  // Preserve the SQL's strict decimal boundary: binary subtraction must not
  // turn an exact 0.02 mm difference (18.02 - 18) into a compatible stock.
  const thicknessTolerance = Number.EPSILON * Math.max(1, stock?.sheetThicknessMm || 0, thickness || 0) * 4;
  const sheetKnown = Boolean(areaKnown && stock && stockArea > 0 && Number.isFinite(stockArea) && fits
    && Math.abs(stock.sheetThicknessMm - thickness) < 0.02 - thicknessTolerance);
  return {
    material, materialType: materialType(material),
    sheetLengthMm: stock?.sheetLengthMm ?? null,
    sheetWidthMm: stock?.sheetWidthMm ?? null,
    sheetThicknessMm: stock?.sheetThicknessMm ?? null,
    pieces: 1,
    areaKnownPieces: areaKnown ? 1 : 0,
    areaM2,
    sheetKnownPieces: sheetKnown ? 1 : 0,
    sheetEquivalents: sheetKnown ? areaM2 / stockArea : 0,
  };
}

function copyUsage(usage) {
  const material = text(usage.material) || 'Não informado';
  const length = dimension(usage.sheetLengthMm), width = dimension(usage.sheetWidthMm);
  const thickness = dimension(usage.sheetThicknessMm);
  const hasStock = length !== null && width !== null && thickness !== null;
  const pieces = count(usage.pieces);
  const areaCount = count(usage.areaKnownPieces);
  const area = decimal(usage.areaM2);
  const areaKnownPieces = areaCount !== null && areaCount > 0 && area > 0
    && (pieces === null || areaCount <= pieces) ? areaCount : 0;
  const sheetCount = count(usage.sheetKnownPieces);
  const equivalents = decimal(usage.sheetEquivalents);
  const sheetKnownPieces = hasStock && sheetCount !== null && sheetCount > 0
    && sheetCount <= areaKnownPieces && equivalents > 0 && equivalents <= sheetCount
    ? sheetCount : 0;
  return {
    material, materialType: materialType(material),
    sheetLengthMm: hasStock ? Math.max(length, width) : null,
    sheetWidthMm: hasStock ? Math.min(length, width) : null,
    sheetThicknessMm: hasStock ? thickness : null,
    pieces, areaKnownPieces, areaM2: areaKnownPieces ? area : 0,
    sheetKnownPieces, sheetEquivalents: sheetKnownPieces ? equivalents : 0,
  };
}

/** Copy and combine already measured stocks in stable input order. Different
 * materials, formats and thicknesses keep their own denominator and coverage. */
export function mergeLotIntegritySheetUsage(usages = []) {
  const groups = new Map();
  for (const usage of Array.isArray(usages) ? usages : []) {
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) continue;
    const next = copyUsage(usage);
    const key = JSON.stringify([next.material, next.sheetLengthMm, next.sheetWidthMm, next.sheetThicknessMm]);
    const current = groups.get(key);
    if (!current) { groups.set(key, next); continue; }
    const pieces = current.pieces === null || next.pieces === null ? null : current.pieces + next.pieces;
    current.pieces = Number.isSafeInteger(pieces) ? pieces : null;
    const areaCount = current.areaKnownPieces + next.areaKnownPieces;
    const area = current.areaM2 + next.areaM2;
    current.areaKnownPieces = Number.isSafeInteger(areaCount) && Number.isFinite(area) ? areaCount : 0;
    current.areaM2 = current.areaKnownPieces ? area : 0;
    const sheetCount = current.sheetKnownPieces + next.sheetKnownPieces;
    const equivalents = current.sheetEquivalents + next.sheetEquivalents;
    current.sheetKnownPieces = Number.isSafeInteger(sheetCount) && sheetCount <= current.areaKnownPieces
      && Number.isFinite(equivalents) ? sheetCount : 0;
    current.sheetEquivalents = current.sheetKnownPieces ? equivalents : 0;
  }
  return [...groups.values()];
}
