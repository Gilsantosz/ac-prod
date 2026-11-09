import { loadOrderConsultation, assertOrderConsultationRevision } from './orderConsultationService';
import { loadExternalPackaging } from './externalPackagingService';
import { buildMissingConsultationSnapshot } from './consultationMissingSelection.mjs';
import { consultationProgress, filterConsultationRows } from './orderConsultationModel.mjs';

/** Full reads belong to an explicit document/detail action, never page navigation. */
export async function loadConsultationRevisionDocument({ target, sectorId, revision, missingOnly, importId, filters, selection }, signal) {
  const assertRevision = () => assertOrderConsultationRevision({ ...target, revision }, sectorId, signal);
  await assertRevision();
  const snapshot = await loadOrderConsultation(target, sectorId, signal);
  let projection = null;
  if (missingOnly) {
    const reconciliation = await loadExternalPackaging(target.id, sectorId, signal);
    if (reconciliation.selection?.import_id !== importId) throw new Error('O arquivo de faltantes mudou. Atualize antes de gerar o documento.');
    projection = buildMissingConsultationSnapshot(snapshot, reconciliation.selection);
  }
  await assertRevision();
  const source = projection?.snapshot || snapshot;
  const { routeMode, ...rowFilters } = filters;
  const activeSnapshot = routeMode ? {
    ...source, rows: source.rows.map(row => ({ ...row, progress: consultationProgress(row, { routeMode }) })),
  } : source;
  const availableRows = filterConsultationRows(activeSnapshot, rowFilters);
  const ids = selection === null ? null : selection?.all
    ? availableRows.filter(row => !selection.excluded.includes(row.id)).map(row => row.id)
    : selection;
  return { snapshot: activeSnapshot, projection, availableRows, ids, physicalSnapshot: snapshot };
}
