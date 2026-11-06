import { descriptionMeasureSequence } from './pieceProjectSpecification.mjs';
import { parsePieceMeasureSearch, matchesPieceMeasureSequence } from './pieceMeasureSearch.mjs';
import { pieceBoxDimensions } from './pieceAssemblyModel.mjs';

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
  return [piece.length ?? piece.height, piece.width, piece.thickness].map(value => positive(value) ? Number(value) : null);
}

export function formatConsultationMeasures(piece) {
  let sequence = pieceBoxDimensions(piece);
  // A missing-list product can differ from its linked physical component. Keep
  // the CSV product source, without presenting a repeated fourth value as an axis.
  if (piece?.is_documented_missing && !piece.physical_identity_available) {
    const source = consultationMeasureSequence(piece);
    sequence = source.length === 3 ? source : source.length === 4 && source[3] === source[1] ? source.slice(0, 3) : null;
  }
  if (!sequence?.length) return 'Não informadas no CSV';
  return sequence.map(value => value === null ? '—' : value.toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 6 })).join(' × ') + ' mm';
}

/** Exact numeric dimensions, complete or consecutive partial source sequence. */
export function parseConsultationMeasureSearch(query = '') {
  return parsePieceMeasureSearch(query, { progressive: false })?.values ?? null;
}

export function matchesProgressiveConsultationMeasures(piece, search) {
  return matchesPieceMeasureSequence(consultationMeasureSequence(piece), search);
}

export function matchesConsultationMeasures(piece, values) {
  if (values === null) return false;
  if (!values.length) return true;
  const sequence = consultationMeasureSequence(piece);
  return sequence.some((_value, start) => start + values.length <= sequence.length && values.every((value, index) => sequence[start + index] === value));
}

