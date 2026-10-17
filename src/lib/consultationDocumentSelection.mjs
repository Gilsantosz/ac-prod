/** Selection is a UI scope, not an authorization boundary. Exporters recheck access. */
export function consultationSelectionKey({ sector, kind, id, category, status, population }) {
  return JSON.stringify([sector?.id ?? null, sector?.generation ?? null, kind, id, category, status, population]);
}

export function toggleConsultationSelection(current, ids, checked) {
  const next = new Set(current);
  for (const id of ids) checked ? next.add(id) : next.delete(id);
  return [...next];
}

/** Resolve exact IDs against the complete filtered snapshot, never just its visible page. */
export function selectConsultationDocumentRows(available, ids) {
  if (!Array.isArray(available) || !Array.isArray(ids) || !ids.length ||
      ids.some(id => typeof id !== 'string' || !id.trim())) {
    throw new Error('Selecione pelo menos uma peça para gerar o documento.');
  }
  const requested = new Set(ids);
  const seen = new Set();
  const selected = [];
  for (const row of available) {
    if (!requested.has(row.id)) continue;
    if (seen.has(row.id)) throw new Error('Identificação duplicada na consulta. Atualize antes de imprimir.');
    seen.add(row.id);
    selected.push(row);
  }
  if (selected.length !== requested.size) {
    throw new Error('A seleção mudou ou contém peças fora dos filtros atuais. Atualize e selecione novamente.');
  }
  return selected;
}

export function buildSelectedConsultationInput(input, available, ids) {
  if (!input.snapshot?.found || !input.sector?.id || input.snapshot.sector_id !== input.sector.id) {
    throw new Error('Atualize a consulta no setor atual antes de gerar o documento.');
  }
  const rows = selectConsultationDocumentRows(available, ids);
  // Keep original identities, metadata and quantities. No row can enter from another snapshot.
  const original = new Map(input.snapshot.rows.map(row => [row.id, row]));
  if (rows.some(row => original.get(row.id) !== row)) {
    throw new Error('Seleção incompatível com a consulta atual. Consulte novamente.');
  }
  return {
    ...input,
    snapshot: {
      ...input.snapshot,
      rows,
      target: {
        ...input.snapshot.target,
        description: `Seleção específica: ${rows.length} registro(s). Este documento contém somente as peças selecionadas.` +
          (input.snapshot.target.description ? ` ${input.snapshot.target.description}` : ''),
      },
    },
  };
}
