/** Shared grammar for manual, progressive and photographed dimensions in mm. */
export function parsePieceMeasureSearch(value = '', { progressive = true } = {}) {
  const raw = String(value ?? '').replace(/\u00a0/g, ' ').trim();
  if (!raw) return { values: [], completed: [], prefix: null, normalized: '' };
  if (raw.length > 120 || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  const closed = /mm\s*$/i.test(raw);
  const text = raw.replace(/mm/gi, '').trim().replace(/\s*[x×]\s*/gi, 'x').replace(/\s+/g, 'x');
  const trailing = text.endsWith('x');
  const parts = text.split('x');
  if (trailing) parts.pop();
  if (!parts.length || parts.length + (trailing ? 1 : 0) > 8 || (!progressive && trailing)) return null;
  const prefixMode = progressive && !closed;
  const tokens = [];
  for (let index = 0; index < parts.length; index++) {
    const last = index === parts.length - 1;
    const partial = prefixMode && !trailing && last;
    if (!(partial ? /^\d+(?:[.,]\d*)?$/ : /^\d+(?:[.,]\d+)?$/).test(parts[index])) return null;
    const token = parts[index].replace(',', '.').replace(/^0+(?=\d)/, '');
    const number = Number(token);
    if (!Number.isFinite(number) || number > 100000 || number < 0 || (!partial && number === 0)) return null;
    tokens.push(token);
  }
  if (closed && trailing) return null;
  const values = tokens.map(Number);
  const prefix = prefixMode ? trailing ? '' : tokens.at(-1) : null;
  const completed = prefixMode && !trailing ? values.slice(0, -1) : values;
  return { values, completed, prefix, normalized: tokens.join('x') + (trailing ? 'x' : closed ? 'mm' : '') };
}

export function matchesPieceMeasureSequence(sequence, search) {
  if (!search) return false;
  if (!search.values.length) return true;
  const size = search.completed.length + (search.prefix !== null ? 1 : 0);
  return sequence.some((_value, start) => start + size <= sequence.length &&
    search.completed.every((value, index) => sequence[start + index] === value) &&
    (search.prefix === null || sequence[start + search.completed.length] > 0 &&
      (String(sequence[start + search.completed.length]).startsWith(search.prefix) || Number(search.prefix) === sequence[start + search.completed.length])));
}

export function splitPieceSearchQuery(value = '') {
  const raw = String(value).trim(), parsed = parsePieceMeasureSearch(raw);
  if (parsed?.values.length) return { measureSearch: raw, descriptionSearch: '' };
  const embedded = /(?:^|\s)(\d[\d.,]*(?:\s*[x×]\s*\d*[\d.,]*)+(?:\s*mm)?)(?=\s|$)/i.exec(raw);
  if (embedded) return { measureSearch: embedded[1].trim(), descriptionSearch: (raw.slice(0, embedded.index) + ' ' + raw.slice(embedded.index + embedded[0].length)).trim() };
  if (/^\d/.test(raw) && /[x×]/i.test(raw)) return { measureSearch: raw, descriptionSearch: '' };
  return { measureSearch: '', descriptionSearch: raw };
}

/** Only legible numeric text is a measure reference; no pixel-to-mm inference. */
export function extractPieceMeasureReferences(value = '', { measureOnly = false } = {}) {
  const candidates = new Map();
  for (const line of String(value).slice(0, 6000).split(/\r?\n/)) {
    if (/^\s*(?:v?m[ae]t\.?\s*:|material\b|mat[eé]ria.prima\b|chapa\b|mdf\b|mdp\b)/i.test(line) && !/medidas?\s*:/i.test(line)) continue;
    const spans = line.match(/(?<![\p{L}\d.,])\d+(?:[.,]\d+)?\s*(?:mm\s*)?(?:[x×]\s*\d+(?:[.,]\d+)?\s*(?:mm\s*)?){1,7}(?![\p{L}\d.,])/giu) || [];
    if (!spans.length && (/^\s*(?:medidas?|comprimento|largura|espessura)\s*:/i.test(line) || measureOnly)) {
      const single = line.replace(/^\s*(?:medidas?|comprimento|largura|espessura)\s*:\s*/i, '').trim();
      if (/^\d+(?:[.,]\d+)?\s*(?:mm)?$/i.test(single)) spans.push(single);
    }
    for (const span of spans) {
      const parsed = parsePieceMeasureSearch(span, { progressive: false });
      if (!parsed?.values.length) continue;
      const text = parsed.values.join('x') + 'mm';
      candidates.set(text, text);
      if (candidates.size >= 8) return [...candidates.values()];
    }
  }
  return [...candidates.values()];
}
