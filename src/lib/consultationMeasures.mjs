import { descriptionMeasureSequence } from './pieceProjectSpecification.mjs';

const positive = value => value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value)) && Number(value) > 0;

/** The CSV describes the product; a linked PCP component may use rotated axes. */
export function consultationMeasureSequence(piece = {}) {
  const descriptions = piece.is_documented_missing
    ? [piece.source_description || piece.piece_name || piece.description]
    : [piece.piece_name, piece.description];
  for (const description of descriptions) {
    const sequence = descriptionMeasureSequence(description);
    if (sequence) return sequence;
  }
  if (piece.is_documented_missing && !piece.physical_identity_available) return [];
  return [piece.length, piece.width, piece.thickness].map(value => positive(value) ? Number(value) : null);
}

export function formatConsultationMeasures(piece) {
  const sequence = consultationMeasureSequence(piece);
  if (!sequence.length) return 'Não informadas no CSV';
  return sequence.map(value => value === null ? '—' : value.toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 6 })).join(' × ') + ' mm';
}

/** Exact numeric dimensions, complete or consecutive partial source sequence. */
export function parseConsultationMeasureSearch(query = '') {
  const text = String(query ?? '').trim();
  if (!text) return [];
  if (text.length > 120) return null;
  const parts = text.split(/\s*[x×]\s*/i).map(part => part.replace(/\s*mm\s*$/i, '').trim());
  if (parts.length > 8 || parts.some(part => !/^\d+(?:[.,]\d+)?$/.test(part))) return null;
  const values = parts.map(part => Number(part.replace(',', '.')));
  return values.every(value => Number.isFinite(value) && value > 0) ? values : null;
}

export function matchesConsultationMeasures(piece, values) {
  if (values === null) return false;
  if (!values.length) return true;
  const sequence = consultationMeasureSequence(piece);
  return sequence.some((_value, start) => start + values.length <= sequence.length && values.every((value, index) => sequence[start + index] === value));
}
