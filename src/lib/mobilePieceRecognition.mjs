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
    ['traceability', /^(?:id\s*[.\s_-]*erp|c[oó]digos?\s+(?:de\s+)?(?:rastreabilidade|rastreio|barras)|rastreabilidade|rastreio)\s*:?\s*/i],
    ['machining', /^(?:c[oó]digos?\s+(?:de\s+)?usinagem|usinagem|m[oó]d\.?|item)(?:\s+(?:lado\s+)?[ab])?\s*:?\s*/i],
    ['lot', /^lote(?:\s+geral)?\s*:?\s*/i], ['order', /^pedido\s*:?\s*/i],
    ['customer', /^cliente\s*:\s*/i], ['name', /^pe[çc]as?\s*:\s*/i],
    ['environment', /^ambiente\s*:\s*/i],
    ['color', /^cor(?:\s*\/\s*cava)?\s*:\s*/i], ['material', /^(?:material|m[ae]t\.?)\s*:\s*/i],
    ['dimensions', /^medidas\s*:\s*/i],
  ];
  const inline = /(?:^|[|;]?\s+)(?:c[oó]digos?\s+(?:de\s+)?(?:rastreabilidade|rastreio|barras|usinagem)(?:\s+(?:lado\s+)?[ab])?|rastreabilidade|rastreio|id[.\s_-]*erp|usinagem(?:\s+(?:lado\s+)?[ab])?|lote(?:\s+geral)?|pedido|cliente|pe[çc]as?|cor(?:\s*\/\s*cava)?|material|m[ae]t\.?|medidas|qtd\.?|quantidade|ambiente|m[oó]d\.?\s*id|m[oó]d\.?|item|roteiro|id\s+pcp)\s*:\s*/gi;
  const headers = /c[oó]digos?\s+(?:de\s+)?(?:rastreabilidade|rastreio|barras|usinagem)/gi;
  const validCode = found => /^[\p{L}\p{N}][\p{L}\p{N}._/-]{2,119}$/u.test(found) && /\d/.test(found) && !/^\d{2}\/\d{2}\/\d{4}$/.test(found);
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  // Repair only the printed header (e.g. Oliante/2eça), never numbers or values.
  const headerNames = { cliente: 'customer', ambiente: 'environment', peca: 'name', material: 'material', met: 'material', mat: 'material', medidas: 'dimensions', lote: 'lot', pedido: 'order', iderp: 'traceability', rastreabilidade: 'traceability', usinagem: 'machining', mod: 'machining', item: 'machining' };
  const distance = (a, b) => { let previous = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const row = [i]; for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j-1]+1, previous[j]+1, previous[j-1]+(a[i-1] === b[j-1] ? 0 : 1)); previous = row; } return previous[b.length]; };
  const recognized = line => {
    const exact = aliases.find(([, expression]) => expression.test(line)); if (exact) return exact;
    const header = /^\s*([^:]{2,26}):\s*/.exec(line); if (!header) return undefined;
    const normalized = key(header[1]).replace(/[^a-z]/g, '');
    const ranked = Object.entries(headerNames).map(([label, field]) => ({ field, score: distance(normalized, label) })).sort((a,b) => a.score-b.score);
    const best = ranked[0], threshold = normalized.length >= 6 ? 2 : normalized.length >= 3 ? 1 : 0;
    if (best.score > threshold || ranked.some(item => item.score === best.score && item.field !== best.field)) return undefined;
    return [best.field, new RegExp('^' + header[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')];
  };
  const store = (field, found) => {
    found = clean(found).replace(/^[|;]\s*|\s*[|;]$/g, '');
    if (field === 'traceability') found = found.replace(/^[*"“”']+|[\s*"“”'+~]+$/g, '').trim();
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
    const match = /^(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)(?=\s|mm|$)/i.exec(fields.dimensions);
    if (match) [fields.length, fields.width, fields.thickness] = match.slice(1).map(value => value.replace(',', '.'));
  }
  const unassignedCodes = [...new Set(lines.flatMap(line => line.split(/\s+/)).map(token => token.replace(/^[|;:]+|[|;:,]+$/g, '')).filter(token =>
    /^\d{5,40}$/.test(token) || (/^[a-z]{2,}[a-z\d._/-]{3,}$/i.test(token) && /\d/.test(token))))].slice(0, 8);
  const suggestedFilters = Object.fromEntries(['lot', 'order', 'machining', 'customer', 'environment', 'name', 'color', 'material', 'length', 'width', 'thickness']
    .filter(field => fields[field]).map(field => [field, fields[field]]));
  const query = fields.traceability || fields.machining || '';
  const textQuery = !query && !Object.keys(suggestedFilters).length ? (lines.find(line => /^[\p{L}][\p{L}\d\s-]{2,79}$/u.test(line) && /[\p{L}]{3}/u.test(line)) || '') : '';
  // OCR errors in an unrelated description/color must not veto a valid code with an AND filter.
  const filters = query ? {} : fields.order ? { order: fields.order, ...(fields.lot ? { lot: fields.lot } : {}) }
    : fields.lot ? { lot: fields.lot } : fields.customer ? { customer: fields.customer } : fields.name ? { name: fields.name } : {};
  return { text, fields, filters, suggestedFilters, query, textQuery, unassignedCodes, measureCandidates,
    hasReferences: Boolean(query || textQuery || Object.keys(suggestedFilters).length || unassignedCodes.length || measureCandidates.length) };
}

export function mobilePieceMeasures(piece = {}) {
  return formatConsultationMeasures(piece);
}

/** At most four bounded queries, strongest evidence first; partial matches remain candidates. */
export function mobilePhotoSearchPlan(reference) {
  const fields = reference.fields || {}, plan = [], seen = new Set();
  const add = (query = '', filters = {}) => {
    const value = { query, filters: buildMobilePieceFilters(filters) };
    if (!query && !Object.keys(value.filters).length) return;
    const fingerprint = JSON.stringify(value); if (!seen.has(fingerprint)) { seen.add(fingerprint); plan.push(value); }
  };
  if (reference.query) add(reference.query);
  const declared = fields.length && fields.width && fields.thickness ? `${fields.length}x${fields.width}x${fields.thickness}mm` : null;
  const measure = declared || reference.measureCandidates?.[0];
  const words = value => clean(value).replace(/\d+(?:[.,]\d+)?\s*(?:[x×]\s*\d+(?:[.,]\d+)?){1,7}\s*(?:mm)?/gi, '').match(/[\p{L}][\p{L}\d-]*/gu)?.filter(word => word.length <= 80).slice(0,3).join(' ').slice(0,80).trim() || '';
  const context = fields.order ? { order: fields.order, ...(fields.lot ? { lot: fields.lot } : {}) } : fields.lot ? { lot: fields.lot } : fields.customer ? { customer: words(fields.customer) } : fields.environment ? { environment: words(fields.environment) } : {};
  const name = words(fields.name), material = words(fields.material);
  add('', { ...context, ...(measure ? { measure_search: measure } : name ? { name } : material ? { material } : {}) });
  if (measure) add('', { measure_search: measure, ...(name ? { name } : {}) });
  if (Object.keys(context).length) add('', context);
  if (measure) add('', { measure_search: measure });
  else if (name || material) add('', name ? { name } : { material });
  if (!plan.length && reference.textQuery) add(reference.textQuery);
  return plan.slice(0,4);
}

export function buildMobilePieceFilters(values = {}) {
  const out = {};
  if (clean(values.measure_search)) {
    const parsed = parsePieceMeasureSearch(values.measure_search);
    if (!parsed) throw new Error("Confira as medidas. Ex.: 500x150.75x150,75mm.");
    out.measure_search = parsed.normalized;
  }
  for (const field of ['lot', 'order', 'traceability', 'machining', 'name', 'customer', 'environment', 'color', 'material']) {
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

