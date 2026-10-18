const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** Project the complete authorized snapshot, never the paginated reconciliation rows. */
export function buildMissingConsultationSnapshot(snapshot, selection) {
  if (!snapshot?.found || !selection || !uuid(selection.import_id) ||
      !['preview', 'applying', 'completed', 'stopped'].includes(selection.state) ||
      !Number.isSafeInteger(selection.missing_count) || selection.missing_count < 0 ||
      !Array.isArray(selection.missing_piece_ids) || !Array.isArray(selection.missing_root_piece_ids) ||
      [selection.missing_piece_ids, selection.missing_root_piece_ids].some(ids =>
        ids.length !== selection.missing_count || ids.some(id => !uuid(id)) || new Set(ids).size !== ids.length)) {
    throw new Error('Não foi possível confirmar a lista completa de faltantes. Atualize a conciliação antes de imprimir.');
  }
  const roots = new Set(selection.missing_root_piece_ids);
  const ids = new Set([...roots, ...selection.missing_piece_ids]);
  const rows = snapshot.rows.filter(row => ids.has(row.id));
  // Originals remain the default print population. Replacements retain their audited label flow.
  const availableRoots = new Set(rows.filter(row => !row.is_replacement && roots.has(row.id)).map(row => row.id));
  const unavailableOriginals = roots.size - availableRoots.size;
  const source = selection.state === 'preview' ? 'Prévia de faltantes' : selection.state === 'completed' ? 'Faltantes confirmados' : 'Faltantes da conciliação em andamento/interrompida';
  return {
    snapshot: { ...snapshot, rows, target: { ...snapshot.target,
      description: `${source}: ${selection.file_name || 'CSV persistido'}. Somente peças associadas à lista de faltantes. ${snapshot.target.description || ''}`.trim(),
    } },
    unavailableOriginals,
    selectionKey: JSON.stringify([selection.import_id, selection.state, selection.missing_root_piece_ids, selection.missing_piece_ids]),
  };
}
