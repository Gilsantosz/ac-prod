import { PRODUCTION_TABLE_QUERY_KEYS } from './productionRealtimePolicy.js';

const changedTables = ['production_pieces', 'production_lots', 'promob_import_batches', 'replacement_orders', 'lot_step_events'];
const roots = new Set([
  ...changedTables.flatMap(table => PRODUCTION_TABLE_QUERY_KEYS[table].map(key => key[0])),
  'order-consultation', 'order-consultation-ongoing-lots',
  'lotIntegrityData', 'lotPiecesFull', 'problematicPieces', 'outOfFlowReadings', 'integrityAuditLogs',
  'packing-progress', 'lot-readings', 'lot-events', 'joinery-lots', 'joinery-monitor',
]);

/** A confirmed bulk mutation needs one authoritative refresh, not a refetch per piece. */
export async function invalidateExternalPackagingQueries(queryClient) {
  try {
    await queryClient.invalidateQueries({ predicate: query => roots.has(query.queryKey?.[0]), refetchType: 'active' });
    return true;
  } catch (error) {
    // Refresh failure must never misreport a committed external completion as rejected.
    console.warn('[Conciliação de embalagem] Atualize os indicadores para conferir o estado salvo.', error);
    return false;
  }
}
