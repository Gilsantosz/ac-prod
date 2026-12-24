import { DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT } from './dashboardExternalCompletionQuery.js';

// Only tables verified in supabase_realtime. Legacy aliases are query keys,
// not real tables: subscribing to them can prevent a healthy channel join.
const roots = {
  cells: ['cells', 'cells-admin-list', 'cells-goals-summary', 'cellKpis', 'productionDailyGoals', 'production-effective-goals', 'dailyGoals', 'daily-summary-history-goals', 'report', 'manual-daily-report', 'production-machine-goals', 'shift-clock'],
  production_machines: ['machines-admin-list', 'production-machines-admin', 'production-machines', 'cells-goals-summary', 'cellKpis', 'manual-daily-report', 'production-machine-goals'],
  production_entries: ['production', 'productionEntries', 'recent-entries', 'daily-summary-history', 'test-entries-list', 'mes-hub-kpis', 'cellKpis', 'oeeStats', 'downtimeStats', 'gamification-production-teams', 'dashboard-production-year-bounds', 'daily-summary-year-bounds', 'report', 'annual-production-history', 'shift-center'],
  production_daily_goals: ['productionDailyGoals', 'production-daily-goals', 'production-effective-goals', 'cells-goals-summary', 'dailyGoals', 'daily-summary-history-goals', 'cellKpis', 'goals-list', 'report', 'collection-kpis', 'cell-detailed-stats', 'oeeStats', 'gamification-production-teams', 'people-goal-context', 'people-dashboard-sources', 'people-workspace', 'shift-center'],
  production_stage_policies: ['production-stage-policies'],
  production_realtime_counters: ['realtimeCounters', 'collection-kpis', 'cell-detailed-stats', 'cellKpis', 'mes-hub-kpis'],
  production_collection_events: ['collectionEvents', 'collection-history', 'collection-kpis', 'general-lot-tracking', 'lot-tracking-dashboard', 'mes-hub-kpis', 'cellKpis'],
  production_stage_readings: ['stageReadings', 'operator-shift-kpis', 'production-lots', 'collection-history', 'collection-kpis', 'cell-detailed-stats', 'traceability-report-readings', 'test-readings-list', 'test-lot-details', 'general-lot-tracking', 'lot-tracking-dashboard', 'mes-hub-kpis', 'cellKpis', 'all-alerts-list', 'oeeStats', 'downtimeStats', 'pcp-batches', 'quality-metrics', 'lotPiecesFull', 'lot-piece-readings', 'lotIntegrityData', 'shift-center'],
  production_orders: ['production-orders', 'production-lots', 'mes-hub-kpis', 'pcp-batches'],
  production_lots: ['production-lots', 'productionLots', 'trace-search', 'test-lots-list', 'test-lot-details', 'general-lot-tracking', 'lot-tracking-dashboard', 'mes-hub-kpis', 'cellKpis', 'pcp-batches'],
  production_pieces: ['production-lots', 'productionLots', 'trace-search', 'collection-kpis', 'pcp-batches', 'general-lot-tracking', 'lot-tracking-dashboard', 'mes-hub-kpis', 'cellKpis', 'lotPiecesFull', 'problematicPieces', 'lot-piece-readings', 'shift-center'],
  production_lot_items: ['production-lots', 'productionLots', 'trace-search', 'test-lot-details', 'pcp-batches'],
  lot_step_events: ['lot-events', 'joinery-events', 'production-lots', 'pcp-batches'],
  occurrences: ['occurrences', 'all-alerts-list', 'unresolved-alerts-list', 'mes-hub-kpis', 'downtimeStats', 'oeeStats', 'report', 'shift-center'],
  packing_volumes: ['packages', 'production-lots', 'trace-search'],
  packing_volume_items: ['packages', 'production-lots', 'trace-search'],
  production_cell_lot_states: ['collection-kpis', 'production-lots', 'cell-lot-state', 'cell-detailed-stats', 'mes-hub-kpis', 'cellKpis'],
  production_cell_active_contexts: ['collection-kpis', 'production-lots', 'cell-active-context', 'cell-detailed-stats', 'mes-hub-kpis', 'cellKpis'],
  shipments: ['shipments'],
  shipment_items: ['shipments'],
  replacement_orders: ['replacements', 'replacement-orders', 'rejected-pieces', 'production-lots', 'replacement-kpis', 'lot-piece-replacements', 'lotPiecesFull', 'problematicPieces', 'shift-center'],
  quality_nonconformities: ['quality-metrics', 'quality-nonconformities', 'replacement-orders', 'dashboard-quality'],
  promob_import_batches: ['pcp-batches', 'production-lots', 'productionLots', 'general-lot-tracking', 'lot-tracking-dashboard', 'collection-kpis', 'cellKpis', 'mes-hub-kpis', 'order-consultation', 'order-consultation-ongoing-lots', 'lotIntegrityData', 'lotPiecesFull', 'problematicPieces', 'integrityAuditLogs', DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT, 'annual-production-history'],
  alert_logs: ['all-alerts-list', 'unresolved-alerts-list', 'mes-alerts', 'mes-hub-kpis', 'shift-center'],
};

export const PRODUCTION_TABLE_QUERY_KEYS = Object.fromEntries(
  Object.entries(roots).map(([table, keys]) => [table, keys.map(key => [key])]),
);
export const PRODUCTION_REALTIME_TABLES = Object.keys(roots);
// Also revalidate derived planning/quality contexts whose backing tables are
// not published. These are ordinary authorized queries, never cached payloads.
export const PRODUCTION_RECOVERY_QUERY_KEYS = [...new Set([
  ...Object.values(roots).flat(), 'quality-defects', 'quality-occurrences', DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT,
  'order-consultation-revision',
])].map(key => [key]);
export const PRODUCTION_RECOVERY_INTERVAL_MS = 30_000;
export const PRODUCTION_DISCONNECTED_INTERVAL_MS = 15_000;

/** Fixed-cadence recovery also covers a SUBSCRIBED socket that silently misses
 * events. Do not restart this timer on every scan, or continuous production
 * would starve recovery. refresh uses the shared in-flight-safe invalidator. */
export function startProductionRealtimeRecovery(refresh, environment = globalThis) {
  let stopped = false;
  let interval = null;
  let cadence = null;
  let connectionState = 'starting';
  const canRefresh = () => !stopped
    && environment.document?.visibilityState !== 'hidden'
    && environment.navigator?.onLine !== false;
  const recover = () => { if (canRefresh()) refresh(); };
  const schedule = (milliseconds) => {
    if (stopped || cadence === milliseconds) return;
    if (interval !== null) environment.clearInterval(interval);
    cadence = milliseconds;
    interval = environment.setInterval(recover, milliseconds);
  };
  const onStatus = (status) => {
    if (stopped) return;
    if (status === 'SUBSCRIBED') {
      const reconnecting = connectionState === 'disconnected';
      connectionState = 'connected';
      schedule(PRODUCTION_RECOVERY_INTERVAL_MS);
      // Mounted queries already perform their initial read. Invalidating on
      // the first join launches a second read as soon as that one completes.
      // A transport upgrade can also repeat SUBSCRIBED without a disconnect.
      // Recover immediately only after a real connection loss; the watchdog
      // still bounds undelivered events on an apparently healthy first join.
      if (reconnecting) recover();
    } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
      const newlyDisconnected = connectionState !== 'disconnected';
      connectionState = 'disconnected';
      schedule(PRODUCTION_DISCONNECTED_INTERVAL_MS);
      if (newlyDisconnected) recover();
    }
  };
  environment.window?.addEventListener('online', recover);
  environment.window?.addEventListener('focus', recover);
  environment.document?.addEventListener('visibilitychange', recover);
  schedule(PRODUCTION_RECOVERY_INTERVAL_MS);
  return {
    onStatus,
    stop() {
      stopped = true;
      if (interval !== null) environment.clearInterval(interval);
      interval = null;
      environment.window?.removeEventListener('online', recover);
      environment.window?.removeEventListener('focus', recover);
      environment.document?.removeEventListener('visibilitychange', recover);
    },
  };
}
