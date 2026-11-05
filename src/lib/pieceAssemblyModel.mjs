export function pieceBoxDimensions(piece) {
  // PCP stores F as width and G as height. Keep its source axes, including square/rotated panels.
  const dimensions = ((piece?.pcp_import_batch_id || piece?.batch_id) && Number(piece?.height) > 0
    ? [piece.width, piece.height, piece.thickness]
    : [piece?.length, piece?.width, piece?.thickness]).map(Number);
  return dimensions.every(value => Number.isFinite(value) && value > 0 && value <= 100000) ? dimensions : null;
}

export function assemblyDraft(piece, document) {
  if (document) return { ...document, parts: document.parts.map(part => ({ ...part, piece_id: part.piece.id })) };
  return { name: '', environment: piece.environment || '', source: '', version: 0,
    parts: [{ piece, piece_id: piece.id, position: [0, 0, 0], rotation: [0, 0, 0], location: '' }] };
}

export function assemblySavePayload(draft) {
  if (!draft.name.trim() || !draft.source.trim()) throw new Error('Informe o nome do módulo e a origem da montagem.');
  if (!Array.isArray(draft.parts) || !draft.parts.length || draft.parts.length > 300) throw new Error('A composição deve ter entre 1 e 300 ocorrências.');
  const seen = new Set();
  const parts = draft.parts.map(part => {
    const piece_id = part.piece_id || part.piece?.id;
    if (!piece_id || seen.has(piece_id)) throw new Error('Cada ocorrência deve aparecer uma única vez.');
    seen.add(piece_id);
    for (const [key, bound] of [['position', 100000], ['rotation', 360]]) {
      if (!Array.isArray(part[key]) || part[key].length !== 3 || !part[key].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= bound)) throw new Error('Confira os três valores de posição e rotação de cada peça.');
    }
    return { piece_id, position: part.position, rotation: part.rotation, location: String(part.location || '') };
  });
  return { id: draft.id, version: draft.version, name: draft.name.trim(), environment: draft.environment || '', source: draft.source.trim(), parts };
}

// Explosion is a transient display offset, never a change to saved coordinates.
export function explodedPosition(position, center, separation, index = 0) {
  const delta = position.map((v, axis) => v - center[axis]);
  const length = Math.hypot(...delta);
  const direction = length ? delta.map(v => v / length) : [Math.cos(index * 2.4), 0, Math.sin(index * 2.4)];
  return position.map((v, axis) => v + direction[axis] * separation);
}
