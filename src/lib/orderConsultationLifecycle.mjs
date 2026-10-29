const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const normalized = value => String(value || '').trim().toLowerCase();
const finalizedImports = new Set(['imported', 'completed', 'processed']);
const finishedProduction = new Set(['completed', 'closed', 'shipped']);
export const isPcpProductionClosed = batch => batch?.production_archived === true || Boolean(batch?.production_closed_at);

export function pcpConsultationHref(kind, record) {
  if (!uuid.test(record?.id || '')) return null;
  if (kind === 'general_lot') {
    if (!finalizedImports.has(normalized(record.status)) || !String(record.general_lot_code || '').trim()) return null;
  } else if (kind !== 'order' || ['cancelled', 'canceled'].includes(normalized(record.status))) return null;
  return `/consulta-pedidos?kind=${kind}&id=${record.id}&source=pcp`;
}

/** Import completion is distinct from production closure. Read only confirmed lifecycle fields. */
export function isConsultationProductionClosed({ kind, record, lots = [], batches = [] }) {
  // Documented products are separate from physical PCP completion. A general
  // lot stays available for its active CSV even when all physical orders ended.
  if (kind === 'general_lot' && !record?.production_closed_at && Number(record?.documented_missing_parts) > 0) return false;
  if (kind === 'general_lot' && isPcpProductionClosed(record)) return true;
  const byId = new Map(batches.map(batch => [batch.id, batch]));
  if (record?.pcp_import_batch_id && isPcpProductionClosed(byId.get(record.pcp_import_batch_id))) return true;
  const relevant = kind === 'lot' ? [record] : lots;
  return relevant.length > 0 && relevant.every(lot =>
    isPcpProductionClosed(byId.get(lot.pcp_import_batch_id)) ||
    finishedProduction.has(normalized(lot.status) || normalized(lot.current_status)));
}

