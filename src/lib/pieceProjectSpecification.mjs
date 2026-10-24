import { pieceMachining } from './pieceMachining.mjs';
const clean = value => String(value ?? '').trim();
const number = value => Number(String(value).replace(',', '.'));

const dimensionMatches = description => [...clean(description).matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)(?:\s*[x×]\s*\d+(?:[.,]\d+)?)*(?![\d.,])/gi)];
/** Display the complete source sequence without assigning or rotating cut axes. */
export function descriptionMeasureSequence(description) {
  const matches = dimensionMatches(description);
  if (matches.length !== 1) return null;
  const values = matches[0][0].split(/[x×]/i).map(number);
  return values.every(value => Number.isFinite(value) && value > 0) ? values : null;
}
/** PCP column L describes the cut item. K describes its source board and is never parsed here. */
export function descriptionDimensions(description) {
  const matches = dimensionMatches(description);
  if (matches.length !== 1) return null;
  const [length, width, thickness] = matches[0].slice(1, 4).map(number);
  if (![length, width, thickness].every(n => Number.isFinite(n) && n > 0)) return null;
  // Promob can append a repeated axis, e.g. 2500x986.5x6x986.5.
  // A different fourth value is ambiguous (381.5x6x6x692): ignoring it
  // would turn a 692x381.5 board into a 381.5x6 strip. Do not guess axes.
  const extra = matches[0][0].split(/[x×]/i).slice(3).map(number);
  if (extra.some(value => ![length, width, thickness].includes(value))) return null;
  return { length, width, thickness };
}

export function pieceProjectSpecification(piece = {}, source) {
  const cells = Array.isArray(source?.raw_cells) ? source.raw_cells : [];
  const description = clean(cells[11]) || clean(piece.piece_name || piece.name || piece.description);
  const described = descriptionDimensions(description);
  return {
    length: described?.length ?? piece.length,
    width: described?.width ?? piece.width,
    thickness: described?.thickness ?? piece.thickness,
    dimensionSource: described ? 'description' : 'registered',
    ambiguousDescription: dimensionMatches(description).length > 0 && !described,
    description,
    ...pieceMachining(piece, source),
  };
}

