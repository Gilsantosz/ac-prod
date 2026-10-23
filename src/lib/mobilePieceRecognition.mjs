const clean = value => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
const key = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const MOBILE_PHOTO_MAX_BYTES = 12 * 1024 * 1024;
export const MOBILE_PHOTO_MAX_PIXELS = 24_000_000;

export function assertPiecePhoto(file) {
  if (!file || !/^image\/(jpeg|png|webp|bmp)$/.test(file.type) || !file.size || file.size > MOBILE_PHOTO_MAX_BYTES) {
    throw new Error('Selecione uma foto JPG, PNG, WebP ou BMP de até 12 MB.');
  }
}

/** OCR supplies editable evidence, never an identity decision or a measured physical dimension. */
export function parsePieceLabelText(value) {
  const text = clean(value).slice(0, 6000);
  const fields = {};
  const aliases = [
    ['traceability', /^(?:c[oó]digo\s+(?:de\s+)?(?:rastreabilidade|rastreio|barras)|rastreabilidade|rastreio)\s*:?\s*/i],
    ['machining', /^(?:c[oó]digo\s+(?:de\s+)?usinagem|usinagem)(?:\s+(?:lado\s+)?[ab])?\s*:?\s*/i],
    ['lot', /^lote(?:\s+geral)?\s*:?\s*/i], ['order', /^pedido\s*:?\s*/i],
    ['customer', /^cliente\s*:\s*/i], ['name', /^pe[çc]a\s*:\s*/i],
    ['color', /^cor(?:\s*\/\s*cava)?\s*:\s*/i], ['material', /^material\s*:\s*/i],
    ['dimensions', /^medidas\s*:\s*/i],
  ];
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const recognized = line => aliases.find(([, expression]) => expression.test(line));
  for (let index = 0; index < lines.length; index += 1) {
    const match = recognized(lines[index]);
    if (!match) continue;
    const [field, expression] = match;
    let found = clean(lines[index].replace(expression, ''));
    if (!found && lines[index + 1] && !recognized(lines[index + 1])) found = lines[index + 1];
    // Keep only the labeled value; another field on the same printed line is not part of a code.
    found = clean(found.split(/\s*\|\s*|\s+(?=(?:Lote|Pedido|Cliente|Ambiente|Medidas|Material|Cor|M[oó]d\.?|Roteiro)\s*:)/i)[0]);
    if (found && !fields[field]) fields[field] = found.slice(0, 240);
  }
  if (fields.dimensions) {
    const match = /^(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(?:mm)?$/i.exec(fields.dimensions);
    if (match) [fields.length, fields.width, fields.thickness] = match.slice(1).map(value => value.replace(',', '.'));
  }
  const unassignedCodes = [...new Set(lines.filter(line => /^\d{5,40}$/.test(line) || /^[a-z]{2,}\d*[.\d][a-z\d.-]{3,}$/i.test(line)))].slice(0, 8);
  const filters = Object.fromEntries(['lot', 'order', 'machining', 'customer', 'name', 'color', 'material', 'length', 'width', 'thickness']
    .filter(field => fields[field]).map(field => [field, fields[field]]));
  return { text, fields, filters, query: fields.traceability || '', unassignedCodes,
    hasReferences: Boolean(fields.traceability || Object.keys(filters).length || unassignedCodes.length) };
}

export function mobilePieceMeasures(piece = {}) {
  return [piece.length ?? piece.height, piece.width, piece.thickness].map(value => {
    const amount = Number(value);
    return value !== null && value !== '' && Number.isFinite(amount) && amount > 0
      ? amount.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '—';
  }).join(' × ') + ' mm';
}

export function buildMobilePieceFilters(values = {}) {
  const out = {};
  for (const field of ['lot', 'order', 'traceability', 'machining', 'name', 'customer', 'color', 'material']) {
    const value = clean(values[field]);
    if (value.length > 80) throw new Error('Os filtros de texto aceitam até 80 caracteres. Revise o texto extraído, sem cortar um identificador.');
    if (value) out[field] = value;
  }
  for (const field of ['length', 'width', 'thickness']) {
    const value = clean(values[field]);
    if (!value) continue;
    if (!/^\d+(?:[.,]\d+)?$/.test(value) || !(Number(value.replace(',', '.')) > 0)) throw new Error('Informe medidas positivas em milímetros, sem unidade no campo.');
    out[field] = Number(value.replace(',', '.'));
  }
  return out;
}

export const isGeneratedPieceCode = value => /^(?:MARCENARIA-|PCP-SEM-ETIQUETA-)/.test(clean(value));
export const sameMobileText = (a, b) => key(a) === key(b);
