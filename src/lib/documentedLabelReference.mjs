import { descriptionDimensions } from './pieceProjectSpecification.mjs';

const positive = value => Number.isFinite(Number(value)) && Number(value) > 0 && Number(value) <= 1000000;
const clean = value => String(value ?? '').trim();

/** Suggestions for a reviewed illustrative label only; never changes physical cut axes. */
export function documentedReferenceDimensions(piece, override) {
  if (override) return Object.fromEntries(['length', 'width', 'thickness'].map(key => [key, positive(override[key]) ? Number(override[key]) : null]));
  const description = clean(piece.source_description || piece.piece_name || piece.description);
  const exact = descriptionDimensions(description);
  if (exact) return exact;
  const groups = [...description.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?){2,7})(?![\d.,])/gi)]
    .map(match => match[1].split(/[x×]/i).map(value => Number(value.trim().replace(',', '.'))));
  const candidates = groups.filter(group => group.length === 4 && group.every(positive) && group.slice(0, 3).includes(group[3]));
  const candidate = candidates[0];
  const signature = group => [...group.slice(0, 3)].sort((a, b) => a - b).join(':');
  if (candidate && candidates.every(group => group.slice(0, 3).join(':') === candidate.slice(0, 3).join(':')) &&
      groups.every(group => group.length <= 4 && signature(group) === signature(candidate))) {
    return { length: candidate[0], width: candidate[1], thickness: candidate[2] };
  }
  return { length: null, width: null, thickness: null };
}

export function documentedReferencePreview(piece, override) {
  return { ...piece, ...documentedReferenceDimensions(piece, override),
    is_documented_label_reference: true, traceability_code: '', machining_code: '', machining_side_a: '', machining_side_b: '',
    pcp_import_batch_id: null, route_steps: [] };
}

/** Preserve physical expansion; add a document label only when no physical piece resolves. */
export function consultationLabelRows(availableRows, selectedIds, physicalRowsFor) {
  const requested = selectedIds === null ? null : new Set(selectedIds);
  const selected = requested === null ? availableRows : availableRows.filter(row => requested.has(row.id));
  if (requested !== null && requested.size !== selected.length) throw new Error('A seleção mudou. Atualize e selecione novamente.');
  const result = new Map(), physicalById = new Map(physicalRowsFor(selectedIds).map(row => [row.id, row]));
  for (const row of selected) {
    const references = row.is_documented_missing ? [...row.physical_piece_ids, ...row.physical_root_piece_ids] : [row.id];
    const physical = references.map(id => physicalById.get(id)).filter(Boolean);
    for (const item of physical.length ? physical : row.is_documented_missing ? [row] : []) result.set(item.id, item);
  }
  return [...result.values()];
}

