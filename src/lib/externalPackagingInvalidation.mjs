import { PRODUCTION_TABLE_QUERY_KEYS } from './productionRealtimePolicy.js';
import { DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT } from './dashboardExternalCompletionQuery.js';
import { invalidateConsultationIdentifierReads } from './consultationIdentifierReadCache';

// production_entries are not written by a CSV closure. Its derived dashboard
// projection must be revalidated once after the application, without making
// every piece event refetch analytics.
const changedTables = ['production_pieces', 'production_lots', 'promob_import_batches', 'replacement_orders', 'lot_step_events', 'production_entries'];
const roots = new Set([
  ...changedTables.flatMap(table => PRODUCTION_TABLE_QUERY_KEYS[table].map(key => key[0])),
  'order-consultation', 'order-consultation-page', 'order-consultation-document-detail', 'order-consultation-ongoing-lots',
  'lotIntegrityData', 'lotPiecesFull', 'problematicPieces', 'outOfFlowReadings', 'integrityAuditLogs',
  'packing-progress', 'lot-readings', 'lot-events', 'joinery-lots', 'joinery-monitor',
  DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT,
]);

/** A confirmed bulk mutation needs one authoritative refresh, not a refetch per piece. */
export async function invalidateExternalPackagingQueries(queryClient) {
  invalidateConsultationIdentifierReads();
  // Reconcile once after a confirmed bulk action, outside its critical path.
  // All MES surfaces share this diagnostic; an in-flight scan is not restarted.
  void Promise.resolve().then(() => queryClient.invalidateQueries({ queryKey: ['mes-alert-diagnostic'], refetchType: 'active' }, { cancelRefetch: false }))
    .catch(error => console.warn('[Alertas MES] A baixa foi salva; a reconciliação será retomada em segundo plano.', error));
  try {
    await queryClient.invalidateQueries({ predicate: query => roots.has(query.queryKey?.[0]), refetchType: 'active' });
    return true;
  } catch (error) {
    // Refresh failure must never misreport a committed external completion as rejected.
    console.warn('[Conciliação de embalagem] Atualize os indicadores para conferir o estado salvo.', error);
    return false;
  }
}

