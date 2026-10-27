import { extractPieceMeasureReferences, parsePieceMeasureSearch } from './pieceMeasureSearch.mjs';
import { formatConsultationMeasures } from './consultationMeasures.mjs';
const clean = value => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
const key = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const MOBILE_PHOTO_MAX_BYTES = 12 * 1024 * 1024;
export const MOBILE_PHOTO_MAX_PIXELS = 24_000_000;

export function assertPiecePhoto(file) {
  if (!file || !/^image\/(jpeg|png|webp|bmp)$/.test(file.type) || !file.size || file.size > MOBILE_PHOTO_MAX_BYTES) {
    throw new Error('Selecione uma foto JPG, PNG, WebP ou BMP de até 12 MB.');
  }
}

/** OCR supplies editable references, never an identity decision or a measured physical dimension. */
export function parsePieceLabelText(value, options = {}) {
  const text = clean(value).slice(0, 6000), fields = {};
  const measureCandidates = extractPieceMeasureReferences(text, options);
  const aliases = [
    ['traceability', /^(?:c[oó]digos?\s+(?:de\s+)?(?:rastreabilidade|rastreio|barras)|rastreabilidade|rastreio)\s*:?\s*/i],
    ['machining', /^(?:c[oó]digos?\s+(?:de\s+)?usinagem|usinagem)(?:\s+(?:lado\s+)?[ab])?\s*:?\s*/i],
    ['lot', /^lote(?:\s+geral)?\s*:?\s*/i], ['order', /^pedido\s*:?\s*/i],
    ['customer', /^cliente\s*:\s*/i], ['name', /^pe[çc]as?\s*:\s*/i],
    ['color', /^cor(?:\s*\/\s*cava)?\s*:\s*/i], ['material', /^material\s*:\s*/i],
    ['dimensions', /^medidas\s*:\s*/i],
  ];
  const inline = /(?:^|[|;]?\s+)(?:c[oó]digos?\s+(?:de\s+)?(?:rastreabilidade|rastreio|barras|usinagem)(?:\s+(?:lado\s+)?[ab])?|rastreabilidade|rastreio|usinagem(?:\s+(?:lado\s+)?[ab])?|lote(?:\s+geral)?|pedido|cliente|pe[çc]as?|cor(?:\s*\/\s*cava)?|material|medidas|qtd\.?|quantidade|ambiente|m[oó]d\.?|roteiro|id\s+pcp)\s*:\s*/gi;
  const headers = /c[oó]digos?\s+(?:de\s+)?(?:rastreabilidade|rastreio|barras|usinagem)/gi;
  const validCode = found => /^[\p{L}\p{N}][\p{L}\p{N}._/-]{2,119}$/u.test(found) && /\d/.test(found) && !/^\d{2}\/\d{2}\/\d{4}$/.test(found);
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const recognized = line => aliases.find(([, expression]) => expression.test(line));
  const store = (field, found) => {
    found = clean(found).replace(/^[|;]\s*|\s*[|;]$/g, '');
    if (!found || fields[field]) return;
    if (['traceability', 'machining', 'lot', 'order'].includes(field) && !validCode(found)) return;
    if (['lot', 'order'].includes(field) && found.length > 80) return;
    fields[field] = found.slice(0, 240);
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index], matches = [...line.matchAll(inline)];
    if (matches.length) {
      for (let part = 0; part < matches.length; part += 1) {
        const match = matches[part], label = clean(match[0]).replace(/^[|;]\s*/, ''), definition = recognized(label);
        if (!definition) continue; // Known non-search labels terminate the preceding field, e.g. Qtd.
        let found = line.slice(match.index + match[0].length, matches[part + 1]?.index ?? line.length);
        if (!clean(found) && matches.length === 1 && lines[index + 1] && !recognized(lines[index + 1])) found = lines[index + 1];
        store(definition[0], found);
      }
      continue;
    }
    const match = recognized(line);
    if (!match) continue;
    // Two barcode headings share a row on the printed label. Without spatial evidence,
    // the next row's two values cannot safely be attributed to either heading.
    if ([...line.matchAll(headers)].length > 1) continue;
    let found = clean(line.replace(match[1], ''));
    if (!found && lines[index + 1] && !recognized(lines[index + 1])) found = lines[index + 1];
    store(match[0], found);
  }
  if (fields.dimensions) {
    const match = /^(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(?:mm)?$/i.exec(fields.dimensions);
    if (match) [fields.length, fields.width, fields.thickness] = match.slice(1).map(value => value.replace(',', '.'));
  }
  const unassignedCodes = [...new Set(lines.flatMap(line => line.split(/\s+/)).map(token => token.replace(/^[|;:]+|[|;:,]+$/g, '')).filter(token =>
    /^\d{5,40}$/.test(token) || (/^[a-z]{2,}[a-z\d._/-]{3,}$/i.test(token) && /\d/.test(token))))].slice(0, 8);
  const suggestedFilters = Object.fromEntries(['lot', 'order', 'machining', 'customer', 'name', 'color', 'material', 'length', 'width', 'thickness']
    .filter(field => fields[field]).map(field => [field, fields[field]]));
  const query = fields.traceability || fields.machining || '';
  // OCR errors in an unrelated description/color must not veto a valid code with an AND filter.
  const filters = query ? {} : fields.order ? { order: fields.order, ...(fields.lot ? { lot: fields.lot } : {}) }
    : fields.lot ? { lot: fields.lot } : fields.customer ? { customer: fields.customer } : fields.name ? { name: fields.name } : {};
  return { text, fields, filters, suggestedFilters, query, unassignedCodes, measureCandidates,
    hasReferences: Boolean(query || Object.keys(suggestedFilters).length || unassignedCodes.length || measureCandidates.length) };
}

export function mobilePieceMeasures(piece = {}) {
  return formatConsultationMeasures(piece);
}

export function buildMobilePieceFilters(values = {}) {
  const out = {};
  if (clean(values.measure_search)) {
    const parsed = parsePieceMeasureSearch(values.measure_search);
    if (!parsed) throw new Error("Confira as medidas. Ex.: 500x150.75x150,75mm.");
    out.measure_search = parsed.normalized;
  }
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

