import { pieceMachining } from './pieceMachining.mjs';
const clean = value => String(value ?? '').trim();
const number = value => Number(String(value).replace(',', '.'));

const dimensionMatches = description => [...clean(description).matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)(?:\s*[x×]\s*\d+(?:[.,]\d+)?)*(?![\d.,])/gi)];
/** PCP column L describes the cut item. K describes its source board and is never parsed here. */
export function descriptionDimensions(description) {
  const matches = dimensionMatches(description);
  if (matches.length !== 1) return null;
  const [length, width, thickness] = matches[0].slice(1, 4).map(number);
  if (![length, width, thickness].every(n => Number.isFinite(n) && n > 0)) return null;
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
    ambiguousDescription: dimensionMatches(description).length > 1,
    description,
    ...pieceMachining(piece, source),
  };
}
